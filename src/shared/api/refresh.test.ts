import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  HttpError,
  onSessionExpired,
  refreshSession,
  session,
  setRefreshRequest,
} from './index'
import { tokenStorage } from './token-storage'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')

describe('refreshSession (single refresh path)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    window.localStorage.clear()
    onSessionExpired(null)
    session.clear()
    session.setTokens('access-1', 'refresh-1', 300)
    setRefreshRequest(null)
  })

  afterEach(() => {
    setRefreshRequest(null)
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('returns missing when there is no refresh token', async () => {
    session.clear()
    const handler = vi.fn()
    setRefreshRequest(handler)

    await expect(refreshSession()).resolves.toEqual({ outcome: 'missing' })
    expect(handler).not.toHaveBeenCalled()
  })

  it('stores the new pair and expiresAt on success', async () => {
    setRefreshRequest(async () => ({
      accessToken: 'access-2',
      refreshToken: 'refresh-2',
      expiresIn: 600,
    }))

    const result = await refreshSession()

    expect(result.outcome).toBe('refreshed')
    expect(session.accessToken.value).toBe('access-2')
    expect(session.refreshToken.value).toBe('refresh-2')
    expect(session.expiresAt.value).toBe(NOW + 600_000)
    expect(tokenStorage.getRefreshToken()).toBe('refresh-2')
  })

  it('clears tokens on 401 invalid_grant (по статусу, не по errorName)', async () => {
    setRefreshRequest(async () => {
      throw new HttpError(401, 'Unauthorized', 'invalid_grant', 'invalid')
    })

    const result = await refreshSession()

    expect(result.outcome).toBe('invalid')
    expect(session.accessToken.value).toBeNull()
    expect(session.refreshToken.value).toBeNull()
    expect(tokenStorage.getAccessToken()).toBeNull()
  })

  it('clears tokens on 400 invalid_grant', async () => {
    setRefreshRequest(async () => {
      throw new HttpError(400, 'Bad Request', 'invalid_grant', 'invalid')
    })

    await expect(refreshSession()).resolves.toMatchObject({ outcome: 'invalid' })
    expect(session.isActive.value).toBe(false)
  })

  it('keeps tokens on 5xx', async () => {
    setRefreshRequest(async () => {
      throw new HttpError(503, 'Service Unavailable', 'Service Unavailable', 'keycloak down')
    })

    const result = await refreshSession()

    expect(result.outcome).toBe('unavailable')
    expect(session.accessToken.value).toBe('access-1')
    expect(session.refreshToken.value).toBe('refresh-1')
    expect(tokenStorage.getRefreshToken()).toBe('refresh-1')
  })

  it('keeps tokens on network and timeout failures', async () => {
    for (const error of [HttpError.network(new TypeError('Failed to fetch')), HttpError.timeout(10_000)]) {
      setRefreshRequest(async () => {
        throw error
      })
      await expect(refreshSession()).resolves.toMatchObject({ outcome: 'unavailable' })
      expect(session.refreshToken.value).toBe('refresh-1')
      expect(tokenStorage.getRefreshToken()).toBe('refresh-1')
    }
  })

  it('keeps tokens on a malformed 200 response', async () => {
    setRefreshRequest(async () => ({ accessToken: 'only-access' }))

    await expect(refreshSession()).resolves.toMatchObject({ outcome: 'unavailable' })
    expect(session.refreshToken.value).toBe('refresh-1')
  })

  it('refreshes once for concurrent callers', async () => {
    let resolvePair: ((value: unknown) => void) | null = null
    const handler = vi.fn(() => new Promise(resolve => {
      resolvePair = resolve
    }))
    setRefreshRequest(handler)

    const first = refreshSession()
    const second = refreshSession()
    // Лок и чтение storage — асинхронные: даём цепочке дойти до транспорта.
    await vi.advanceTimersByTimeAsync(0)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(resolvePair).not.toBeNull()

    resolvePair!({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 300 })
    await expect(first).resolves.toMatchObject({ outcome: 'refreshed' })
    await expect(second).resolves.toMatchObject({ outcome: 'refreshed' })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('adopts a token rotated by another tab without a second request', async () => {
    const handler = vi.fn()
    setRefreshRequest(handler)
    // Другая вкладка уже обновила пару.
    window.localStorage.setItem('app.access-token', 'access-other')
    window.localStorage.setItem('app.refresh-token', 'refresh-other')
    window.localStorage.setItem('app.access-expires-at', String(NOW + 300_000))

    const result = await refreshSession()

    expect(result.outcome).toBe('refreshed')
    expect(handler).not.toHaveBeenCalled()
    expect(session.accessToken.value).toBe('access-other')
    expect(session.refreshToken.value).toBe('refresh-other')
  })

  it('uses navigator.locks with the template lock name when available', async () => {
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task())
    const fakeNavigator = Object.create(globalThis.navigator) as Navigator
    Object.defineProperty(fakeNavigator, 'locks', { value: { request } })
    vi.stubGlobal('navigator', fakeNavigator)
    setRefreshRequest(async () => ({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 300 }))

    await refreshSession()

    expect(request).toHaveBeenCalledWith('app:auth-refresh', expect.any(Function))
  })

  it('uses tokens rotated while it was waiting for the cross-tab lock', async () => {
    const handler = vi.fn()
    setRefreshRequest(handler)
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => {
      // Другая вкладка получила лок первой и записала новую пару.
      window.localStorage.setItem('app.access-token', 'access-other')
      window.localStorage.setItem('app.refresh-token', 'refresh-other')
      window.localStorage.setItem('app.access-expires-at', String(NOW + 300_000))
      return task()
    })
    const fakeNavigator = Object.create(globalThis.navigator) as Navigator
    Object.defineProperty(fakeNavigator, 'locks', { value: { request } })
    vi.stubGlobal('navigator', fakeNavigator)

    const result = await refreshSession()

    expect(result.outcome).toBe('refreshed')
    expect(handler).not.toHaveBeenCalled()
    expect(session.refreshToken.value).toBe('refresh-other')
  })

  it('ignores the response of a refresh started before logout + login', async () => {
    let resolvePair: ((value: unknown) => void) | null = null
    setRefreshRequest(() => new Promise(resolve => {
      resolvePair = resolve
    }))
    const pending = refreshSession()
    await vi.advanceTimersByTimeAsync(0)

    session.clear()
    session.setTokens('access-new', 'refresh-new', 300)
    resolvePair!({ accessToken: 'access-old', refreshToken: 'refresh-old', expiresIn: 300 })

    await expect(pending).resolves.toMatchObject({ outcome: 'refreshed' })
    expect(session.accessToken.value).toBe('access-new')
    expect(session.refreshToken.value).toBe('refresh-new')
  })

  it('does not wipe a new session with an old invalid_grant response', async () => {
    let rejectPair: ((error: unknown) => void) | null = null
    setRefreshRequest(() => new Promise((_resolve, reject) => {
      rejectPair = reject
    }))
    const pending = refreshSession()
    await vi.advanceTimersByTimeAsync(0)

    session.clear()
    session.setTokens('access-new', 'refresh-new', 300)
    rejectPair!(new HttpError(401, 'Unauthorized', 'invalid_grant', 'invalid'))

    await expect(pending).resolves.toMatchObject({ outcome: 'refreshed' })
    expect(session.accessToken.value).toBe('access-new')
    expect(session.refreshToken.value).toBe('refresh-new')
  })
})
