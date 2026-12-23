import type { HttpClient } from '@/shared/api'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError, session, setHttpClient } from '@/shared/api'
import { changePasswordFlow } from './change-password-flow'

describe('changePasswordFlow', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
    session.clear()
  })

  it('сначала reauth, затем смена пароля с X-Reauth-Token', async () => {
    const post = vi.fn(async (path: string, _body?: unknown, _options?: unknown) => {
      if (path === '/auth/reauth') {
        return { reauthToken: 'rt-1', expiresAt: new Date().toISOString() }
      }
      return undefined
    })
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    await changePasswordFlow('old-password', 'new-password-123')

    expect(post).toHaveBeenCalledTimes(2)
    expect(post.mock.calls[0]![0]).toBe('/auth/reauth')
    expect(post.mock.calls[0]![1]).toEqual({ password: 'old-password' })
    expect(post.mock.calls[1]![0]).toBe('/users/me/password')
    expect(post.mock.calls[1]![1]).toEqual({ newPassword: 'new-password-123' })
    expect(post.mock.calls[1]![2]).toMatchObject({ headers: { 'X-Reauth-Token': 'rt-1' } })
  })

  it('после успеха локальная сессия очищена (бэкенд отзывает доступ)', async () => {
    session.setTokens('access-1', 'refresh-1', 300)
    const post = vi.fn(async (path: string) => {
      if (path === '/auth/reauth') {
        return { reauthToken: 'rt-1', expiresAt: new Date().toISOString() }
      }
      return undefined
    })
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    await changePasswordFlow('old-password', 'new-password-123')

    expect(session.isActive.value).toBe(false)
    expect(window.localStorage.getItem('app.refresh-token')).toBeNull()
  })

  it('неверный текущий пароль не доходит до смены', async () => {
    // Одноразовый reauth-токен не выдан — второй шаг не должен случиться.
    const invalid = new HttpError(401, 'Unauthorized', 'InvalidCredentials', 'Invalid credentials')
    const post = vi.fn(async (_path: string, _body?: unknown, _options?: unknown) => {
      throw invalid
    })
    setHttpClient({ post, get: vi.fn() } as unknown as HttpClient)

    await expect(changePasswordFlow('wrong', 'new-password-123')).rejects.toBe(invalid)

    expect(post).toHaveBeenCalledOnce()
    expect(post.mock.calls[0]![0]).toBe('/auth/reauth')
  })
})
