<script setup lang="ts">
/**
 * Карточка смены контакта — мастер из двух шагов (контракт v1.10, ADR-0017 ред. 3).
 *
 * Разметка адаптирована под шаблонный UI-кит (Tailwind + `shared/ui/base`):
 * поле контакта — `TextField` с `inputmode`/`readonly` (+`contactUnlocked` от
 * автозаполнения паролей), `PhoneInput` в мастере не используется (матрица
 * синхронизации v1.12). Оркестрация — `actions` от страницы: фича не импортирует
 * `processes` даже типами.
 *
 * Перенесено из продуктового репозитория (features/account) с адаптацией под шаблон.
 */
  import {
    Alert,
    Button,
    Card,
    Form,
    OtpInput,
    PasswordInput,
    TextField,
  } from '@/shared/ui/base'
  import {
    type ContactChangeActions,
    useContactChangeWizard,
  } from '../model/useContactChangeWizard'

  const props = defineProps<{ actions: ContactChangeActions }>()

  const {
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
  } = useContactChangeWizard({ actions: props.actions })
</script>

<template>
  <Card title="Контакт">
    <div class="space-y-4">
      <Alert v-if="error" density="compact" kind="error">
        {{ error }}
      </Alert>
      <Alert v-if="hint" density="compact" kind="info">
        {{ hint }}
      </Alert>

      <!-- 1. Запрос -->
      <template v-if="formStep">
        <p class="text-sm text-muted-foreground">
          Подтвердим сначала текущий контакт, затем новый. В конце вы выйдете из аккаунта
          и войдёте заново с новым контактом.
        </p>

        <Form @submit="request">
          <div class="space-y-4">
            <div aria-label="Что меняем" class="flex gap-2" role="radiogroup">
              <Button
                :aria-pressed="channel === 'email'"
                :disabled="loading"
                size="sm"
                :variant="channel === 'email' ? 'tonal' : 'text'"
                @click="channel = 'email'"
              >
                E-mail
              </Button>
              <Button
                :aria-pressed="channel === 'phone'"
                :disabled="loading"
                size="sm"
                :variant="channel === 'phone' ? 'tonal' : 'text'"
                @click="channel = 'phone'"
              >
                Телефон
              </Button>
            </div>

            <div v-if="methodChoice" aria-label="Способ подтверждения" class="flex gap-2" role="radiogroup">
              <Button
                :aria-pressed="method === 'otp'"
                :disabled="loading"
                size="sm"
                :variant="method === 'otp' ? 'tonal' : 'text'"
                @click="method = 'otp'"
              >
                Код из SMS
              </Button>
              <Button
                :aria-pressed="method === 'call'"
                :disabled="loading"
                size="sm"
                :variant="method === 'call' ? 'tonal' : 'text'"
                @click="method = 'call'"
              >
                Обратный звонок
              </Button>
            </div>

            <!--
              Автозаполнение браузера: форма содержит пароль, поэтому менеджер паролей
              считает её экраном входа и подставляет сохранённый email в первое текстовое
              поле. Рабочий слой — `readonly` до первого взаимодействия (readonly-поля
              менеджеры паролей не заполняют). Поле без `name`: вне `<Form :schema>`
              оно и так работает через v-model.
            -->
            <div @pointerdown="unlockContactField">
              <TextField
                v-model="newValue"
                autocomplete="off"
                :disabled="loading"
                :inputmode="channel === 'email' ? 'email' : 'tel'"
                :label="channel === 'email' ? 'Новый e-mail' : 'Новый телефон'"
                :placeholder="channel === 'email' ? 'name@example.com' : '+7 999 123-45-67'"
                :readonly="!contactUnlocked"
                required
                type="text"
                @focus="unlockContactField"
              />
            </div>

            <PasswordInput
              v-model="currentPassword"
              autocomplete="current-password"
              :disabled="loading"
              label="Текущий пароль"
              required
            />

            <Button
              :disabled="loading || !newValue.trim() || !currentPassword"
              :loading="loading"
              type="submit"
              variant="brand"
            >
              Продолжить
            </Button>
          </div>
        </Form>
      </template>

      <!-- 2. Мастер -->
      <template v-else>
        <ol aria-label="Шаги подтверждения" class="m-0 flex list-none flex-wrap gap-3 p-0">
          <li
            v-for="(label, index) in stepLabels"
            :key="label"
            class="inline-flex items-center gap-1.5 text-xs"
            :class="index === activeStep
              ? 'font-semibold text-foreground'
              : 'text-muted-foreground'"
          >
            <span
              class="inline-flex h-5 w-5 items-center justify-center rounded-full border text-[11px] font-bold"
              :class="index === activeStep
                ? 'border-transparent bg-brand text-brand-foreground'
                : index < activeStep
                  ? 'border-transparent bg-muted'
                  : ''"
            >
              {{ index + 1 }}
            </span>
            {{ label }}
          </li>
        </ol>

        <!-- Шаг 1: текущий контакт -->
        <template v-if="oldStep">
          <h3 class="text-sm font-bold">
            Шаг 1. Подтвердите текущий контакт
          </h3>

          <template v-if="oldByCall">
            <p class="text-sm">
              Позвоните с номера {{ oldTargetLabel }} на
            </p>
            <p class="text-2xl font-bold leading-tight">
              <a v-if="oldCallTel" class="text-inherit" :href="oldCallTel">{{ store.oldCallTo }}</a>
              <span v-else>{{ store.oldCallTo }}</span>
            </p>
            <p class="text-xs text-muted-foreground">
              Звонок бесплатный, сбрасывать не нужно — подтверждение придёт автоматически.
            </p>
            <p v-if="pollStatus?.oldStatus === 'pending'" class="text-xs text-muted-foreground">
              Ждём звонок… Проверяем автоматически каждые 5 секунд.
            </p>
            <Alert
              v-if="pollStatus?.oldStatus === 'expired' || pollStatus?.oldStatus === 'failed'"
              density="compact"
              kind="warning"
            >
              Окно звонка истекло. Начните заново — это займёт минуту.
            </Alert>

            <div class="flex flex-wrap gap-2">
              <Button
                :disabled="loading"
                :loading="loading"
                variant="brand"
                @click="confirmOld"
              >
                Я позвонил — проверить
              </Button>
              <Button :disabled="loading" variant="outlined" @click="cancel">
                Отменить
              </Button>
            </div>
          </template>

          <template v-else>
            <p class="text-sm">
              Код отправлен на {{ oldTargetLabel }}. Действует 10 минут.
            </p>
            <div class="space-y-2">
              <p class="text-xs text-muted-foreground">
                Код из письма
              </p>
              <OtpInput v-model="oldCode" :disabled="loading" />
            </div>
            <div class="flex flex-wrap gap-2">
              <Button
                :disabled="loading || !oldCode"
                :loading="loading"
                variant="brand"
                @click="confirmOld"
              >
                Далее
              </Button>
              <Button :disabled="loading" variant="outlined" @click="cancel">
                Отменить
              </Button>
            </div>
          </template>
        </template>

        <!-- Шаг 2: новый контакт -->
        <template v-else>
          <h3 class="text-sm font-bold">
            Шаг {{ stepLabels.length }}. Подтвердите новый контакт
          </h3>

          <template v-if="newByCall">
            <p class="text-sm">
              Позвоните с номера {{ newTargetLabel }} на
            </p>
            <p class="text-2xl font-bold leading-tight">
              <a v-if="newCallTel" class="text-inherit" :href="newCallTel">{{ store.newCallTo }}</a>
              <span v-else>{{ store.newCallTo }}</span>
            </p>
            <p class="text-xs text-muted-foreground">
              Звонок бесплатный — подтвердим автоматически и применим смену.
            </p>
            <Alert
              v-if="pollStatus?.newStatus === 'expired' || pollStatus?.newStatus === 'failed'"
              density="compact"
              kind="warning"
            >
              Окно звонка истекло — запросите новый звонок.
            </Alert>

            <div class="flex flex-wrap gap-2">
              <Button
                :disabled="loading"
                :loading="loading"
                variant="brand"
                @click="verify"
              >
                Проверить звонок
              </Button>
              <Button
                :disabled="loading || resendCooldown > 0"
                variant="outlined"
                @click="resend"
              >
                {{ resendCooldown > 0 ? `Новый звонок через ${resendCooldown} с` : 'Позвонить заново' }}
              </Button>
              <Button :disabled="loading" variant="text" @click="cancel">
                Отменить
              </Button>
            </div>
          </template>

          <template v-else>
            <p class="text-sm">
              Код отправлен на {{ newTargetLabel }}. Действует 10 минут.
            </p>
            <div class="space-y-2">
              <p class="text-xs text-muted-foreground">
                Код из письма
              </p>
              <OtpInput v-model="newCode" :disabled="loading" />
            </div>
            <div class="flex flex-wrap gap-2">
              <Button
                :disabled="loading || !newCode"
                :loading="loading"
                variant="brand"
                @click="verify"
              >
                Подтвердить смену
              </Button>
              <Button
                :disabled="loading || resendCooldown > 0"
                variant="outlined"
                @click="resend"
              >
                {{ resendCooldown > 0 ? `Отправить снова через ${resendCooldown} с` : 'Отправить код ещё раз' }}
              </Button>
              <Button :disabled="loading" variant="text" @click="cancel">
                Отменить
              </Button>
            </div>
          </template>
        </template>
      </template>
    </div>
  </Card>
</template>
