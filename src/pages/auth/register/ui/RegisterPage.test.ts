import type { HttpClient } from '@/shared/api'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setHttpClient } from '@/shared/api'

const routerMocks = vi.hoisted(() => ({
  replace: vi.fn(async () => undefined),
  push: vi.fn(async () => undefined),
}))

const routeQuery = vi.hoisted(() => ({ value: {} as Record<string, string> }))

vi.mock('vue-router', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRoute: () => ({ query: routeQuery.value }),
    useRouter: () => routerMocks,
  }
})

vi.mock('@/processes/auth-flow', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, registerEmailFlow: vi.fn(), registerPhoneFlow: vi.fn() }
})

function stubSettings (phone: { sms: boolean, call: boolean, auth: boolean, default: 'otp' | 'call' | null }) {
  setHttpClient({
    get: vi.fn(async () => ({ phone })),
    post: vi.fn(),
  } as unknown as HttpClient)
}

/** Стаб виджета: фиксируем полученные props (prefill) и не трогаем OTP-логику. */
const PhoneVerificationFormStub = {
  name: 'PhoneVerificationForm',
  props: ['purpose', 'initialPhone', 'pending', 'disabled', 'requireTerms', 'lockPhone', 'submitLabel'],
  emits: ['verified'],
  template: `
    <div class="stub-pv" :data-initial-phone="initialPhone">
      <button class="stub-verify" type="button"
        @click="$emit('verified', { phone: '+79991234567', verificationToken: 'vt-1', acceptedTerms: true })">
        verify
      </button>
    </div>
  `,
}

async function mountRegister () {
  const { default: RegisterPage } = await import('./RegisterPage.vue')
  return mount(RegisterPage, {
    global: {
      stubs: {
        RouterLink: true,
        PhoneVerificationForm: PhoneVerificationFormStub,
      },
    },
  })
}

describe('RegisterPage — гейтинг, prefill, поля имён (v1.12)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('definePage', (opts: unknown) => opts)
    routeQuery.value = {}
    routerMocks.push.mockReset().mockResolvedValue(undefined)
  })

  it('вкладка «Телефон» скрыта при выключенной телефонной авторизации', async () => {
    stubSettings({ sms: false, call: false, auth: false, default: null })

    const wrapper = await mountRegister()
    await vi.waitFor(() => {
      const tabs = wrapper.findAll('button').map(button => button.text())
      expect(tabs).toContain('E-mail')
      expect(tabs).not.toContain('Телефон')
    })
  })

  it('query { method: phone } — телефонная вкладка активна, номер предзаполнен', async () => {
    stubSettings({ sms: false, call: true, auth: true, default: 'call' })
    routeQuery.value = { method: 'phone', phone: '+79991234567' }

    const wrapper = await mountRegister()
    await vi.waitFor(() => {
      expect(wrapper.find('.stub-pv').attributes('data-initial-phone')).toBe('+79991234567')
    })
  })

  it('поля имён в phone-табе без name (иначе vee подключит их к email-валидации)', async () => {
    stubSettings({ sms: false, call: true, auth: true, default: 'call' })
    routeQuery.value = { method: 'phone' }

    const wrapper = await mountRegister()
    await flushPromises()

    const inputs = wrapper.findAll('input')
    const nameInputs = inputs.filter(input => input.attributes('name'))
    // Поля имён — единственные TextField на телефонной вкладке; `name` у них нет.
    expect(nameInputs.length).toBe(0)
    expect(inputs.length).toBeGreaterThanOrEqual(2)
  })
})
