import type { ContactChangeActions } from '../model/useContactChangeWizard'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { type ContactChangeStatusDto, fetchContactChangeStatus, useContactChangeStore } from '@/entities/contact-change'
import { fetchPublicSettings } from '@/entities/settings/api/settings.api'
import { ErrorCode, HttpError } from '@/shared/api'
import ContactChangeCard from './ContactChangeCard.vue'

vi.mock('@/entities/settings/api/settings.api', () => ({
  fetchPublicSettings: vi.fn(),
}))

vi.mock('@/entities/contact-change', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, fetchContactChangeStatus: vi.fn() }
})

const mockedRequest = vi.fn(async () => undefined)
const mockedConfirmOld = vi.fn(async () => undefined)
const mockedResend = vi.fn(async () => undefined)
const mockedVerify = vi.fn(async () => undefined)
const mockedCancel = vi.fn(async () => undefined)
const mockedStatus = vi.mocked(fetchContactChangeStatus)
const mockedSettings = vi.mocked(fetchPublicSettings)
const routerReplace = vi.fn(async (_path: string) => undefined)

let actions: ContactChangeActions

const wrappers: Array<ReturnType<typeof mount>> = []

const STATUS: ContactChangeStatusDto = {
  channel: 'email',
  newMethod: 'otp',
  oldMethod: 'otp',
  requiresOldChallenge: true,
  newStatus: 'code',
  oldStatus: 'code',
  changeStatus: 'pending',
  oldVerified: false,
  newVerified: false,
  newTargetMasked: 'n***@example.com',
  oldTargetMasked: 'o***@example.com',
  newCallTo: null,
  oldCallTo: null,
  expiresAt: null,
}

function mountCard () {
  const wrapper = mount(ContactChangeCard, {
    props: { actions },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return wrapper
}

function requestChallenge (overrides: Partial<Parameters<ReturnType<typeof useContactChangeStore>['startChallenge']>[0]> = {}) {
  return {
    changeToken: 'change-1',
    requiresOldChallenge: true,
    oldChallengeId: 'old-challenge',
    newChallengeId: 'new-challenge',
    newMethod: 'otp' as const,
    oldMethod: 'otp' as const,
    newCallTo: null,
    oldCallTo: null,
    channel: 'email' as const,
    newValue: 'new@example.com',
    ...overrides,
  }
}

beforeAll(() => {
  vi.stubGlobal('useRouter', () => ({ replace: routerReplace }))
})

beforeEach(() => {
  setActivePinia(createPinia())
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.innerHTML = ''
  routerReplace.mockReset()
  routerReplace.mockResolvedValue(undefined)
  mockedRequest.mockReset()
  mockedConfirmOld.mockReset()
  mockedResend.mockReset()
  mockedVerify.mockReset()
  mockedCancel.mockReset()
  mockedStatus.mockReset()
  mockedSettings.mockReset()
  mockedSettings.mockResolvedValue({
    phone: { sms: true, call: true, auth: true, default: 'otp' },
  })

  actions = {
    requestContactChangeFlow: mockedRequest,
    confirmOldContactFlow: mockedConfirmOld,
    resendContactChangeFlow: mockedResend,
    verifyContactChangeFlow: mockedVerify,
    cancelContactChangeFlow: mockedCancel,
    onVerified: () => routerReplace('/auth/login'),
  }

  const store = useContactChangeStore()
  mockedConfirmOld.mockImplementation(async () => {
    store.markOldVerified()
  })
  mockedVerify.mockImplementation(async () => {
    store.reset()
  })
  mockedCancel.mockImplementation(async () => {
    store.reset()
  })
  mockedStatus.mockImplementation(async () => ({
    ...STATUS,
    oldVerified: store.oldVerified,
  }))
})

afterEach(() => {
  while (wrappers.length > 0) {
    wrappers.pop()!.unmount()
  }
  document.body.innerHTML = ''
})

describe('ContactChangeCard: сценарий смены контакта', () => {
  it('форма: readonly до фокуса, запрос с паролем, переход к шагу подтверждения', async () => {
    mockedRequest.mockImplementation(async () => {
      useContactChangeStore().startChallenge(requestChallenge({ requiresOldChallenge: false }))
    })
    const wrapper = mountCard()
    await flushPromises()

    const contact = wrapper.get('input[autocomplete="off"]')
    expect(contact.attributes('readonly')).toBeDefined()
    await contact.trigger('pointerdown')
    expect(contact.attributes('readonly')).toBeUndefined()

    await contact.setValue('  new@example.com  ')
    const password = wrapper.get('input[autocomplete="current-password"]')
    await password.setValue('secret-password')
    expect(wrapper.findAll('button').find(button => button.text() === 'Продолжить')!.attributes('disabled')).toBeUndefined()

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(mockedRequest).toHaveBeenCalledWith({
      currentPassword: 'secret-password',
      channel: 'email',
      newValue: 'new@example.com',
    })
    expect(wrapper.text()).toContain('Шаг 1. Подтвердите новый контакт')
  })

  it('форма: телефонный канал с выбором способа и ошибка запроса', async () => {
    mockedRequest.mockRejectedValue(new HttpError(503, 'Service Unavailable', 'Service Unavailable', 'нет'))
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.findAll('button').find(button => button.text() === 'Телефон')!.trigger('click')
    expect(wrapper.find('[aria-label="Способ подтверждения"]').exists()).toBe(true)
    await wrapper.findAll('button').find(button => button.text() === 'Обратный звонок')!.trigger('click')
    await wrapper.get('input[autocomplete="off"]').trigger('pointerdown')
    await wrapper.get('input[autocomplete="off"]').setValue('+79991234567')
    await wrapper.get('input[autocomplete="current-password"]').setValue('secret-password')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(mockedRequest).toHaveBeenCalledWith({
      currentPassword: 'secret-password',
      channel: 'phone',
      newValue: '+79991234567',
      method: 'call',
    })
    expect(wrapper.text()).toContain('Сервис временно недоступен')
  })

  it('шаг 1 → шаг 2: подтверждение старого и нового контакта, затем /auth/login', async () => {
    const store = useContactChangeStore()
    store.startChallenge(requestChallenge())
    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.text()).toContain('Шаг 1. Подтвердите текущий контакт')
    await wrapper.get('input[aria-label="Цифра 1 из 6"]').setValue('123456')
    await wrapper.findAll('button').find(button => button.text() === 'Далее')!.trigger('click')
    await flushPromises()

    expect(mockedConfirmOld).toHaveBeenCalledWith({ oldCode: '123456' })
    expect(mockedStatus).toHaveBeenCalledWith('change-1')
    expect(wrapper.text()).toContain('Шаг 2. Подтвердите новый контакт')

    await wrapper.get('input[aria-label="Цифра 1 из 6"]').setValue('654321')
    await wrapper.findAll('button').find(button => button.text() === 'Подтвердить смену')!.trigger('click')
    await flushPromises()

    expect(mockedVerify).toHaveBeenCalledWith({ newCode: '654321' })
    expect(routerReplace).toHaveBeenCalledWith('/auth/login')
  })

  it('шаг 2: повторная отправка с кулдауном, лимит и отмена', async () => {
    const store = useContactChangeStore()
    store.startChallenge(requestChallenge({ requiresOldChallenge: false }))
    mockedResend.mockRejectedValueOnce(new HttpError(
      429,
      'Too Many Requests',
      'OtpRateLimited',
      'Слишком часто',
      { retryAfter: 30 },
    ))
    const wrapper = mountCard()
    await flushPromises()

    await wrapper.findAll('button').find(button => button.text() === 'Отправить код ещё раз')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Слишком часто — повторить можно через 30 сек')

    await wrapper.findAll('button').find(button => button.text() === 'Отменить')!.trigger('click')
    await flushPromises()
    expect(mockedCancel).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Продолжить')
  })

  it('мастер не вызывает dev-warn TextField (поля без name)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = mountCard()
    await flushPromises()

    expect(warn).not.toHaveBeenCalled()
    wrapper.unmount()
    wrappers.splice(wrappers.indexOf(wrapper), 1)
    warn.mockRestore()
  })

  it('звонковый шаг: поллинг статуса подтверждает смену автоматически', async () => {
    const store = useContactChangeStore()
    store.startChallenge(requestChallenge({ requiresOldChallenge: false, newMethod: 'call', newCallTo: '+7 (800) 500-8275' }))

    // Первый опрос стартует сразу после mount — держим его на промисе,
    // чтобы проверить рендер шага до подтверждения.
    let resolveStatus: ((value: ContactChangeStatusDto) => void) | null = null
    mockedStatus.mockImplementation(() => new Promise(resolve => {
      resolveStatus = resolve
    }))

    const wrapper = mountCard()
    await flushPromises()

    expect(wrapper.text()).toContain('Позвоните с номера')
    expect(wrapper.text()).toContain('+7 (800) 500-8275')

    resolveStatus!({
      ...STATUS,
      requiresOldChallenge: false,
      newMethod: 'call',
      newStatus: 'verified',
    })
    await flushPromises()

    expect(mockedVerify).toHaveBeenCalledWith({ newCode: undefined })
    expect(routerReplace).toHaveBeenCalledWith('/auth/login')
  })

  it('CallVerificationPending (контракт v1.10) → hint с остатком окна, а не ошибка', async () => {
    const store = useContactChangeStore()
    store.startChallenge(requestChallenge({ requiresOldChallenge: true, oldMethod: 'call', oldCallTo: '+7 (800) 500-0000' }))
    mockedStatus.mockResolvedValue({
      ...STATUS,
      oldMethod: 'call',
      oldStatus: 'pending',
    })
    mockedConfirmOld.mockRejectedValueOnce(new HttpError(
      422,
      'Unprocessable',
      ErrorCode.CALL_VERIFICATION_PENDING,
      'call not recorded yet',
      { retryAfter: 45 },
    ))

    const wrapper = mountCard()
    await flushPromises()

    await wrapper.findAll('button').find(button => button.text() === 'Я позвонил — проверить')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Звонок пока не зафиксирован. Подождите через 45 сек')
  })
})
