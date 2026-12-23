import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpError, session, SessionRefreshError, setRefreshRequest } from '@/shared/api'
import { useAuthStore } from './auth.store'

describe('auth.store.refresh (uses the shared refresh path)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
    session.clear()
    session.setTokens('access-1', 'refresh-1', 300)
    setRefreshRequest(null)
  })

  afterEach(() => {
    setRefreshRequest(null)
  })

  it('applies the rotated pair', async () => {
    setRefreshRequest(async () => ({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 300,
    }))

    await useAuthStore().refresh()

    expect(session.accessToken.value).toBe('access-2')
    expect(session.refreshToken.value).toBe('refresh-2')
    expect(useAuthStore().isSessionActive).toBe(true)
  })

  it('keeps the session when refresh fails because of the network', async () => {
    setRefreshRequest(async () => {
      throw HttpError.network(new TypeError('Failed to fetch'))
    })

    await expect(useAuthStore().refresh()).rejects.toBeInstanceOf(SessionRefreshError)
    expect(session.accessToken.value).toBe('access-1')
    expect(session.refreshToken.value).toBe('refresh-1')
    expect(useAuthStore().isSessionActive).toBe(true)
  })

  it('clears the session when refresh is rejected as invalid_grant', async () => {
    setRefreshRequest(async () => {
      throw new HttpError(401, 'Unauthorized', 'invalid_grant', 'invalid')
    })

    await expect(useAuthStore().refresh()).rejects.toBeInstanceOf(SessionRefreshError)
    expect(session.isActive.value).toBe(false)
    expect(window.localStorage.getItem('app.refresh-token')).toBeNull()
  })

  it('isSessionUsable требует и access, и refresh', () => {
    const auth = useAuthStore()

    expect(auth.isSessionUsable).toBe(true)

    session.clear()
    expect(auth.isSessionUsable).toBe(false)
  })
})
