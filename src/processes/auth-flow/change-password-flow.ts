import { changePassword, requestReauth } from '@/entities/auth'
import { clearSessionState } from './reset'

/**
 * Смена пароля — два обязательных шага, второй без первого не пройдёт.
 *
 * 1. `POST /auth/reauth` подтверждает **текущий** пароль и выдаёт одноразовый
 *    `reauthToken` (~5 минут). Неверный пароль → `401 InvalidCredentials`, и до
 *    второго шага дело не доходит — UI показывает ошибку у поля «текущий пароль».
 * 2. `POST /users/me/password` с `X-Reauth-Token` ставит новый пароль (`204`).
 *
 * Токен живёт только в замыкании флоу: наружу не отдаётся и в сторе не хранится —
 * это одноразовый секрет на одну операцию (ср. `verificationToken`, ADR-0011).
 *
 * Бэкенд отзывает доступ **до** записи пароля (ADR-0018): после успеха текущая
 * пара токенов мертва — локальное состояние сессии очищаем здесь же, навигацию
 * на login оставляет страница.
 */
export async function changePasswordFlow (
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const { reauthToken } = await requestReauth(currentPassword)
  await changePassword(reauthToken, newPassword)

  clearSessionState()
}
