import { z } from 'zod'

/**
 * Публичные настройки продукта (контракт v1.9, ADR-0026).
 *
 * Зеркало бэкенд-схемы `PublicSettingsResponseSchema`: значения уже
 * **effective** (настройка ∩ наличие провайдера), поэтому UI никогда не
 * предлагает канал, который не может доставить.
 */
export const phoneVerificationMethodSchema = z.enum(['otp', 'call'])

export type PhoneVerificationMethod = z.infer<typeof phoneVerificationMethodSchema>

export const phoneSettingsDtoSchema = z.object({
  sms: z.boolean(),
  call: z.boolean(),
  /** Вход/регистрация по телефону доступны хотя бы через один канал. */
  auth: z.boolean(),
  /** Предпочтительный канал (`call` побеждает); `null` — телефонная авторизация выключена. */
  default: phoneVerificationMethodSchema.nullable(),
})

export type PhoneSettingsDto = z.infer<typeof phoneSettingsDtoSchema>

export const publicSettingsDtoSchema = z.object({
  phone: phoneSettingsDtoSchema,
})

export type PublicSettingsDto = z.infer<typeof publicSettingsDtoSchema>

/**
 * `GET /admin/settings` (контракт v1.9, ADR-0026): `requested` — что просил админ,
 * `effective` — что работает, `reasons` — почему расходятся, `version` — для
 * оптимистичной блокировки в `PATCH`.
 */
export const adminPhoneSettingsDtoSchema = z.object({
  requested: z.object({ sms: z.boolean(), call: z.boolean() }),
  effective: z.object({ sms: z.boolean(), call: z.boolean() }),
  reasons: z.array(z.string()),
  version: z.number().int(),
  updatedAt: z.string().nullable(),
  updatedBy: z.string().nullable(),
  default: phoneVerificationMethodSchema.nullable(),
})

export const adminSettingsDtoSchema = z.object({
  phone: adminPhoneSettingsDtoSchema,
})

export type AdminPhoneSettingsDto = z.infer<typeof adminPhoneSettingsDtoSchema>
export type AdminSettingsDto = z.infer<typeof adminSettingsDtoSchema>

/** Тело `PATCH /admin/settings/:scope`: весь раздел целиком + версия. */
export const updateSettingBodyDtoSchema = z.object({
  value: z.object({ sms: z.boolean(), call: z.boolean() }),
  version: z.number().int().nonnegative(),
})

export type UpdateSettingBodyDto = z.infer<typeof updateSettingBodyDtoSchema>
