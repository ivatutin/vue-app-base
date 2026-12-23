import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useContactChangeStore } from './contact-change.store'

const CHALLENGE = {
  changeToken: 'ct-1',
  requiresOldChallenge: true,
  oldChallengeId: 'old-1',
  newChallengeId: 'new-1',
  newMethod: 'call' as const,
  oldMethod: 'otp' as const,
  newCallTo: '+7 (800) 500-8275',
  oldCallTo: null,
  channel: 'phone' as const,
  newValue: '+79991234567',
}

describe('contact-change store: переживание перезагрузки (app.contact-change.pending)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
  })

  it('startChallenge запоминает методы/номера; restore() возвращает стадию и токен', () => {
    useContactChangeStore().startChallenge(CHALLENGE)

    // Имитация F5: новая pinia + новый инстанс стора + явный restore (его зовёт мастер).
    setActivePinia(createPinia())
    const restored = useContactChangeStore()
    restored.restore()

    expect(restored.stage).toBe('codes')
    expect(restored.changeToken).toBe('ct-1')
    expect(restored.requiresOldChallenge).toBe(true)
    expect(restored.newValue).toBe('+79991234567')
    expect(restored.newMethod).toBe('call')
    expect(restored.newCallTo).toBe('+7 (800) 500-8275')
  })

  it('step: old, пока шаг 1 не пройден; markOldVerified переключает на new', () => {
    const store = useContactChangeStore()
    store.startChallenge(CHALLENGE)

    expect(store.step).toBe('old')

    store.markOldVerified()
    expect(store.step).toBe('new')
  })

  it('step: без requiresOldChallenge сразу new', () => {
    const store = useContactChangeStore()
    store.startChallenge({ ...CHALLENGE, requiresOldChallenge: false })

    expect(store.step).toBe('new')
  })

  it('syncFromStatus применяет oldVerified и номера звонков', () => {
    const store = useContactChangeStore()
    store.startChallenge(CHALLENGE)

    store.syncFromStatus({ oldVerified: true, newCallTo: '+7 (800) 500-0000', oldCallTo: null })

    expect(store.oldVerified).toBe(true)
    expect(store.newCallTo).toBe('+7 (800) 500-0000')
    expect(store.step).toBe('new')
  })

  it('applyResend обновляет номер звонка и персистит', () => {
    const store = useContactChangeStore()
    store.startChallenge(CHALLENGE)

    store.applyResend('+7 (800) 500-1111')

    expect(store.newCallTo).toBe('+7 (800) 500-1111')
  })

  it('reset очищает сохранённую смену', () => {
    const store = useContactChangeStore()

    store.startChallenge(CHALLENGE)
    store.reset()

    expect(sessionStorage.getItem('app.contact-change.pending')).toBeNull()
    expect(store.stage).toBe('idle')
  })

  it('устаревшая запись (старше 10 минут) не восстанавливается', () => {
    sessionStorage.setItem('app.contact-change.pending', JSON.stringify({
      ...CHALLENGE,
      requestedAt: Date.now() - 11 * 60 * 1000,
    }))

    const store = useContactChangeStore()
    store.restore()

    expect(store.stage).toBe('idle')
    expect(sessionStorage.getItem('app.contact-change.pending')).toBeNull()
  })
})
