import type { PhoneSettingsDto, PhoneVerificationMethod } from '../api/settings.dto'
import { fetchPublicSettings } from '../api/settings.api'

/**
 * Fallback settings.
 *
 * Бэкенд — источник истины: если `GET /settings/public` упал, UI обязан
 * работать и не предлагать канал, который не может проверить, — отсюда
 * «только звонок» (текущая рабочая конфигурация). `auth: true` оставляет
 * вкладку «Телефон» видимой: прятать целый способ входа из-за одного
 * упавшего запроса хуже, чем показать форму, которую бэкенд откажет ясным 403.
 */
const FALLBACK: PhoneSettingsDto = { sms: false, call: true, auth: true, default: 'call' }

export const useSettingsStore = defineStore('settings', () => {
  const phone = ref<PhoneSettingsDto>({ ...FALLBACK })
  const loaded = ref(false)
  /** Последняя загрузка упала — применён fallback (для диагностики/повторной попытки). */
  const failed = ref(false)
  const loading = ref(false)

  let inflight: Promise<void> | null = null

  const phoneAuthEnabled = computed(() => phone.value.auth)
  const smsEnabled = computed(() => phone.value.sms)
  const callEnabled = computed(() => phone.value.call)
  /** Оба канала доступны: виджет может показать переключатель. */
  const hasChannelChoice = computed(() => phone.value.sms && phone.value.call)
  /** Канал, предвыбранный бэкендом (`call` побеждает). */
  const defaultMethod = computed<PhoneVerificationMethod>(() => phone.value.default ?? 'otp')

  async function load (): Promise<void> {
    loading.value = true
    try {
      const settings = await fetchPublicSettings()
      phone.value = settings.phone
      failed.value = false
    } catch {
      // Сбой настроек не должен ломать вход: применяем fallback и считаем состояние
      // готовым (`loaded=true`) — выключенные каналы бэкенд всё равно откажет ясным 403.
      phone.value = { ...FALLBACK }
      failed.value = true
    } finally {
      loaded.value = true
      loading.value = false
    }
  }

  /** Грузим раз за сессию; одновременные вызывающие делят один запрос. */
  function ensureLoaded (): Promise<void> {
    if (loaded.value) {
      return Promise.resolve()
    }
    inflight ??= load().finally(() => {
      inflight = null
    })
    return inflight
  }

  function reset (): void {
    phone.value = { ...FALLBACK }
    loaded.value = false
    failed.value = false
  }

  return {
    phone,
    loaded,
    failed,
    loading,
    phoneAuthEnabled,
    smsEnabled,
    callEnabled,
    hasChannelChoice,
    defaultMethod,
    load,
    ensureLoaded,
    reset,
  }
})
