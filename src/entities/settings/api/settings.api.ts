import { getHttpClient, parseDto } from '@/shared/api'
import {
  type AdminSettingsDto,
  adminSettingsDtoSchema,
  type PublicSettingsDto,
  publicSettingsDtoSchema,
  type UpdateSettingBodyDto,
  updateSettingBodyDtoSchema,
} from './settings.dto'

/**
 * `GET /settings/public` — публичные настройки (контракт v1.9, ADR-0026).
 *
 * Публичный эндпоинт без токена: экран входа решает по нему, показывать ли вкладку
 * «Телефон» и переключатель «код / звонок».
 */
export async function fetchPublicSettings (): Promise<PublicSettingsDto> {
  // Публичный эндпоинт: токен не нужен даже когда сессия есть.
  const raw = await getHttpClient().get<unknown>('/settings/public', { auth: false })
  return parseDto(publicSettingsDtoSchema, raw)
}

/** `GET /admin/settings` — разделы с `requested`/`effective`/`reasons` (только `admin`). */
export async function fetchAdminSettings (): Promise<AdminSettingsDto> {
  const raw = await getHttpClient().get<unknown>('/admin/settings')
  return parseDto(adminSettingsDtoSchema, raw)
}

/**
 * `PATCH /admin/settings/:scope` — весь раздел целиком с версией.
 *
 * Ошибки, которые важно различать на UI:
 * - `422 SettingInvalid` — значение недопустимо (`details.reason`);
 * - `409 SettingConflict` — раздел изменили в другой сессии: перечитать и повторить.
 */
export async function updateAdminSettings (
  scope: 'phone',
  input: UpdateSettingBodyDto,
): Promise<AdminSettingsDto> {
  const body = updateSettingBodyDtoSchema.parse(input)
  const raw = await getHttpClient().patch<unknown>(`/admin/settings/${scope}`, body)
  return parseDto(adminSettingsDtoSchema, raw)
}
