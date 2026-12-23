import type {
  ContactChangeChallenge,
  ContactChannel,
  ContactVerificationMethod,
} from '../api'

/**
 * Состояние активной смены контакта — **страница не хранит токен сама**.
 *
 * `changeToken` живёт 10 минут и нужен `verify-old`, `verify`, `resend` и `cancel`,
 * поэтому лежит в сторе: перерисовка карточки не должна терять смену. Это не credential
 * чужой сессии — токен привязан к `(userId, channel, newValue, oldValueAtRequest)`
 * и после `verify`/`cancel` бесполезен, поэтому в `localStorage` не пишется, только
 * в **sessionStorage** (на вкладку, умирает с ней).
 *
 * Стадии: `idle` (новое значение + пароль) → `codes` (шаги мастера).
 * Стадии `done` нет: успешный `verify` отзывает доступ, и мы сразу сбрасываем состояние.
 *
 * Шаг мастера (контракт v1.10, ADR-0017 ред. 3): `form` → `old` → `new`. Шаг
 * вычисляется из состояния смены, а не хранится отдельно: после `verify-old`
 * он сам переключается на `new`.
 */
export type ContactChangeStage = 'idle' | 'codes'

export type ContactChangeStep = 'form' | 'old' | 'new'

/** Равен TTL записи смены на бэкенде (`CHANGE_TOKEN_TTL_SECONDS = 600`, контракт v1.10). */
const PERSIST_KEY = 'app.contact-change.pending'
const TOKEN_TTL_MS = 10 * 60 * 1000

function tabStorage (): Storage | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

export const useContactChangeStore = defineStore('contact-change', () => {
  const stage = ref<ContactChangeStage>('idle')
  const changeToken = ref<string | null>(null)
  const requiresOldChallenge = ref(false)
  /** Шаг 1 пройден: текущий контакт подтверждён (`verify-old`). */
  const oldVerified = ref(false)
  const channel = ref<ContactChannel>('email')
  const newValue = ref('')
  /** Способ подтверждения нового контакта и номер для звонка (ADR-0026). */
  const newMethod = ref<ContactVerificationMethod>('otp')
  const newCallTo = ref<string | null>(null)
  /** Способ подтверждения старого контакта (может отличаться от нового). */
  const oldMethod = ref<ContactVerificationMethod | null>(null)
  const oldCallTo = ref<string | null>(null)

  const isPending = computed(() => stage.value === 'codes')

  /** Текущий шаг мастера; при `form` токена ещё нет. */
  const step = computed<ContactChangeStep>(() => {
    if (!isPending.value) {
      return 'form'
    }
    return requiresOldChallenge.value && !oldVerified.value ? 'old' : 'new'
  })

  function persist (requestedAt: number = Date.now()): void {
    const store = tabStorage()
    if (!store || !changeToken.value) {
      return
    }
    try {
      store.setItem(PERSIST_KEY, JSON.stringify({
        changeToken: changeToken.value,
        requiresOldChallenge: requiresOldChallenge.value,
        oldVerified: oldVerified.value,
        channel: channel.value,
        newValue: newValue.value,
        newMethod: newMethod.value,
        newCallTo: newCallTo.value,
        oldMethod: oldMethod.value,
        oldCallTo: oldCallTo.value,
        requestedAt,
      }))
    } catch {
      // Приватный режим / запрет storage — смена продолжит работать в памяти.
    }
  }

  function clearPersisted (): void {
    try {
      tabStorage()?.removeItem(PERSIST_KEY)
    } catch {
      // см. persist
    }
  }

  function restore (): void {
    try {
      const raw = tabStorage()?.getItem(PERSIST_KEY)
      if (!raw) {
        return
      }
      const data = JSON.parse(raw) as {
        changeToken?: unknown
        requiresOldChallenge?: unknown
        oldVerified?: unknown
        channel?: unknown
        newValue?: unknown
        newMethod?: unknown
        newCallTo?: unknown
        oldMethod?: unknown
        oldCallTo?: unknown
        requestedAt?: unknown
      }
      const fresh = typeof data.requestedAt === 'number'
        && Date.now() - data.requestedAt < TOKEN_TTL_MS
      if (!fresh || typeof data.changeToken !== 'string') {
        clearPersisted()
        return
      }
      changeToken.value = data.changeToken
      requiresOldChallenge.value = data.requiresOldChallenge === true
      oldVerified.value = data.oldVerified === true
      channel.value = data.channel === 'phone' ? 'phone' : 'email'
      newValue.value = typeof data.newValue === 'string' ? data.newValue : ''
      newMethod.value = data.newMethod === 'call' ? 'call' : 'otp'
      newCallTo.value = typeof data.newCallTo === 'string' ? data.newCallTo : null
      oldMethod.value = data.oldMethod === 'call' ? 'call' : (data.oldMethod === 'otp' ? 'otp' : null)
      oldCallTo.value = typeof data.oldCallTo === 'string' ? data.oldCallTo : null
      stage.value = 'codes'
    } catch {
      clearPersisted()
    }
  }

  /** Смена запрошена: запоминаем токен и что именно меняем (для текстов на экране). */
  function startChallenge (challenge: ContactChangeChallenge): void {
    changeToken.value = challenge.changeToken
    requiresOldChallenge.value = challenge.requiresOldChallenge
    oldVerified.value = false
    channel.value = challenge.channel
    newValue.value = challenge.newValue
    newMethod.value = challenge.newMethod
    newCallTo.value = challenge.newCallTo
    oldMethod.value = challenge.oldMethod
    oldCallTo.value = challenge.oldCallTo
    stage.value = 'codes'
    persist(Date.now())
  }

  /** Шаг 1 пройден (`verify-old`): мастер сам переключается на шаг 2. */
  function markOldVerified (): void {
    if (oldVerified.value) {
      return
    }
    oldVerified.value = true
    persist()
  }

  /** `resend` вернул новый звонковый челлендж — обновляем номер для звонка. */
  function applyResend (callTo: string | null): void {
    newCallTo.value = callTo
    persist()
  }

  /** Свести локальное состояние с ответом `status` (например, после перезагрузки вкладки). */
  function syncFromStatus (status: {
    oldVerified: boolean
    newCallTo: string | null
    oldCallTo: string | null
  }): void {
    oldVerified.value = status.oldVerified
    newCallTo.value = status.newCallTo
    oldCallTo.value = status.oldCallTo
    persist()
  }

  /** «Отменить» / повторный вход в сценарий с чистого листа. Тем же вызовом завершается успех. */
  function reset (): void {
    stage.value = 'idle'
    changeToken.value = null
    requiresOldChallenge.value = false
    oldVerified.value = false
    channel.value = 'email'
    newValue.value = ''
    newMethod.value = 'otp'
    newCallTo.value = null
    oldMethod.value = null
    oldCallTo.value = null
    clearPersisted()
  }

  return {
    /** state */
    stage,
    step,
    changeToken,
    requiresOldChallenge,
    oldVerified,
    channel,
    newValue,
    newMethod,
    newCallTo,
    oldMethod,
    oldCallTo,

    /** getters */
    isPending,

    /** actions */
    startChallenge,
    markOldVerified,
    applyResend,
    syncFromStatus,
    restore,
    reset,
  }
})
