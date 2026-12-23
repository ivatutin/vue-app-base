import { useAuthStore } from '@/entities/auth'
import { useContactChangeStore } from '@/entities/contact-change'
import { useUserStore } from '@/entities/user'
import { peekQueryClient } from '@/shared/api'

/**
 * Сброс session-scoped сторов без действий с токенами.
 * Нужен `onSessionExpired` и `logoutFlow`: токены к этому моменту уже очищены.
 *
 * TanStack Query-кэш чистится здесь же: данные предыдущего пользователя не
 * должны пережить смену аккаунта (в шаблоне Query остаётся — не удаляем,
 * в отличие от продукта).
 */
export function resetSessionStores (): void {
  useUserStore().reset()
  useContactChangeStore().reset()
  peekQueryClient()?.clear()
}

/**
 * Полная локальная очистка сессии: токены через единый `shared/api` путь +
 * session-scoped сторы. Для logoutAll / смены пароля / подтверждения контакта.
 */
export function clearSessionState (): void {
  useAuthStore().clearTokens()
  resetSessionStores()
}
