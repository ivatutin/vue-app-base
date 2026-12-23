import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { HttpError } from './http-error'
import { startProactiveRefresh, stopProactiveRefresh } from './proactive-refresh'
import { setRefreshRequest } from './refresh'
import { onSessionExpired, session } from './session'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')

function pair (access: string, refresh: string, expiresIn = 300) {
  return { accessToken: access, refreshToken: refresh, expiresIn }
}

describe('proactive refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    window.localStorage.clear()
    onSessionExpired(null)
    session.clear()
    setRefreshRequest(null)
    stopProactiveRefresh()
  })

  afterEach(() => {
    stopProactiveRefresh()
    setRefreshRequest(null)
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('refreshes 60 seconds before expiry', async () => {
    session.setTokens('access-1', 'refresh-1', 300)
    const handler = vi.fn(async () => pair('access-2', 'refresh-2'))
    setRefreshRequest(handler)
    startProactiveRefresh()

    await vi.advanceTimersByTimeAsync(239_999)
    expect(handler).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(session.accessToken.value).toBe('access-2')
  })

  it('does not fire without a refresh token', async () => {
    session.setTokens('access-1', 'refresh-1', 300)
    session.clear()
    const handler = vi.fn()
    setRefreshRequest(handler)
    startProactiveRefresh()

    await vi.advanceTimersByTimeAsync(600_000)
    expect(handler).not.toHaveBeenCalled()
  })

  it('checks the deadline when the tab becomes visible', async () => {
    session.setTokens('access-1', 'refresh-1', 30)
    const handler = vi.fn(async () => pair('access-2', 'refresh-2'))
    setRefreshRequest(handler)
    startProactiveRefresh()

    if (document.visibilityState !== 'visible') {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    }
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)

    expect(handler).toHaveBeenCalledTimes(1)
    expect(session.accessToken.value).toBe('access-2')
  })

  it('retries an unavailable refresh without clearing the session', async () => {
    session.setTokens('access-1', 'refresh-1', 1)
    const handler = vi.fn(async () => {
      throw HttpError.network(new TypeError('offline'))
    })
    setRefreshRequest(handler)
    startProactiveRefresh()

    await vi.advanceTimersByTimeAsync(0)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(session.refreshToken.value).toBe('refresh-1')

    await vi.advanceTimersByTimeAsync(30_000)
    expect(handler).toHaveBeenCalledTimes(2)
    expect(session.refreshToken.value).toBe('refresh-1')
  })

  it('drops a pending retry after logout + login', async () => {
    session.setTokens('access-1', 'refresh-1', 1)
    const handler = vi.fn(async () => {
      throw HttpError.network(new TypeError('offline'))
    })
    setRefreshRequest(handler)
    startProactiveRefresh()

    await vi.advanceTimersByTimeAsync(0)
    expect(handler).toHaveBeenCalledTimes(1)

    // Logout + новый вход: старый retry не должен стрелять по новой сессии.
    session.clear()
    session.setTokens('access-2', 'refresh-2', 300)
    await nextTick()
    await vi.advanceTimersByTimeAsync(30_000)

    expect(handler).toHaveBeenCalledTimes(1)
    expect(session.refreshToken.value).toBe('refresh-2')
  })

  it('stops timers after logout', async () => {
    session.setTokens('access-1', 'refresh-1', 300)
    const handler = vi.fn()
    setRefreshRequest(handler)
    startProactiveRefresh()

    session.clear()
    await nextTick()
    await vi.advanceTimersByTimeAsync(600_000)

    expect(handler).not.toHaveBeenCalled()
  })
})
