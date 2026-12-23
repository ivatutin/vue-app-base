import type { HttpClient } from '@/shared/api'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorCode, HttpError, setHttpClient } from '@/shared/api'

const ADMIN_DTO = {
  phone: {
    requested: { sms: false, call: true },
    effective: { sms: false, call: true },
    reasons: [],
    version: 3,
    updatedAt: '2026-12-23T12:00:00.000Z',
    updatedBy: 'admin@example.test',
    default: 'call',
  },
}

function stub (handlers: { get?: () => Promise<unknown>, patch?: (path: string, body: unknown) => Promise<unknown> }) {
  setHttpClient({
    get: vi.fn(async () => handlers.get ? handlers.get() : ADMIN_DTO),
    patch: vi.fn(async (path: string, body: unknown) => handlers.patch ? handlers.patch(path, body) : ADMIN_DTO),
    post: vi.fn(),
  } as unknown as HttpClient)
}

async function mountPage () {
  const { default: AdminSettingsPage } = await import('./AdminSettingsPage.vue')
  return mount(AdminSettingsPage)
}

describe('AdminSettingsPage (контракт v1.9, ADR-0026)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('definePage', (opts: unknown) => opts)
  })

  it('грузит requested/effective и показывает фактическое состояние каналов', async () => {
    stub({})

    const wrapper = await mountPage()
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Код по SMS')
    })

    expect(wrapper.text()).toContain('Обратный звонок')
    expect(wrapper.text()).toContain('работает') // effective.call = true
    expect(wrapper.text()).toContain('admin@example.test')
  })

  it('сохраняет раздел целиком с version (оптимистичная блокировка)', async () => {
    const patch = vi.fn(async () => ADMIN_DTO)
    stub({ patch })

    const wrapper = await mountPage()
    await vi.waitFor(() => {
      expect(wrapper.find('input[type="checkbox"]').exists()).toBe(true)
    })

    // Включаем SMS: requested.sms false → true.
    await wrapper.findAll('input[type="checkbox"]')[0]!.setValue(true)
    await wrapper.findAll('button').find(button => button.text() === 'Сохранить')!.trigger('click')
    await flushPromises()

    expect(patch).toHaveBeenCalledWith('/admin/settings/phone', {
      value: { sms: true, call: true },
      version: 3,
    })
    expect(wrapper.text()).toContain('Сохранено')
  })

  it('SettingConflict → перечитывает раздел и объясняет', async () => {
    const conflict = new HttpError(409, 'Conflict', ErrorCode.SETTING_CONFLICT, 'stale', {
      currentVersion: 4,
    })
    let reads = 0
    const get = vi.fn(async () => {
      reads += 1
      return reads === 1 ? ADMIN_DTO : { ...ADMIN_DTO, phone: { ...ADMIN_DTO.phone, version: 4 } }
    })
    stub({
      get,
      patch: async () => {
        throw conflict
      },
    })

    const wrapper = await mountPage()
    await vi.waitFor(() => {
      expect(wrapper.find('input[type="checkbox"]').exists()).toBe(true)
    })

    await wrapper.findAll('input[type="checkbox"]')[0]!.setValue(true)
    await wrapper.findAll('button').find(button => button.text() === 'Сохранить')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Настройку изменили в другой сессии')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('SettingInvalid — текст по details.reason', async () => {
    const invalid = new HttpError(422, 'Unprocessable', ErrorCode.SETTING_INVALID, 'bad', {
      reason: 'sms_provider_not_configured',
    })
    stub({
      patch: async () => {
        throw invalid
      },
    })

    const wrapper = await mountPage()
    await vi.waitFor(() => {
      expect(wrapper.find('input[type="checkbox"]').exists()).toBe(true)
    })

    await wrapper.findAll('input[type="checkbox"]')[1]!.setValue(false) // выключаем звонок → оба false
    await wrapper.findAll('input[type="checkbox"]')[0]!.setValue(false)
    await wrapper.findAll('button').find(button => button.text() === 'Сохранить')!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('SMS-провайдер не настроен на сервере')
  })
})
