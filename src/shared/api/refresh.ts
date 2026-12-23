import { HttpError } from './http-error'
import { session } from './session'
import { tokenStorage } from './token-storage'

/**
 * Единый путь обновления сессии для `HttpClient.onUnauthorized`.
 *
 * Ключевое правило шаблона: **сетевые сбои не разлогинивают**. Токены
 * очищаются только когда сервер явно сказал `400/401` (`invalid_grant`).
 * Всё остальное (timeout, обрыв, 5xx, битый ответ) сохраняет сессию и ждёт
 * повтора — по 401, по таймеру или по возврату на вкладку.
 *
 * Refresh ровно один: single-flight внутри вкладки + межвкладочный лок
 * (`navigator.locks`, иначе localStorage-лок). Вкладка, дождавшаяся лока,
 * видит уже ротированный refresh-токен в storage и не делает второй запрос.
 *
 * Перенесено из `videano-front` (`app/shared/api/refresh.ts`), ключи — `app.*`.
 */

export type RefreshOutcome = 'refreshed' | 'invalid' | 'unavailable' | 'missing'

export interface RefreshResult {
  outcome: RefreshOutcome
  error?: unknown
}

/** Ошибка refresh для UI: отличает «сессия истекла» от «нет связи». */
export class SessionRefreshError extends Error {
  readonly cause: unknown

  constructor (readonly outcome: RefreshOutcome, message: string, cause?: unknown) {
    super(message)
    this.name = 'SessionRefreshError'
    this.cause = cause
  }
}

/** Отдельный короткий таймаут: refresh не должен висеть дольше лока. */
export const REFRESH_TIMEOUT_MS = 10_000

const REFRESH_LOCK_NAME = 'app:auth-refresh'
const STORAGE_LOCK_PREFIX = 'app.lock:'
const STORAGE_LOCK_TTL_MS = 12_000
const STORAGE_LOCK_POLL_MS = 40

export type RefreshRequest = (refreshToken: string) => Promise<unknown>

let requestRefresh: RefreshRequest | null = null
let inFlight: Promise<RefreshResult> | null = null

/** Транспорт `/auth/refresh`; настраивается вместе с HttpClient. */
export function setRefreshRequest (handler: RefreshRequest | null): void {
  requestRefresh = handler
}

interface TokenPairLike {
  accessToken: string
  refreshToken: string
  expiresIn: number | null
}

function parsePair (raw: unknown): TokenPairLike | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const pair = raw as Record<string, unknown>
  if (typeof pair.accessToken !== 'string' || pair.accessToken.length === 0) {
    return null
  }
  if (typeof pair.refreshToken !== 'string' || pair.refreshToken.length === 0) {
    return null
  }
  const expiresIn = typeof pair.expiresIn === 'number'
    && Number.isFinite(pair.expiresIn)
    && pair.expiresIn > 0
    ? pair.expiresIn
    : null
  return { accessToken: pair.accessToken, refreshToken: pair.refreshToken, expiresIn }
}

/**
 * `400/401` от `/auth/refresh` — единственный повод стереть токены.
 * Проверка **по статусу**, а не по `errorName`: согласовано с бэк-шаблоном (B1),
 * где 401 отдаётся только для `invalid_grant`.
 */
function isInvalidGrant (error: unknown): boolean {
  return error instanceof HttpError && (error.status === 400 || error.status === 401)
}

export function refreshSession (): Promise<RefreshResult> {
  inFlight ??= runRefresh().finally(() => {
    inFlight = null
  })
  return inFlight
}

async function runRefresh (): Promise<RefreshResult> {
  if (typeof window === 'undefined') {
    return { outcome: 'missing' }
  }

  session.load()
  const startingToken = session.refreshToken.value
  if (!startingToken) {
    return { outcome: 'missing' }
  }
  if (!requestRefresh) {
    return { outcome: 'unavailable', error: new Error('refresh transport is not configured') }
  }
  const startingGeneration = session.generation.value

  try {
    return await withRefreshLock(() => performRefresh(startingToken, startingGeneration))
  } catch (error) {
    // Лок не взяли или случилась неожиданная ошибка — токены не трогаем.
    return { outcome: 'unavailable', error }
  }
}

/** Пока шёл refresh, сессию сменили (logout/новый вход/другая вкладка). */
function adoptCurrentSession (): RefreshResult {
  session.syncFromStorage()
  return session.refreshToken.value
    ? { outcome: 'refreshed' }
    : { outcome: 'invalid' }
}

async function performRefresh (startingToken: string, startingGeneration: number): Promise<RefreshResult> {
  // Пока ждали лок, другая вкладка могла обновить или завершить сессию.
  const storedToken = tokenStorage.getRefreshToken()
  if (!storedToken) {
    // Сессии нет ни в памяти, ни в хранилище: чистим и сообщаем приложению.
    session.clear()
    return { outcome: 'invalid' }
  }
  if (session.generation.value !== startingGeneration || storedToken !== startingToken) {
    return adoptCurrentSession()
  }

  try {
    const pair = parsePair(await requestRefresh!(storedToken))
    if (!pair) {
      if (session.generation.value !== startingGeneration) {
        return adoptCurrentSession()
      }
      return { outcome: 'unavailable', error: new Error('malformed refresh response') }
    }
    // Ответ старого поколения не должен перезаписывать новую пару (logout → login).
    if (session.generation.value !== startingGeneration) {
      return adoptCurrentSession()
    }
    session.setTokens(pair.accessToken, pair.refreshToken, pair.expiresIn)
    return { outcome: 'refreshed' }
  } catch (error) {
    if (session.generation.value !== startingGeneration) {
      return adoptCurrentSession()
    }
    if (isInvalidGrant(error)) {
      session.clear()
      return { outcome: 'invalid', error }
    }
    return { outcome: 'unavailable', error }
  }
}

async function withRefreshLock<T> (task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
  if (locks && typeof locks.request === 'function') {
    return locks.request(REFRESH_LOCK_NAME, task)
  }

  const release = await acquireStorageLock()
  try {
    return await task()
  } finally {
    release()
  }
}

interface StoredLock {
  owner: string
  expiresAt: number
}

function lockKey (): string {
  return `${STORAGE_LOCK_PREFIX}${REFRESH_LOCK_NAME}`
}

function readLock (key: string): StoredLock | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) {
      return null
    }
    const value = JSON.parse(raw) as Partial<StoredLock>
    if (typeof value.owner !== 'string' || typeof value.expiresAt !== 'number') {
      return null
    }
    return { owner: value.owner, expiresAt: value.expiresAt }
  } catch {
    return null
  }
}

function createOwner (): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  return uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function tryAcquireStorageLock (key: string, owner: string): boolean {
  const now = Date.now()
  const existing = readLock(key)
  if (existing && existing.expiresAt > now) {
    return false
  }
  if (existing) {
    window.localStorage.removeItem(key)
  }
  window.localStorage.setItem(key, JSON.stringify({
    owner,
    expiresAt: now + STORAGE_LOCK_TTL_MS,
  }))
  // Повторное чтение закрывает гонку «оба увидели пусто и записали».
  return readLock(key)?.owner === owner
}

function releaseStorageLock (key: string, owner: string): void {
  if (readLock(key)?.owner === owner) {
    window.localStorage.removeItem(key)
  }
}

/**
 * Фолбэк для браузеров без `navigator.locks`: localStorage-лок с TTL.
 * Должен быть длиннее таймаута refresh, иначе две вкладки обновят одновременно.
 */
function acquireStorageLock (): Promise<() => void> {
  if (typeof window === 'undefined') {
    return Promise.resolve(() => {})
  }

  const key = lockKey()
  const owner = createOwner()
  const deadline = Date.now() + STORAGE_LOCK_TTL_MS

  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let settled = false

    const cleanup = (): void => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      window.removeEventListener('storage', onStorage)
    }

    const finish = (release: () => void): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      resolve(release)
    }

    const fail = (error: Error): void => {
      if (settled) {
        return
      }
      settled = true
      cleanup()
      reject(error)
    }

    const attempt = (): void => {
      if (settled) {
        return
      }
      if (tryAcquireStorageLock(key, owner)) {
        finish(() => releaseStorageLock(key, owner))
        return
      }
      if (Date.now() >= deadline) {
        fail(new Error('refresh lock timeout'))
        return
      }
      if (timer !== null) {
        clearTimeout(timer)
      }
      timer = setTimeout(attempt, STORAGE_LOCK_POLL_MS)
    }

    const onStorage = (event: StorageEvent): void => {
      if (event.key === key) {
        attempt()
      }
    }

    window.addEventListener('storage', onStorage)
    attempt()
  })
}
