import type { HttpClient } from '@/shared/api'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setHttpClient } from '@/shared/api'
import { useSettingsStore } from './settings.store'

const PHONE = { sms: false, call: true, auth: true, default: 'call' }

function stub (get: (path: string, options?: unknown) => Promise<unknown>) {
  setHttpClient({ get, post: vi.fn(), patch: vi.fn() } as unknown as HttpClient)
}

describe('settings.store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('fallback до загрузки: call-only, вкладка видима', () => {
    const store = useSettingsStore()

    expect(store.phoneAuthEnabled).toBe(true)
    expect(store.smsEnabled).toBe(false)
    expect(store.callEnabled).toBe(true)
    expect(store.hasChannelChoice).toBe(false)
    expect(store.defaultMethod).toBe('call')
  })

  it('загружает публичные настройки и применяет effective-значения', async () => {
    stub(async () => ({ phone: { sms: true, call: true, auth: true, default: 'call' } }))

    await useSettingsStore().load()

    const store = useSettingsStore()
    expect(store.loaded).toBe(true)
    expect(store.smsEnabled).toBe(true)
    expect(store.hasChannelChoice).toBe(true)
  })

  it('оба канала выключены → phoneAuthEnabled=false, default=null', async () => {
    stub(async () => ({ phone: { sms: false, call: false, auth: false, default: null } }))

    await useSettingsStore().load()

    const store = useSettingsStore()
    expect(store.phoneAuthEnabled).toBe(false)
    expect(store.defaultMethod).toBe('otp')
  })

  it('сбой загрузки → fallback, loaded=false, ensureLoaded повторится', async () => {
    stub(async () => {
      throw new Error('network down')
    })

    await useSettingsStore().ensureLoaded()

    const store = useSettingsStore()
    expect(store.loaded).toBe(false)
    expect(store.phoneAuthEnabled).toBe(true)
    expect(store.defaultMethod).toBe('call')
  })

  it('ensureLoaded делит один запрос между одновременными вызывающими', async () => {
    const get = vi.fn(async () => ({ phone: PHONE }))
    stub(get)

    await Promise.all([useSettingsStore().ensureLoaded(), useSettingsStore().ensureLoaded()])

    expect(get).toHaveBeenCalledOnce()
  })

  it('reset возвращает fallback', async () => {
    stub(async () => ({ phone: { sms: true, call: true, auth: true, default: 'call' } }))
    const store = useSettingsStore()
    await store.load()

    store.reset()

    expect(store.loaded).toBe(false)
    expect(store.smsEnabled).toBe(false)
  })
})
