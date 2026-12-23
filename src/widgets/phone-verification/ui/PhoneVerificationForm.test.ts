import type { HttpClient } from '@/shared/api'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setHttpClient } from '@/shared/api'
import PhoneVerificationForm from './PhoneVerificationForm.vue'

function stubSettings (phone: { sms: boolean, call: boolean, auth: boolean, default: 'otp' | 'call' | null }) {
  setHttpClient({
    get: vi.fn(async () => ({ phone })),
    post: vi.fn(),
  } as unknown as HttpClient)
}

describe('PhoneVerificationForm — гейтинг по настройкам (ADR-0026)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('оба канала включены → переключатель «код / звонок» виден', async () => {
    stubSettings({ sms: true, call: true, auth: true, default: 'call' })

    const wrapper = mount(PhoneVerificationForm, { props: { purpose: 'sign-in' } })
    await vi.waitFor(() => {
      expect(wrapper.find('[role="radiogroup"]').exists()).toBe(true)
    })
  })

  it('только звонок → переключателя нет, отправка идёт звонком', async () => {
    stubSettings({ sms: false, call: true, auth: true, default: 'call' })

    const wrapper = mount(PhoneVerificationForm, { props: { purpose: 'sign-in' } })
    await vi.waitFor(() => {
      expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
    })
  })

  it('телефонная авторизация выключена → предупреждение вместо формы', async () => {
    stubSettings({ sms: false, call: false, auth: false, default: null })

    const wrapper = mount(PhoneVerificationForm, { props: { purpose: 'sign-in' } })
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('отключены')
    })
    expect(wrapper.find('input[type="tel"], input').exists()).toBe(false)
  })

  it('сбой GET /settings/public → fallback считается готовым, форма активна (не заблокирована)', async () => {
    // Регрессия: раньше fallback оставлял loaded=false, и canSend навсегда
    // блокировал отправку — вход по телефону ломался из-за одного упавшего запроса.
    setHttpClient({
      get: vi.fn(async () => {
        throw new Error('network down')
      }),
      post: vi.fn(),
    } as unknown as HttpClient)

    const wrapper = mount(PhoneVerificationForm, { props: { purpose: 'sign-in' } })
    await vi.waitFor(() => {
      expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
    })

    // Форма активна: после загрузки fallback-канал 'call' → кнопка «Позвонить»
    // существует (гейтинг «канал не определён» не заблокировал отправку навсегда).
    expect(wrapper.text()).not.toContain('отключены')
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Позвонить')
    })
  })
})
