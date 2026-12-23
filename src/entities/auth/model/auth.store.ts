import { refreshSession, session, SessionRefreshError } from '@/shared/api'
import { signIn, signOut, type TokenPair } from '../api'

/**
 * Фасад над реактивной парой токенов из `shared/api/session`: стор не хранит
 * токены сам, а отдаёт наружу ref'ы `session`, чтобы ни один потребитель не
 * мог обойти единый путь «хранилище → интерсептор». Refresh живёт в
 * `shared/api/refresh` (через `HttpClient.onUnauthorized`).
 */
export const useAuthStore = defineStore('auth', () => {
  const accessToken = session.accessToken
  const refreshToken = session.refreshToken
  const isLoading = ref(false)

  const isSessionActive = computed(() => accessToken.value !== null)
  /** Сессию можно восстановить: есть и access, и refresh. Guard смотрит сюда. */
  const isSessionUsable = computed(() => accessToken.value !== null && refreshToken.value !== null)

  function init (): void {
    session.load()
  }

  async function login (email: string, password: string): Promise<void> {
    isLoading.value = true
    try {
      const pair = await signIn(email, password)
      session.setTokens(pair.accessToken, pair.refreshToken, pair.expiresIn)
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Обновление сессии единым shared-путём (single-flight + межвкладочный лок).
   * Сетевой отказ сохраняет токены — ошибка пробрасывается как `SessionRefreshError`.
   */
  async function refresh (): Promise<void> {
    isLoading.value = true
    try {
      const result = await refreshSession()
      if (result.outcome === 'refreshed') {
        return
      }
      if (result.outcome === 'missing' || result.outcome === 'invalid') {
        throw new SessionRefreshError(result.outcome, 'Сессия истекла — войдите заново.', result.error)
      }
      // Сеть/5xx: токены сохранены, пользователь остаётся в сессии.
      throw new SessionRefreshError(
        result.outcome,
        'Не удалось обновить сессию: сервер недоступен. Попробуйте позже.',
        result.error,
      )
    } finally {
      isLoading.value = false
    }
  }

  /**
   * Локальная очистка сессии. Если есть refreshToken — отправляем
   * sign-out на бэк, но локальное состояние сбрасываем в любом
   * случае (даже при сетевой ошибке). Сброс user-state — на `onSessionExpired`
   * (колбэк composition root), который срабатывает из `session.clear()`.
   */
  async function logout (): Promise<void> {
    const current = refreshToken.value
    try {
      if (current) {
        await signOut(current)
      }
    } finally {
      session.clear()
    }
  }

  /**
   * Применить готовую пару токенов. Нужен флоу, которые получают токены не через
   * `login()` — phone sign-up/sign-in: сессия считается установленной с момента
   * применения токенов, а профиль подтягивает вызывающий флоу (`establishSession`
   * в `processes/auth-flow`).
   */
  function applyTokenPair (pair: TokenPair): void {
    session.setTokens(pair.accessToken, pair.refreshToken, pair.expiresIn)
  }

  function clearTokens (): void {
    session.clear()
  }

  return {
    accessToken,
    refreshToken,
    isLoading,
    isSessionActive,
    isSessionUsable,
    init,
    login,
    refresh,
    logout,
    applyTokenPair,
    /** Локальный сброс без сетевого вызова — для «выйти на всех устройствах». */
    clearTokens,
  }
})
