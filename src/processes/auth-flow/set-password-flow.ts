import { setPassword } from '@/entities/auth'
import { clearSessionState } from './reset'

/**
 * Задать пароль аккаунту, у которого его нет (phone sign-up) — Phase 4.
 *
 * `verificationToken` приходит из OTP- или звонкового канала с
 * `purpose: 'set-password'` и привязан к **собственному** контакту пользователя:
 * токен, выданный на чужой номер, бэкенд отвергает. Наружу токен не возвращается и
 * в сторах не хранится — одноразовый секрет (ADR-0011).
 *
 * Как и смена пароля, операция отзывает доступ (ADR-0018): после успеха
 * локальное состояние сессии очищается, навигацию на login оставляет страница.
 */
export async function setPasswordFlow (
  verificationToken: string,
  newPassword: string,
): Promise<void> {
  await setPassword(verificationToken, newPassword)

  clearSessionState()
}
