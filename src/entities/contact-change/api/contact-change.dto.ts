import { z } from 'zod'

/**
 * DTO смены контакта (контракт v1.3, расширен v1.9 — ADR-0026 — и v1.10 —
 * ADR-0017 ред. 3).
 *
 * Схемы — зеркало бэкенда: те же имена полей и те же ограничения, чтобы
 * расхождение ловилось zod'ом на клиенте, а не 400-й с сервера.
 */

export const contactChannelSchema = z.enum(['email', 'phone'])

export type ContactChannel = z.infer<typeof contactChannelSchema>

/** Как подтверждается контакт: код (email/SMS) или обратный звонок. */
export const contactVerificationMethodSchema = z.enum(['otp', 'call'])

export type ContactVerificationMethod = z.infer<typeof contactVerificationMethodSchema>

/**
 * `POST /users/me/contact-change/request`.
 *
 * `method` относится к **новому** контакту и только для `channel: 'phone'`
 * (email — всегда код). Не указан — бэкенд выберет канал из настроек продукта.
 */
export const requestContactChangeBodyDtoSchema = z.object({
  channel: contactChannelSchema,
  newValue: z.string().trim().min(3),
  method: contactVerificationMethodSchema.optional(),
})

export type RequestContactChangeBodyDto = z.infer<typeof requestContactChangeBodyDtoSchema>

/** Ответ `201`: `changeToken` живёт 10 мин; методы говорят UI, что рисовать. */
export const requestContactChangeResponseDtoSchema = z.object({
  changeToken: z.string().min(1),
  requiresOldChallenge: z.boolean(),
  oldChallengeId: z.string().nullable(),
  newChallengeId: z.string().min(1),
  newMethod: contactVerificationMethodSchema,
  oldMethod: contactVerificationMethodSchema.nullable(),
  /** Сервисный номер для звонка на новый контакт (только `newMethod: 'call'`). */
  newCallTo: z.string().nullable(),
  /** Сервисный номер для звонка на старый контакт (только `oldMethod: 'call'`). */
  oldCallTo: z.string().nullable(),
})

export type RequestContactChangeResponseDto = z.infer<typeof requestContactChangeResponseDtoSchema>

/**
 * `POST /users/me/contact-change/verify`.
 *
 * `newCode` обязателен только при `newMethod: 'otp'`; при звонковом челлендже
 * подтверждение приходит опросом и кодов нет. `oldCode` — то же для старого контакта.
 */
export const verifyContactChangeBodyDtoSchema = z.object({
  changeToken: z.string().min(1),
  newCode: z.string().min(1).optional(),
  oldCode: z.string().min(1).optional(),
})

export type VerifyContactChangeBodyDto = z.infer<typeof verifyContactChangeBodyDtoSchema>

/** `POST /users/me/contact-change/cancel`. */
export const cancelContactChangeBodyDtoSchema = z.object({
  changeToken: z.string().min(1),
})

export type CancelContactChangeBodyDto = z.infer<typeof cancelContactChangeBodyDtoSchema>

/**
 * `GET /users/me/contact-change/:changeToken/status` (контракт v1.9, расширен v1.10).
 *
 * `code` значит «ждём код, опрос бессмыслен»; `none` — «челленджа нет»;
 * остальное — состояния звонка на стороне провайдера.
 */
export const contactChallengeStatusSchema = z.enum([
  'code',
  'none',
  'pending',
  'verified',
  'expired',
  'failed',
])

export type ContactChallengeStatus = z.infer<typeof contactChallengeStatusSchema>

export const contactChangeStatusResponseDtoSchema = z.object({
  channel: contactChannelSchema,
  newMethod: contactVerificationMethodSchema,
  oldMethod: contactVerificationMethodSchema.nullable(),
  requiresOldChallenge: z.boolean(),
  newStatus: contactChallengeStatusSchema,
  oldStatus: contactChallengeStatusSchema,
  changeStatus: z.enum(['pending', 'applied', 'failed']),
  /** v1.10: шаг 1 мастера пройден — текущий контакт подтверждён. */
  oldVerified: z.boolean(),
  /** v1.10: новый контакт уже подтверждён (для кода всегда `false`). */
  newVerified: z.boolean(),
  /** v1.10: маскированные контакты для текстов шагов. */
  newTargetMasked: z.string(),
  oldTargetMasked: z.string().nullable(),
  /** v1.10: номера для звонка (если способ — `call`). */
  newCallTo: z.string().nullable(),
  oldCallTo: z.string().nullable(),
  /** v1.10: срок смены (ISO). */
  expiresAt: z.string().nullable(),
})

export type ContactChangeStatusDto = z.infer<typeof contactChangeStatusResponseDtoSchema>

/**
 * `POST /users/me/contact-change/verify-old` (контракт v1.10) — шаг 1 мастера.
 * `oldCode` нужен только когда текущий контакт подтверждается кодом.
 */
export const confirmOldContactBodyDtoSchema = z.object({
  changeToken: z.string().min(1),
  oldCode: z.string().min(1).optional(),
})

export type ConfirmOldContactBodyDto = z.infer<typeof confirmOldContactBodyDtoSchema>

export const confirmOldContactResponseDtoSchema = z.object({
  oldVerified: z.literal(true),
  alreadyVerified: z.boolean(),
})

export type ConfirmOldContactResponseDto = z.infer<typeof confirmOldContactResponseDtoSchema>

/** `POST /users/me/contact-change/resend` (контракт v1.10) — перевыпуск шага 2. */
export const resendContactChangeBodyDtoSchema = z.object({
  changeToken: z.string().min(1),
})

export type ResendContactChangeBodyDto = z.infer<typeof resendContactChangeBodyDtoSchema>

export const resendContactChangeResponseDtoSchema = z.object({
  newChallengeId: z.string().min(1),
  newMethod: contactVerificationMethodSchema,
  newCallTo: z.string().nullable(),
  expiresAt: z.string(),
})

export type ResendContactChangeResponseDto = z.infer<typeof resendContactChangeResponseDtoSchema>
