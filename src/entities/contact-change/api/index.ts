import { getHttpClient, parseDto } from '@/shared/api'
import {
  cancelContactChangeBodyDtoSchema,
  confirmOldContactBodyDtoSchema,
  type ConfirmOldContactResponseDto,
  confirmOldContactResponseDtoSchema,
  type ContactChangeStatusDto,
  contactChangeStatusResponseDtoSchema,
  type ContactChannel,
  type ContactVerificationMethod,
  requestContactChangeBodyDtoSchema,
  type RequestContactChangeResponseDto,
  requestContactChangeResponseDtoSchema,
  resendContactChangeBodyDtoSchema,
  type ResendContactChangeResponseDto,
  resendContactChangeResponseDtoSchema,
  verifyContactChangeBodyDtoSchema,
} from './contact-change.dto'

export type {
  ContactChangeStatusDto,
  ContactChannel,
  ContactVerificationMethod,
} from './contact-change.dto'

export interface RequestContactChangeInput {
  channel: ContactChannel
  /** Новое значение: email (нормализуется бэкендом в lowercase) или телефон (E.164). */
  newValue: string
  /** Способ подтверждения нового контакта (только `channel: 'phone'`; email — всегда код). */
  method?: ContactVerificationMethod
}

export interface ContactChangeChallenge extends RequestContactChangeResponseDto {
  channel: ContactChannel
  newValue: string
}

/**
 * `POST /users/me/contact-change/request` — начало смены контакта.
 *
 * Требует `X-Reauth-Token` (одноразовый, из `POST /auth/reauth`). Код приходит на **новое**
 * значение, а при `requiresOldChallenge` — ещё и на старое. Повторный `request` при
 * активной смене отвечает `422 ContactChangeAlreadyPending`: перевыпуск кода делается
 * через `resend` (новый контакт) или `cancel` → `request`.
 */
export async function requestContactChange (
  reauthToken: string,
  input: RequestContactChangeInput,
): Promise<ContactChangeChallenge> {
  const body = requestContactChangeBodyDtoSchema.parse(input)
  const raw = await getHttpClient().post<unknown>('/users/me/contact-change/request', body, {
    headers: { 'X-Reauth-Token': reauthToken },
  })

  const parsed = parseDto(requestContactChangeResponseDtoSchema, raw)

  return { ...parsed, channel: body.channel, newValue: body.newValue }
}

export interface VerifyContactChangeInput {
  changeToken: string
  /** Обязателен только при `newMethod: 'otp'` (звонок подтверждается опросом). */
  newCode?: string
  /** Только когда `request` вернул `requiresOldChallenge: true`. */
  oldCode?: string
}

/**
 * `POST /users/me/contact-change/verify` — применить смену.
 *
 * **Успех (`200`) отзывает доступ**: бэкенд гасит сессии Keycloak и ставит метку по `sub`,
 * поэтому следующий запрос получит `401`. Тело (`UserDto`) намеренно не разбираем и не
 * применяем: профиль неактуален до повторного входа.
 *
 * `503` означает, что **ничего не применено**, а `changeToken` жив: повтор безопасен.
 */
export async function verifyContactChange (input: VerifyContactChangeInput): Promise<void> {
  const body = verifyContactChangeBodyDtoSchema.parse(input)
  await getHttpClient().post<void>('/users/me/contact-change/verify', body)
}

/**
 * `POST /users/me/contact-change/cancel` — освободить активную смену (`204`).
 *
 * Нужен ровно для одного: разрешить новый `request` после `ContactChangeAlreadyPending`.
 */
export async function cancelContactChange (changeToken: string): Promise<void> {
  const body = cancelContactChangeBodyDtoSchema.parse({ changeToken })
  await getHttpClient().post<void>('/users/me/contact-change/cancel', body)
}

/**
 * `GET /users/me/contact-change/:changeToken/status` (контракт v1.9) — поллинг
 * звонковых челленджей и восстановление шага мастера после перезагрузки вкладки.
 */
export async function fetchContactChangeStatus (changeToken: string): Promise<ContactChangeStatusDto> {
  const raw = await getHttpClient().get<unknown>(
    `/users/me/contact-change/${encodeURIComponent(changeToken)}/status`,
  )
  return parseDto(contactChangeStatusResponseDtoSchema, raw)
}

export interface ConfirmOldContactInput {
  changeToken: string
  /** Нужен только при `oldMethod: 'otp'` (звонок подтверждается опросом). */
  oldCode?: string
}

/**
 * `POST /users/me/contact-change/verify-old` (контракт v1.10) — шаг 1 мастера:
 * подтверждение **только текущего** контакта. Идемпотентен.
 */
export async function confirmOldContact (
  input: ConfirmOldContactInput,
): Promise<ConfirmOldContactResponseDto> {
  const body = confirmOldContactBodyDtoSchema.parse(input)
  const raw = await getHttpClient().post<unknown>('/users/me/contact-change/verify-old', body)
  return parseDto(confirmOldContactResponseDtoSchema, raw)
}

/**
 * `POST /users/me/contact-change/resend` (контракт v1.10) — перевыпуск подтверждения
 * **нового** контакта (код письмом/SMS либо новый звонок), без отмены смены.
 * Лимиты OTP действуют (`422 OtpRateLimited`, `details.retryAfter`).
 */
export async function resendContactChange (
  changeToken: string,
): Promise<ResendContactChangeResponseDto> {
  const body = resendContactChangeBodyDtoSchema.parse({ changeToken })
  const raw = await getHttpClient().post<unknown>('/users/me/contact-change/resend', body)
  return parseDto(resendContactChangeResponseDtoSchema, raw)
}
