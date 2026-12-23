<script setup lang="ts">
  import { useNotificationStore } from '@/entities/notification'
  import { useSettingsStore } from '@/entities/settings'
  import { loginFlow, loginPhoneFlow } from '@/processes/auth-flow'
  import { ErrorCode, getErrorMessage, HttpError, matchError } from '@/shared/api'
  import { emailSchema } from '@/shared/model/credentials'
  import {
    Alert,
    Button,
    Card,
    Form,
    PasswordInput,
    Spacer,
    Tabs,
    TabsContent,
    TabsList,
    TabsTrigger,
    TextField,
  } from '@/shared/ui/base'
  import { PhoneVerificationForm } from '@/widgets/phone-verification'

  definePage({
    meta: {
      noAuth: true,
      layout: 'auth',
    },
  })

  const router = useRouter()
  const route = useRoute()
  const notification = useNotificationStore()
  const settings = useSettingsStore()

  /**
   * Вкладка «Телефон» живёт по настройкам продукта (ADR-0026): если админ выключил
   * оба канала, телефонного входа нет — вкладку не показываем вообще, а не предлагаем
   * форму, которая ответит `403 PhoneAuthDisabled`.
   */
  const phoneTabAvailable = computed(() => settings.phoneAuthEnabled)

  const tab = ref('email')
  const email = ref('')
  const password = ref('')
  const error = ref<string | null>(null)
  const loading = ref(false)

  /**
   * Email проверяем локально: иначе номер, введённый не в ту вкладку (телефон в поле e-mail),
   * уходил на бэкенд и возвращался `400 ZodValidationException` — а пользователь видел
   * generic «Что-то пошло не так». Для входа по номеру — соседняя вкладка «Телефон».
   */
  const emailValid = computed(() => email.value === '' || emailSchema.safeParse(email.value).success)

  /**
   * Возврат после сброса пароля: подтверждаем тостом. Сегодня Keycloak показывает
   * свою страницу и в приложение не возвращает (`executeActionsEmail` идёт без
   * `client_id`/`redirect_uri`), поэтому параметр — задел на будущее; обработчик
   * заодно убирает `?reset` из URL, чтобы тост не повторялся при обновлении.
   */
  onMounted(() => {
    void settings.ensureLoaded()
    if (route.query.reset === 'success') {
      notification.push({ kind: 'success', message: 'Пароль обновлён. Войдите с новым паролем.' })
      void router.replace({ name: '/auth/login' })
    }
  })

  async function submit () {
    // Enter в форме может сработать повторно, пока идёт запрос: `Button` блокируется по
    // `loading`, но submit-событие приходит и от клавиатуры.
    if (loading.value) {
      return
    }

    error.value = null
    loading.value = true
    try {
      await loginFlow(email.value, password.value)
      await router.replace({ name: '/dashboard' })
    } catch (error_) {
      // Текст берём из реестра кодов, а не из `HttpError.message`: в сообщении сервера
      // приходит английская строка (`Invalid credentials`), которую нельзя показывать.
      error.value = getErrorMessage(error_)
    } finally {
      loading.value = false
    }
  }

  /**
   * Телефонный вход: виджет уже подтвердил номер, `sign-in/phone` отдаёт токены.
   *
   * `404 PhoneNotRegistered` (контракт v1.12): номер подтверждён, но аккаунта с ним
   * нет — показываем честный переход в регистрацию с этим же номером, а не «неверные
   * данные». Подтверждение при регистрации придётся пройти заново (токен одноразовый).
   * Остальные `401` — единый текст anti-enumeration.
   */
  const notRegisteredPhone = ref<string | null>(null)

  async function onPhoneVerified (payload: { phone: string, verificationToken: string }): Promise<void> {
    if (loading.value) {
      return
    }

    error.value = null
    notRegisteredPhone.value = null
    loading.value = true

    try {
      await loginPhoneFlow(payload.phone, payload.verificationToken)
      await router.replace({ name: '/dashboard' })
    } catch (error_) {
      if (matchError(error_, ErrorCode.PHONE_NOT_REGISTERED)) {
        notRegisteredPhone.value = payload.phone
        error.value = getErrorMessage(error_)
      } else {
        error.value = error_ instanceof HttpError && error_.status === 401
          ? 'Не удалось войти по этому номеру'
          : 'Не удалось войти'
      }
    } finally {
      loading.value = false
    }
  }

  function goRegister (): void {
    if (!notRegisteredPhone.value) {
      return
    }
    void router.push({
      name: '/auth/register',
      query: { method: 'phone', phone: notRegisteredPhone.value },
    })
  }
</script>

<template>
  <Form @submit="submit">
    <Card title="Вход" width="100%">
      <Alert v-if="error" class="mb-4" density="compact" kind="error">
        {{ error }}
      </Alert>

      <Tabs v-model="tab">
        <TabsList class="mb-4">
          <TabsTrigger value="email">E-mail</TabsTrigger>
          <TabsTrigger v-if="phoneTabAvailable" value="phone">Телефон</TabsTrigger>
        </TabsList>

        <TabsContent class="space-y-4" value="email">
          <TextField
            v-model="email"
            autocomplete="email"
            :disabled="loading"
            :error="emailValid ? null : 'Некорректный e-mail. Для входа по номеру — вкладка «Телефон»'"
            label="E-mail"
            required
            type="email"
          />
          <PasswordInput
            v-model="password"
            autocomplete="current-password"
            :disabled="loading"
            label="Пароль"
            required
          />
        </TabsContent>

        <TabsContent v-if="phoneTabAvailable" value="phone">
          <PhoneVerificationForm
            :disabled="loading"
            :pending="loading"
            purpose="sign-in"
            @verified="onPhoneVerified"
          />

          <div v-if="notRegisteredPhone" class="space-y-3">
            <Alert density="compact" kind="info">
              Номер подтверждён, но аккаунта с ним нет. Создайте аккаунт — подтверждение
              номера при регистрации потребуется пройти снова (это минута).
            </Alert>
            <Button
              class="w-full"
              :disabled="loading"
              variant="brand"
              @click="goRegister"
            >
              Зарегистрироваться с этим номером
            </Button>
          </div>

          <p v-else class="text-sm text-muted-foreground">
            Впервые здесь?
            <RouterLink
              class="text-brand underline"
              :to="{ name: '/auth/register', query: { method: 'phone' } }"
            >
              Создайте аккаунт по телефону
            </RouterLink>
          </p>
        </TabsContent>
      </Tabs>
      <template #footer>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <RouterLink
            class="text-sm text-muted-foreground underline"
            :to="{ name: '/auth/forgot-password' }"
          >
            Забыли пароль?
          </RouterLink>
          <RouterLink
            class="text-sm text-muted-foreground underline"
            :to="{ name: '/auth/register' }"
          >
            Создать аккаунт
          </RouterLink>
        </div>
        <Spacer />
        <Button
          v-if="tab === 'email'"
          :disabled="!email || !password || !emailValid"
          :loading="loading"
          type="submit"
          variant="brand"
        >
          Войти
        </Button>
      </template>
    </Card>
  </Form>
</template>
