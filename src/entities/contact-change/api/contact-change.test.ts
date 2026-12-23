import type { HttpClient } from '@/shared/api'
import { describe, expect, it, vi } from 'vitest'
import { setHttpClient } from '@/shared/api'
import {
  cancelContactChange,
  confirmOldContact,
  fetchContactChangeStatus,
  requestContactChange,
  resendContactChange,
  verifyContactChange,
} from '.'

const REQUEST_RESPONSE = {
  changeToken: 'ct-1',
  requiresOldChallenge: true,
  oldChallengeId: 'old-1',
  newChallengeId: 'new-1',
  newMethod: 'otp',
  oldMethod: null,
  newCallTo: null,
  oldCallTo: null,
}

const STATUS_RESPONSE = {
  channel: 'email',
  newMethod: 'otp',
  oldMethod: null,
  requiresOldChallenge: true,
  newStatus: 'code',
  oldStatus: 'code',
  changeStatus: 'pending',
  oldVerified: false,
  newVerified: false,
  newTargetMasked: 'n***@example.test',
  oldTargetMasked: 'o***@example.test',
  newCallTo: null,
  oldCallTo: null,
  expiresAt: '2026-12-23T13:00:00.000Z',
}

describe('contact-change api', () => {
  it('request: POST с X-Reauth-Token, ответ разбирается вместе с каналом', async () => {
    const post = vi.fn(async () => REQUEST_RESPONSE)
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    const challenge = await requestContactChange('rt-1', {
      channel: 'email',
      newValue: 'new@example.test',
    })

    expect(post).toHaveBeenCalledWith(
      '/users/me/contact-change/request',
      { channel: 'email', newValue: 'new@example.test' },
      { headers: { 'X-Reauth-Token': 'rt-1' } },
    )
    expect(challenge).toMatchObject({
      changeToken: 'ct-1',
      requiresOldChallenge: true,
      channel: 'email',
      newValue: 'new@example.test',
      newMethod: 'otp',
    })
  })

  it('request: method передаётся только для phone (контракт v1.9)', async () => {
    const post = vi.fn(async () => ({
      ...REQUEST_RESPONSE,
      newMethod: 'call',
      oldMethod: 'otp',
      newCallTo: '+7 (800) 500-8275',
      oldCallTo: '+7 (800) 500-8276',
    }))
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    const challenge = await requestContactChange('rt-1', {
      channel: 'phone',
      newValue: '+79991234567',
      method: 'call',
    })

    expect(post).toHaveBeenCalledWith(
      '/users/me/contact-change/request',
      { channel: 'phone', newValue: '+79991234567', method: 'call' },
      { headers: { 'X-Reauth-Token': 'rt-1' } },
    )
    expect(challenge.newMethod).toBe('call')
    expect(challenge.newCallTo).toBe('+7 (800) 500-8275')
  })

  it('verify: newCode необязателен (звонок), oldCode уходит только когда он есть', async () => {
    const post = vi.fn(async () => undefined)
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    await verifyContactChange({ changeToken: 'ct-1' })
    expect(post).toHaveBeenLastCalledWith('/users/me/contact-change/verify', {
      changeToken: 'ct-1',
    })

    await verifyContactChange({ changeToken: 'ct-1', newCode: '123456', oldCode: '654321' })
    expect(post).toHaveBeenLastCalledWith('/users/me/contact-change/verify', {
      changeToken: 'ct-1',
      newCode: '123456',
      oldCode: '654321',
    })
  })

  it('cancel: POST с changeToken', async () => {
    const post = vi.fn(async () => undefined)
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    await cancelContactChange('ct-1')

    expect(post).toHaveBeenCalledWith('/users/me/contact-change/cancel', { changeToken: 'ct-1' })
  })

  it('status: GET по закодированному токену, DTO разбирается целиком', async () => {
    const get = vi.fn(async () => STATUS_RESPONSE)
    setHttpClient({ post: vi.fn(), get } as unknown as HttpClient)

    const status = await fetchContactChangeStatus('ct 1')

    expect(get).toHaveBeenCalledWith('/users/me/contact-change/ct%201/status')
    expect(status).toMatchObject({
      oldVerified: false,
      newTargetMasked: 'n***@example.test',
      expiresAt: '2026-12-23T13:00:00.000Z',
    })
  })

  it('verify-old: oldCode опционален и идемпотентен по ответу', async () => {
    const post = vi.fn(async () => ({ oldVerified: true, alreadyVerified: false }))
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    const result = await confirmOldContact({ changeToken: 'ct-1', oldCode: '654321' })

    expect(post).toHaveBeenCalledWith('/users/me/contact-change/verify-old', {
      changeToken: 'ct-1',
      oldCode: '654321',
    })
    expect(result).toEqual({ oldVerified: true, alreadyVerified: false })
  })

  it('resend: POST с changeToken, ответ несёт новый звонковый номер', async () => {
    const post = vi.fn(async () => ({
      newChallengeId: 'new-2',
      newMethod: 'call',
      newCallTo: '+7 (800) 500-8277',
      expiresAt: '2026-12-23T13:10:00.000Z',
    }))
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    const result = await resendContactChange('ct-1')

    expect(post).toHaveBeenCalledWith('/users/me/contact-change/resend', { changeToken: 'ct-1' })
    expect(result.newCallTo).toBe('+7 (800) 500-8277')
  })
})
