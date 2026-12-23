import type { Phone } from '@/shared/model/phone'
import { signUpPhone, useAuthStore } from '@/entities/auth'

import { phoneSchema } from '@/shared/model/phone'
import { establishSession } from './establish-session'

export interface RegisterPhoneInput {
  phone: string
  verificationToken: string
  acceptedTerms: boolean
  firstName?: string
  lastName?: string
}

/** Пустая строка → `undefined`: DTO `min(1)` не принимает `''` (иначе 400). */
function optionalName (value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

/**
 * Регистрация по телефону — Phase 2.
 *
 * `verificationToken` получен OTP-каналом (`purpose: 'sign-up'`); `sign-up/phone` сразу
 * отдаёт пару токенов, поэтому флоу применяет её и завершает вход общим финалом
 * (`establishSession`) — иначе пользователь остался бы «зарегистрирован, но не в системе».
 *
 * Имя/фамилия необязательные: trim + пустые не отправляются (вариант без них —
 * профиль «Пользователь», имя можно будет задать после входа через
 * `PATCH /users/me/profile`).
 *
 * Ошибки не глушим (`409 ContactAlreadyExists`, `422 VerificationToken*`): страница
 * показывает их по коду через `matchError`.
 */
export async function registerPhoneFlow (input: RegisterPhoneInput): Promise<void> {
  const phone: Phone = phoneSchema.parse(input.phone)

  const pair = await signUpPhone({
    phone,
    verificationToken: input.verificationToken,
    acceptedTerms: input.acceptedTerms,
    firstName: optionalName(input.firstName),
    lastName: optionalName(input.lastName),
  })

  useAuthStore().applyTokenPair(pair)
  await establishSession()
}
