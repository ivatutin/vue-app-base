<script setup lang="ts">
/**
 * Настройки продукта (контракт v1.9, ADR-0026): какие каналы подтверждения
 * телефона включены. Доступ — только `settings.manage` (router-guard +
 * сайдбар-тест `sidebar-permissions.test.ts` читает `meta.permissions`).
 *
 * Экран показывает и `requested`, и `effective`: без второго админ включал бы SMS,
 * видел «сохранено» и не понимал, почему коды не приходят. Причина расхождения
 * (`sms_provider_not_configured`) переводится в человеческий текст здесь, на бэке
 * живут только машинные коды.
 *
 * Перенесено из продуктового репозитория (`app/pages/admin/settings.vue`) с адаптацией
 * под шаблонный UI-кит; `REASON_TEXT` — под env-имена бэк-шаблона (B4).
 */
  import { type AdminSettingsDto, fetchAdminSettings, updateAdminSettings } from '@/entities/settings'
  import { ErrorCode, getErrorMessage, matchError } from '@/shared/api'
  import {
    Alert,
    Button,
    Card,
    Checkbox,
    PageHeader,
    Skeleton,
  } from '@/shared/ui/base'

  definePage({
    meta: {
      title: 'Настройки',
      permissions: ['settings.manage'],
    },
  })

  const REASON_TEXT: Record<string, string> = {
    sms_provider_not_configured: 'SMS-провайдер не настроен на сервере (SMSRU_API_ID / SMSRU_SMS_ENABLED)',
    call_provider_not_configured: 'Провайдер звонков не настроен (SMSRU_API_ID / SMSRU_CALLCHECK_ENABLED)',
    channel_disabled: 'Канал выключен настройкой',
  }

  const state = ref<AdminSettingsDto | null>(null)
  const sms = ref(false)
  const call = ref(false)
  const loading = ref(false)
  const saving = ref(false)
  const error = ref<string | null>(null)
  const message = ref<string | null>(null)

  function apply (next: AdminSettingsDto): void {
    state.value = next
    sms.value = next.phone.requested.sms
    call.value = next.phone.requested.call
  }

  async function load (): Promise<void> {
    loading.value = true
    error.value = null
    try {
      apply(await fetchAdminSettings())
    } catch (error_) {
      error.value = getErrorMessage(error_)
    } finally {
      loading.value = false
    }
  }

  onMounted(load)

  const reasons = computed(() =>
    (state.value?.phone.reasons ?? []).map(reason => REASON_TEXT[reason] ?? reason),
  )

  const dirty = computed(() => {
    const requested = state.value?.phone.requested
    if (!requested) {
      return false
    }
    return requested.sms !== sms.value || requested.call !== call.value
  })

  /** Оба канала выключены — телефонная регистрация и вход станут недоступны целиком. */
  const phoneAuthWillBeDisabled = computed(() => !sms.value && !call.value)

  const updatedLabel = computed(() => {
    const phone = state.value?.phone
    if (!phone?.updatedAt) {
      return 'Изменений ещё не было'
    }
    const date = new Date(phone.updatedAt).toLocaleString('ru-RU')
    return phone.updatedBy ? `Изменено ${date} (${phone.updatedBy})` : `Изменено ${date}`
  })

  function invalidReason (error_: unknown): string | null {
    if (!matchError(error_, ErrorCode.SETTING_INVALID)) {
      return null
    }
    const details = (error_ as { details?: { reason?: unknown } }).details
    const reason = typeof details?.reason === 'string' ? details.reason : null
    return reason ? REASON_TEXT[reason] ?? `Недопустимое значение (${reason})` : 'Недопустимое значение настройки'
  }

  async function save (): Promise<void> {
    if (!state.value || !dirty.value || saving.value) {
      return
    }
    saving.value = true
    error.value = null
    message.value = null
    try {
      // Версия уходит в PATCH: правку из другой сессии мы не перетираем молча.
      apply(
        await updateAdminSettings('phone', {
          value: { sms: sms.value, call: call.value },
          version: state.value.phone.version,
        }),
      )
      message.value = 'Сохранено'
    } catch (error_) {
      if (matchError(error_, ErrorCode.SETTING_CONFLICT)) {
        await load()
        error.value = 'Настройку изменили в другой сессии — данные обновлены. Проверьте значения и сохраните снова.'
      } else {
        error.value = invalidReason(error_) ?? getErrorMessage(error_)
      }
    } finally {
      saving.value = false
    }
  }
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-6">
    <PageHeader
      description="Способы подтверждения телефона: код по SMS и обратный звонок."
      title="Настройки"
    />

    <Alert v-if="error" density="compact" kind="error">
      {{ error }}
    </Alert>
    <Alert v-if="message" density="compact" kind="success">
      {{ message }}
    </Alert>

    <div v-if="loading" class="space-y-2">
      <Skeleton />
      <Skeleton />
      <Skeleton />
    </div>

    <Card v-else-if="state" title="Телефон">
      <div class="space-y-4">
        <div class="space-y-1">
          <Checkbox v-model="sms">
            Код по SMS
          </Checkbox>
          <p class="text-xs text-muted-foreground">
            Отправка кода платная и требует договоров с операторами. Фактически:
            <strong>{{ state.phone.effective.sms ? 'работает' : 'недоступно' }}</strong>.
          </p>
        </div>

        <div class="space-y-1">
          <Checkbox v-model="call">
            Обратный звонок
          </Checkbox>
          <p class="text-xs text-muted-foreground">
            Пользователь звонит на сервисный номер и подтверждает владение номером бесплатно.
            Фактически: <strong>{{ state.phone.effective.call ? 'работает' : 'недоступно' }}</strong>.
          </p>
        </div>

        <Alert v-if="reasons.length > 0" density="compact" kind="warning">
          <p v-for="reason in reasons" :key="reason" class="text-xs">
            {{ reason }}
          </p>
        </Alert>

        <Alert v-if="phoneAuthWillBeDisabled" density="compact" kind="warning">
          Оба канала выключены: регистрация и вход по телефону станут недоступны
          (403 PhoneAuthDisabled). Пользователи без подтверждённого email потеряют вход —
          убедитесь, что таких нет.
        </Alert>
      </div>

      <template #footer>
        <span class="text-xs text-muted-foreground">{{ updatedLabel }}</span>
        <div class="ml-auto flex gap-2">
          <Button v-if="dirty && !saving" variant="outlined" @click="load">
            Отменить
          </Button>
          <Button :disabled="!dirty || saving" :loading="saving" variant="brand" @click="save">
            Сохранить
          </Button>
        </div>
      </template>
    </Card>
  </div>
</template>
