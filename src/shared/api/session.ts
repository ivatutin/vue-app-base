import { computed, ref } from 'vue'
import { TOKEN_STORAGE_KEYS, tokenStorage } from './token-storage'

/** Access-токен обновляем заранее, чтобы не ждать 401 на первом запросе. */
export const SESSION_REFRESH_LEAD_MS = 60_000

/**
 * Реактивная пара токенов. Живёт в shared/api (не в стороне сущности), чтобы
 * ни одна фича не могла обойти единый путь «хранилище → интерсептор».
 *
 * `load()` ленивый и только на клиенте: импорт этого модуля в SSR не должен
 * трогать `localStorage`.
 */
const accessToken = ref<string | null>(null)
const refreshToken = ref<string | null>(null)
/** Unix ms; `null` для старых пар без TTL (тогда работает только путь по 401). */
const expiresAt = ref<number | null>(null)
/** Поколение пары: logout/login/ротация в другой вкладке инвалидируют старый refresh. */
const generation = ref(0)
let loaded = false
let storageBound = false
let expiredHandler: (() => void) | null = null

/**
 * App-layer хук «сессии больше нет» (refresh не удался / logout). shared/api не
 * может импортировать Pinia-сущности, поэтому composition root регистрирует
 * колбэк, который чистит user/contact-change-сторы.
 */
export function onSessionExpired (handler: (() => void) | null): void {
  expiredHandler = handler
}

function notifyExpired (): void {
  try {
    expiredHandler?.()
  } catch {
    // Колбэк очистки не должен ломать logout/очистку токенов.
  }
}

/** Перечитать пару из хранилища — после refresh в другой вкладке. */
function syncFromStorage (): void {
  if (typeof window === 'undefined') {
    return
  }
  const nextAccess = tokenStorage.getAccessToken()
  const nextRefresh = tokenStorage.getRefreshToken()
  const nextExpiresAt = tokenStorage.getExpiresAt()
  const changed = nextAccess !== accessToken.value
    || nextRefresh !== refreshToken.value
    || nextExpiresAt !== expiresAt.value

  accessToken.value = nextAccess
  refreshToken.value = nextRefresh
  expiresAt.value = nextExpiresAt
  if (changed) {
    generation.value += 1
  }
}

/**
 * Другая вкладка обновила или удалила токены. Событие не приходит в саму
 * вкладку-писателя, поэтому здесь только читаем и, если сессию убрали,
 * сообщаем приложению.
 */
function handleStorage (event: StorageEvent): void {
  if (!event.key || !TOKEN_STORAGE_KEYS.has(event.key)) {
    return
  }
  const hadSession = accessToken.value !== null || refreshToken.value !== null
  syncFromStorage()
  if (hadSession && accessToken.value === null && refreshToken.value === null) {
    notifyExpired()
  }
}

function bindStorage (): void {
  if (storageBound || typeof window === 'undefined') {
    return
  }
  storageBound = true
  window.addEventListener('storage', handleStorage)
}

function load (): void {
  if (loaded || typeof window === 'undefined') {
    return
  }
  loaded = true
  syncFromStorage()
  bindStorage()
}

function setTokens (access: string, refresh: string, expiresIn?: number | null): void {
  const ttlMs = typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0
    ? expiresIn * 1000
    : null
  const nextExpiresAt = ttlMs === null ? null : Date.now() + ttlMs

  accessToken.value = access
  refreshToken.value = refresh
  expiresAt.value = nextExpiresAt
  generation.value += 1
  bindStorage()
  tokenStorage.setTokens(access, refresh, nextExpiresAt)
}

function clear (): void {
  const hadSession = accessToken.value !== null || refreshToken.value !== null
  accessToken.value = null
  refreshToken.value = null
  expiresAt.value = null
  generation.value += 1
  tokenStorage.clear()
  if (hadSession) {
    notifyExpired()
  }
}

const isActive = computed(() => accessToken.value !== null)
/** Сессию можно восстановить: есть и access, и refresh. Guard смотрит сюда. */
const isUsable = computed(() => accessToken.value !== null && refreshToken.value !== null)

/** Пора обновлять: есть refresh-токен и до истечения осталось не больше `leadMs`. */
function needsRefresh (now: number = Date.now(), leadMs: number = SESSION_REFRESH_LEAD_MS): boolean {
  if (!refreshToken.value || expiresAt.value === null) {
    return false
  }
  return expiresAt.value - now <= leadMs
}

function isExpired (now: number = Date.now()): boolean {
  return expiresAt.value !== null && expiresAt.value <= now
}

export const session = {
  accessToken,
  refreshToken,
  expiresAt,
  generation,
  isActive,
  isUsable,
  load,
  setTokens,
  clear,
  syncFromStorage,
  needsRefresh,
  isExpired,
}
