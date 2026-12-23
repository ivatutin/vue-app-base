import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  type ContactChangeStatusDto,
  fetchContactChangeStatus,
  useContactChangeStore,
} from '@/entities/contact-change'
import { useSettingsStore } from '@/entities/settings'
import { ErrorCode, getErrorMessage, getRetryAfter, matchError } from '@/shared/api'
import { formatRetryAfter } from '@/shared/lib/format'

/** Локальные структурные типы: фича не импортирует `processes/*` даже типами. */
export interface ContactChangeRequestInput {
  currentPassword: string
  channel: 'email' | 'phone'
  newValue: string
  method?: 'otp' | 'call'
}

export interface ContactChangeActions {
  requestContactChangeFlow: (input: ContactChangeRequestInput) => Promise<void>
  confirmOldContactFlow: (input: { oldCode?: string }) => Promise<void>
  resendContactChangeFlow: () => Promise<unknown>
  verifyContactChangeFlow: (codes: { newCode?: string, oldCode?: string }) => Promise<void>
  cancelContactChangeFlow: () => Promise<void>
  /** Переход после успеха; должен вернуть промис, чтобы `loading` ждал навигацию. */
  onVerified: () => Promise<unknown>
}

export interface ContactChangeWizardOptions {
  actions: ContactChangeActions
}

const POLL_INTERVAL_MS = 5000
const RESEND_COOLDOWN_SECONDS = 60

function telHref (number: string | null): string | undefined {
  const digits = (number ?? '').replace(/[^\d+]/g, '')
  return digits ? `tel:${digits}` : undefined
}

/**
 * Мастер смены контакта (контракт v1.10, ADR-0017 ред. 3): форма → шаг 1 (текущий
 * контакт) → шаг 2 (новый контакт). Оркестрация auth-flow приходит из страницы через
 * `actions`, поэтому `features/account` остаётся независимой от `processes`
 * (запрещено `import-rules.test.ts` + локальное ESLint-правило).
 *
 * Перенесено из `videano-front` (`app/features/account/model/useContactChangeWizard.ts`).
 */
export function useContactChangeWizard (options: ContactChangeWizardOptions) {
  const actions = options.actions
  const store = useContactChangeStore()
  const settings = useSettingsStore()

  const channel = ref<'email' | 'phone'>('email')
  const newValue = ref('')
  const currentPassword = ref('')
  const newCode = ref('')
  const oldCode = ref('')
  const method = ref<'otp' | 'call'>('otp')
  const error = ref<string | null>(null)
  const hint = ref<string | null>(null)
  const loading = ref(false)
  const pollStatus = ref<ContactChangeStatusDto | null>(null)
  const resendCooldown = ref(0)

  /**
   * Chrome/Edge/Safari подставляют сохранённый логин в первое текстовое поле формы, где
   * есть пароль, игнорируя `type`, `name` и `autocomplete`. Единственный надёжный
   * способ — держать поле `readonly`, пока пользователь не начал с ним работать:
   * readonly-поля менеджеры паролей не заполняют.
   */
  const contactUnlocked = ref(false)

  function unlockContactField (): void {
    contactUnlocked.value = true
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null
  let cooldownTimer: ReturnType<typeof setInterval> | null = null

  const step = computed(() => store.step)
  const formStep = computed(() => step.value === 'form')
  const oldStep = computed(() => step.value === 'old')
  const newStep = computed(() => step.value === 'new')

  /**
   * Способ подтверждения телефона — по настройкам продукта (ADR-0026): если включён
   * только звонок, выбора нет, а код предлагать нельзя вовсе.
   */
  const methodChoice = computed(() => channel.value === 'phone' && settings.hasChannelChoice)
  const newByCall = computed(() => store.newMethod === 'call')
  const oldByCall = computed(() => store.requiresOldChallenge && store.oldMethod === 'call')

  /** Индикатор шагов: без второго подтверждения шаг один. */
  const stepLabels = computed(() => (
    store.requiresOldChallenge ? ['Текущий контакт', 'Новый контакт'] : ['Новый контакт']
  ))
  const activeStep = computed(() => (
    !store.requiresOldChallenge || store.oldVerified ? stepLabels.value.length - 1 : 0
  ))

  /** Маскированные контакты из `status`: до первого опроса — сохранённое значение. */
  const oldTargetLabel = computed(() => pollStatus.value?.oldTargetMasked ?? 'текущего контакта')
  const newTargetLabel = computed(() => pollStatus.value?.newTargetMasked ?? store.newValue)

  const oldCallTel = computed(() => telHref(store.oldCallTo))
  const newCallTel = computed(() => telHref(store.newCallTo))

  function stopPolling (): void {
    if (pollTimer) {
      clearInterval(pollTimer)
      pollTimer = null
    }
  }

  /**
   * Поллинг нужен только для звонка текущего шага: кода нет, подтверждение появляется
   * на стороне провайдера. Опрос троттлится бэкендом (`CALL_POLL_MIN_SECONDS`), поэтому
   * 5 секунд — безопасный интервал.
   */
  const pollingNeeded = computed(() => (
    oldStep.value ? oldByCall.value : (newStep.value ? newByCall.value : false)
  ))

  function startPolling (): void {
    if (!store.changeToken || !pollingNeeded.value) {
      return
    }
    stopPolling()
    void poll()
    pollTimer = setInterval(() => void poll(), POLL_INTERVAL_MS)
  }

  watch(pollingNeeded, needed => {
    if (needed && store.isPending) {
      startPolling()
    } else {
      stopPolling()
    }
  })

  async function poll (): Promise<void> {
    const token = store.changeToken
    if (!token) {
      stopPolling()
      return
    }
    try {
      const status = await fetchContactChangeStatus(token)
      pollStatus.value = status
      // Бэкенд — источник правды: после перезагрузки вкладки шаг восстанавливается отсюда.
      store.syncFromStatus(status)

      if (oldStep.value && status.oldStatus === 'verified') {
        stopPolling()
        await confirmOld()
        return
      }
      if (newStep.value && newByCall.value && status.newStatus === 'verified') {
        stopPolling()
        await verify()
      }
    } catch {
      // Сеть/истёкший токен: следующий тик попробует снова, пользователь увидит ошибку на действии.
    }
  }

  function stopCooldown (): void {
    if (cooldownTimer) {
      clearInterval(cooldownTimer)
      cooldownTimer = null
    }
  }

  /** Кулдаун повторной отправки: серверный лимит всё равно ответит `OtpRateLimited`. */
  function startCooldown (): void {
    stopCooldown()
    resendCooldown.value = RESEND_COOLDOWN_SECONDS
    cooldownTimer = setInterval(() => {
      resendCooldown.value -= 1
      if (resendCooldown.value <= 0) {
        stopCooldown()
      }
    }, 1000)
  }

  onMounted(async () => {
    store.restore()
    await settings.ensureLoaded()
    method.value = settings.defaultMethod
    if (store.isPending) {
      startPolling()
    }
  })

  onBeforeUnmount(() => {
    stopPolling()
    stopCooldown()
  })

  async function request () {
    if (loading.value || !newValue.value.trim() || !currentPassword.value) {
      return
    }

    error.value = null
    hint.value = null
    loading.value = true
    try {
      await actions.requestContactChangeFlow({
        currentPassword: currentPassword.value,
        channel: channel.value,
        newValue: newValue.value.trim(),
        ...(channel.value === 'phone' ? { method: method.value } : {}),
      })
      currentPassword.value = ''
      newCode.value = ''
      oldCode.value = ''
      pollStatus.value = null
      startPolling()
    } catch (error_) {
      error.value = getErrorMessage(error_)
    } finally {
      loading.value = false
    }
  }

  /** Сообщение для «звонок ещё не зафиксирован» — с остатком окна, если бэкенд его прислал. */
  function pendingCallHint (error_: unknown): string {
    const retry = getRetryAfter(error_)
    return retry
      ? `Звонок пока не зафиксирован. Подождите ${formatRetryAfter(retry)} или позвоните ещё раз.`
      : 'Звонок пока не зафиксирован. Позвоните и подождите пару секунд.'
  }

  /** Шаг 1: подтверждение текущего контакта (код или проверка звонка у провайдера). */
  async function confirmOld () {
    if (loading.value || (!oldByCall.value && !oldCode.value)) {
      return
    }

    error.value = null
    hint.value = null
    loading.value = true
    try {
      await actions.confirmOldContactFlow({ oldCode: oldByCall.value ? undefined : oldCode.value })
      oldCode.value = ''
      stopPolling()
      // Обновляем статус: нужны маскированные контакты и номер для звонка на шаге 2.
      if (store.changeToken) {
        pollStatus.value = await fetchContactChangeStatus(store.changeToken)
        store.syncFromStatus(pollStatus.value)
      }
      startPolling()
    } catch (error_) {
      if (matchError(error_, ErrorCode.CALL_VERIFICATION_PENDING)) {
        hint.value = pendingCallHint(error_)
        startPolling()
      } else {
        error.value = getErrorMessage(error_)
      }
    } finally {
      loading.value = false
    }
  }

  /** Шаг 2: повторная отправка кода или новый звонок — без отмены всей смены. */
  async function resend () {
    if (loading.value || resendCooldown.value > 0) {
      return
    }

    error.value = null
    hint.value = null
    newCode.value = ''
    loading.value = true
    try {
      await actions.resendContactChangeFlow()
      startCooldown()
      startPolling()
    } catch (error_) {
      if (matchError(error_, ErrorCode.OTP_RATE_LIMITED)) {
        hint.value = `Слишком часто — повторить можно ${formatRetryAfter(getRetryAfter(error_))}`
        startCooldown()
      } else {
        error.value = getErrorMessage(error_)
      }
    } finally {
      loading.value = false
    }
  }

  /** Шаг 2: применить смену (код из письма/SMS либо уже подтверждённый звонок). */
  async function verify () {
    if (loading.value || (!newByCall.value && !newCode.value)) {
      return
    }

    error.value = null
    hint.value = null
    loading.value = true
    try {
      await actions.verifyContactChangeFlow({ newCode: newByCall.value ? undefined : newCode.value })
      stopPolling()
      // Success revokes the session: send the user to sign in with the new contact.
      await actions.onVerified()
    } catch (error_) {
      error.value = getErrorMessage(error_)
    } finally {
      loading.value = false
    }
  }

  async function cancel () {
    error.value = null
    hint.value = null
    loading.value = true
    try {
      await actions.cancelContactChangeFlow()
      stopPolling()
      stopCooldown()
      pollStatus.value = null
    } catch (error_) {
      error.value = getErrorMessage(error_)
    } finally {
      loading.value = false
    }
  }

  return {
    store,
    channel,
    newValue,
    currentPassword,
    newCode,
    oldCode,
    method,
    error,
    hint,
    loading,
    pollStatus,
    resendCooldown,
    contactUnlocked,
    unlockContactField,
    formStep,
    oldStep,
    newStep,
    methodChoice,
    newByCall,
    oldByCall,
    stepLabels,
    activeStep,
    oldTargetLabel,
    newTargetLabel,
    oldCallTel,
    newCallTel,
    request,
    confirmOld,
    resend,
    verify,
    cancel,
  }
}
