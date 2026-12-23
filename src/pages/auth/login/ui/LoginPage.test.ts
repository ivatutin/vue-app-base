import type { HttpClient } from '@/shared/api'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorCode, HttpError, setHttpClient } from '@/shared/api'

const routerMocks = vi.hoisted(() => ({
  replace: vi.fn(async () => undefined),
  push: vi.fn(async () => undefined),
}))

// Авто-импорты useRoute/useRouter резолвятся из vue-router — мокаем модуль,
// иначе без установленного роутера useRoute() возвращает undefined.
vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRoute: () => ({ query: {} }),
    useRouter: () => routerMocks,
  }
})

vi.mock('@/processes/auth-flow', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, loginFlow: vi.fn(), loginPhoneFlow: vi.fn() }
})

const loginPhoneFlow = vi.mocked((await import('@/processes/auth-flow')).loginPhoneFlow)

function stubSettings (phone: { sms: boolean, call: boolean, auth: boolean, default: 'otp' | 'call' | null }) {
  setHttpClient({
    get: vi.fn(async () => ({ phone })),
    post: vi.fn(),
  } as unknown as HttpClient)
}

/** Стаб виджета: кнопка эмитит `verified` — так проверяем реакцию страницы, а не виджет. */
const PhoneVerificationFormStub = {
  name: 'PhoneVerificationForm',
  props: ['purpose', 'initialPhone', 'pending', 'disabled', 'requireTerms', 'lockPhone', 'submitLabel'],
  emits: ['verified'],
  template: `
    <div>
      <button class="stub-verify" type="button"
        @click="$emit('verified', { phone: '+79991234567', verificationToken: 'vt-1' })">
        verify
      </button>
    </div>
  `,
}

async function mountLogin () {
  const { default: LoginPage } = await import('./LoginPage.vue')
  return mount(LoginPage, {
    global: {
      stubs: {
        RouterLink: true,
        PhoneVerificationForm: PhoneVerificationFormStub,
      },
    },
  })
}

describe('LoginPage — гейтинг и PhoneNotRegistered (v1.12)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('definePage', (opts: unknown) => opts)
    routerMocks.replace.mockReset().mockResolvedValue(undefined)
    routerMocks.push.mockReset().mockResolvedValue(undefined)
    loginPhoneFlow.mockReset()
  })

  it('вкладка «Телефон» видна, когда телефонная авторизация включена', async () => {
    stubSettings({ sms: false, call: true, auth: true, default: 'call' })

    const wrapper = await mountLogin()
    await flushPromises()

    const tabs = wrapper.findAll('[role="tab"]').map(tab => tab.text())
    expect(tabs).toContain('Телефон')
  })

  it('вкладка «Телефон» скрыта при выключенной телефонной авторизации (ADR-0026)', async () => {
    stubSettings({ sms: false, call: false, auth: false, default: null })

    const wrapper = await mountLogin()
    // Настройки грузятся асинхронно: ждём итогового состояния, а не первого рендера.
    await vi.waitFor(() => {
      const tabs = wrapper.findAll('[role="tab"]').map(tab => tab.text())
      expect(tabs).toContain('E-mail')
      expect(tabs).not.toContain('Телефон')
    })
  })

  it('PhoneNotRegistered → Alert + кнопка «Зарегистрироваться с этим номером» с query', async () => {
    stubSettings({ sms: false, call: true, auth: true, default: 'call' })
    loginPhoneFlow.mockRejectedValue(
      new HttpError(404, 'Not Found', ErrorCode.PHONE_NOT_REGISTERED, 'no account'),
    )

    const wrapper = await mountLogin()
    await flushPromises()

    // Переключаемся на вкладку «Телефон» (reka-ui активирует по mousedown/клавиатуре).
    await wrapper.findAll('button').find(button => button.text() === 'Телефон')!.trigger('mousedown')
    await flushPromises()

    await wrapper.find('.stub-verify').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Номер подтверждён, но аккаунта с ним нет')
    expect(wrapper.text()).toContain('Зарегистрироваться с этим номером')

    await wrapper.findAll('button').find(button => button.text() === 'Зарегистрироваться с этим номером')!.trigger('click')

    expect(routerMocks.push).toHaveBeenCalledWith({
      name: '/auth/register',
      query: { method: 'phone', phone: '+79991234567' },
    })
  })
})
