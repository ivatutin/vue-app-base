import { requestReauth } from '@/entities/auth'
import {
  cancelContactChange,
  confirmOldContact,
  type ContactChannel,
  type ContactVerificationMethod,
  requestContactChange,
  resendContactChange,
  useContactChangeStore,
  verifyContactChange,
} from '@/entities/contact-change'
import { ErrorCode, matchError } from '@/shared/api'
import { clearSessionState } from './reset'

export interface RequestContactChangeFlowInput {
  /** Текущий пароль: из него бэкенд делает одноразовый `reauthToken`. */
  currentPassword: string
  channel: ContactChannel
  newValue: string
  /** Способ подтверждения нового контакта (только `channel: 'phone'`; email — всегда код). */
  method?: ContactVerificationMethod
}

async function requestWith (reauthToken: string, input: RequestContactChangeFlowInput) {
  return requestContactChange(reauthToken, {
    channel: input.channel,
    newValue: input.newValue,
    ...(input.method ? { method: input.method } : {}),
  })
}

/**
 * Начать смену контакта: `reauth` (подтверждение пароля) → `contact-change/request`.
 *
 * Два неочевидных места, оба из контракта:
 * 1. `422 ContactChangeAlreadyPending` **не** решается повтором: перевыпуск кода — это
 *    `resend` (новый контакт) или `cancel` → `request`. Поэтому держим `changeToken`
 *    активной смены в `useContactChangeStore`; без него (страница перезагружена)
 *    отменять нечего, и ошибка уходит пользователю как есть.
 * 2. `reauthToken` **одноразовый** (расходуется на первом `request`), поэтому после
 *    `cancel` пароль подтверждаем заново — иначе бэкенд ответит `401 ReauthTokenInvalid`.
 *    Пароль не кэшируем: он приходит аргументом и живёт в замыкании флоу.
 */
export async function requestContactChangeFlow (
  input: RequestContactChangeFlowInput,
): Promise<void> {
  const store = useContactChangeStore()

  try {
    const { reauthToken } = await requestReauth(input.currentPassword)
    store.startChallenge(await requestWith(reauthToken, input))
  } catch (error_) {
    const previousToken = store.changeToken
    if (!matchError(error_, ErrorCode.CONTACT_CHANGE_ALREADY_PENDING) || !previousToken) {
      throw error_
    }

    await cancelContactChange(previousToken)
    store.reset()

    const { reauthToken } = await requestReauth(input.currentPassword)
    store.startChallenge(await requestWith(reauthToken, input))
  }
}

/**
 * Шаг 1 мастера (контракт v1.10): подтвердить **только текущий** контакт.
 * `oldCode` нужен при `oldMethod: 'otp'`; при звонке кода нет (бэкенд спрашивает
 * провайдера). Идемпотентно; `422 CallVerificationPending` пробрасывается —
 * мастер показывает hint и продолжает опрос.
 */
export async function confirmOldContactFlow (input: { oldCode?: string }): Promise<void> {
  const store = useContactChangeStore()
  const changeToken = store.changeToken
  if (!changeToken) {
    throw new Error('Нет активной смены контакта')
  }

  await confirmOldContact({ changeToken, ...(input.oldCode ? { oldCode: input.oldCode } : {}) })

  store.markOldVerified()
}

/**
 * Перевыпуск подтверждения **нового** контакта (контракт v1.10) — без отмены смены.
 * Ответ несёт новый `newCallTo` (если способ — звонок).
 */
export async function resendContactChangeFlow (): Promise<string | null> {
  const store = useContactChangeStore()
  const changeToken = store.changeToken
  if (!changeToken) {
    throw new Error('Нет активной смены контакта')
  }

  const result = await resendContactChange(changeToken)
  store.applyResend(result.newCallTo)

  return result.newCallTo
}

/**
 * Шаг 2 мастера: применить смену. `newCode` обязателен только при `newMethod: 'otp'`
 * (звонок подтверждается опросом).
 *
 * Успех: `verify` применяет контакт и **отзывает доступ** (сессии Keycloak + метка по
 * `sub`), поэтому дальше нужен только вход заново. Локальная сессия сбрасывается здесь
 * же — иначе guard успел бы дёрнуть `/users/me` уже отозванным токеном. `503` — «ничего
 * не применено», `changeToken` жив: сессию не трогаем, повтор безопасен (уважаем
 * `Retry-After`). Ошибки не глотаем.
 */
export async function verifyContactChangeFlow (codes: {
  newCode?: string
  oldCode?: string
}): Promise<void> {
  const store = useContactChangeStore()
  const changeToken = store.changeToken
  if (!changeToken) {
    throw new Error('Нет активной смены контакта')
  }

  await verifyContactChange({
    changeToken,
    ...(codes.newCode ? { newCode: codes.newCode } : {}),
    ...(codes.oldCode ? { oldCode: codes.oldCode } : {}),
  })

  store.reset()

  clearSessionState()
}

/**
 * Отменить активную смену. `422 ChangeTokenExpired` трактуем как «смены уже нет»:
 * для пользователя результат тот же — код можно запросить заново.
 */
export async function cancelContactChangeFlow (): Promise<void> {
  const store = useContactChangeStore()
  const changeToken = store.changeToken

  if (!changeToken) {
    store.reset()
    return
  }

  try {
    await cancelContactChange(changeToken)
  } catch (error_) {
    if (!matchError(error_, ErrorCode.CHANGE_TOKEN_EXPIRED)) {
      throw error_
    }
  }

  store.reset()
}
