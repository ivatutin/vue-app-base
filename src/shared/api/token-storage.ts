/**
 * Хранилище пары токенов. Единственное место, которое трогает browser storage —
 * ни экран, ни стор не читают токены напрямую. Поэтому будущая миграция на
 * httpOnly-cookies / OIDC — правка одного модуля.
 *
 * SSR-safe: вне браузера все чтения возвращают `null`, записи — no-op.
 *
 * Ключи — нейтральный префикс шаблона `app.*` (не `__Secure_*` и не префикс продуктов).
 * Смена ключей разлогинивает существующих пользователей шаблона — принято
 * (синхронизация auth-suite v1.12, координация от 23.12.2026).
 */
const ACCESS_KEY = 'app.access-token'
const REFRESH_KEY = 'app.refresh-token'
const EXPIRES_AT_KEY = 'app.access-expires-at'

/** Ключи, участвующие в кросс-вкладочной синхронизации (`storage`-событие). */
export const TOKEN_STORAGE_KEYS: ReadonlySet<string> = new Set([
  ACCESS_KEY,
  REFRESH_KEY,
  EXPIRES_AT_KEY,
])

function storage (): Storage | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.localStorage
  } catch {
    // Приватный режим / storage запрещён — приложение работает в памяти.
    return null
  }
}

export const tokenStorage = {
  getAccessToken (): string | null {
    return storage()?.getItem(ACCESS_KEY) ?? null
  },

  getRefreshToken (): string | null {
    return storage()?.getItem(REFRESH_KEY) ?? null
  },

  /** Unix ms, когда истекает access-токен; `null` для старых пар без TTL. */
  getExpiresAt (): number | null {
    const raw = storage()?.getItem(EXPIRES_AT_KEY)
    if (!raw) {
      return null
    }
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  },

  setTokens (access: string, refresh: string, expiresAt: number | null = null): void {
    const store = storage()
    if (!store) {
      return
    }
    store.setItem(ACCESS_KEY, access)
    store.setItem(REFRESH_KEY, refresh)
    if (expiresAt === null) {
      store.removeItem(EXPIRES_AT_KEY)
    } else {
      store.setItem(EXPIRES_AT_KEY, String(expiresAt))
    }
  },

  clear (): void {
    const store = storage()
    if (!store) {
      return
    }
    store.removeItem(ACCESS_KEY)
    store.removeItem(REFRESH_KEY)
    store.removeItem(EXPIRES_AT_KEY)
  },
}
