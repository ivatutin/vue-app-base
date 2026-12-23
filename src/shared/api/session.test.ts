import { beforeEach, describe, expect, it, vi } from 'vitest'
import { onSessionExpired, session } from './session'
import { tokenStorage } from './token-storage'

describe('token storage / session (the only token path)', () => {
  beforeEach(() => {
    onSessionExpired(null)
    window.localStorage.clear()
    session.clear()
  })

  it('persists the pair and exposes it through the reactive session', () => {
    session.setTokens('access-1', 'refresh-1')

    expect(tokenStorage.getAccessToken()).toBe('access-1')
    expect(tokenStorage.getRefreshToken()).toBe('refresh-1')
    expect(session.accessToken.value).toBe('access-1')
    expect(session.isActive.value).toBe(true)
  })

  it('clears both storage and reactive state', () => {
    session.setTokens('access-1', 'refresh-1')
    session.clear()

    expect(tokenStorage.getAccessToken()).toBeNull()
    expect(tokenStorage.getRefreshToken()).toBeNull()
    expect(session.accessToken.value).toBeNull()
    expect(session.isActive.value).toBe(false)
  })

  it('uses template keys with the neutral app.* prefix', () => {
    session.setTokens('a', 'r')

    const keys = Object.keys(window.localStorage)
    expect(keys).toHaveLength(2)
    expect(keys).toContain('app.access-token')
    expect(keys).toContain('app.refresh-token')
  })

  it('persists expiresAt from expiresIn', () => {
    const before = Date.now()
    session.setTokens('a', 'r', 300)

    expect(session.expiresAt.value).toBeGreaterThanOrEqual(before + 300_000)
    expect(Number(window.localStorage.getItem('app.access-expires-at'))).toBe(session.expiresAt.value)
    const keys = Object.keys(window.localStorage)
    expect(keys).toHaveLength(3)
    expect(keys).toContain('app.access-expires-at')
    expect(keys).toContain('app.access-token')
    expect(keys).toContain('app.refresh-token')
  })

  it('needs refresh only within the lead window', () => {
    session.setTokens('a', 'r', 300)
    const expiresAt = session.expiresAt.value!

    expect(session.needsRefresh(expiresAt - 120_000)).toBe(false)
    expect(session.needsRefresh(expiresAt - 60_000)).toBe(true)
    expect(session.needsRefresh(expiresAt)).toBe(true)
    expect(session.isExpired(expiresAt - 1)).toBe(false)
    expect(session.isExpired(expiresAt)).toBe(true)
  })

  it('syncs tokens written by another tab through the storage event', () => {
    const handler = vi.fn()
    onSessionExpired(handler)
    session.load()

    window.localStorage.setItem('app.access-token', 'access-other')
    window.localStorage.setItem('app.refresh-token', 'refresh-other')
    window.localStorage.setItem('app.access-expires-at', '123456')
    window.dispatchEvent(new StorageEvent('storage', { key: 'app.access-token' }))

    expect(session.accessToken.value).toBe('access-other')
    expect(session.refreshToken.value).toBe('refresh-other')
    expect(session.expiresAt.value).toBe(123_456)

    window.localStorage.removeItem('app.access-token')
    window.localStorage.removeItem('app.refresh-token')
    window.localStorage.removeItem('app.access-expires-at')
    window.dispatchEvent(new StorageEvent('storage', { key: 'app.refresh-token' }))

    expect(session.isActive.value).toBe(false)
    expect(handler).toHaveBeenCalledOnce()
  })

  it('treats a session without a refresh token as unusable by the guard', () => {
    window.localStorage.setItem('app.access-token', 'access-only')
    session.syncFromStorage()

    expect(session.isActive.value).toBe(true)
    expect(session.isUsable.value).toBe(false)

    window.localStorage.setItem('app.refresh-token', 'refresh')
    session.syncFromStorage()
    expect(session.isUsable.value).toBe(true)
  })

  it('does not notify cleanup twice for repeated local clears', () => {
    const handler = vi.fn()
    onSessionExpired(handler)
    session.setTokens('a', 'r')

    session.clear()
    session.clear()

    expect(handler).toHaveBeenCalledOnce()
  })

  it('notifies the app-layer cleanup callback when the session is cleared', () => {
    const handler = vi.fn()
    onSessionExpired(handler)
    session.setTokens('a', 'r')

    session.clear()

    expect(handler).toHaveBeenCalledOnce()
  })

  it('never lets a throwing cleanup callback break token clearing', () => {
    onSessionExpired(() => {
      throw new Error('store reset failed')
    })
    session.setTokens('a', 'r')

    expect(() => session.clear()).not.toThrow()
    expect(session.isActive.value).toBe(false)
  })
})
