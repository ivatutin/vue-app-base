import type { App } from 'vue'
import { resetSessionStores } from '@/processes/auth-flow'
import {
  HttpClient,
  onSessionExpired,
  REFRESH_TIMEOUT_MS,
  refreshSession,
  session,
  setHttpClient,
  setRefreshRequest,
} from '@/shared/api'
import { env } from '@/shared/config'

export function setupHttpClient (_app: App): HttpClient {
  // Refresh-отказ в shared/api чистит токены; в тот же момент сбрасываем
  // session-scoped сторы (профиль, незавершённая смена контакта, кэш).
  // Регистрация — здесь, до первых запросов (composition root).
  onSessionExpired(() => resetSessionStores())

  const client = new HttpClient({
    baseUrl: env.VITE_API_URL,
    getAccessToken: () => {
      session.load()
      return session.accessToken.value
    },
    // Единый refresh-путь из shared/api: сетевые сбои не стирают сессию.
    // При `invalid_grant` refreshSession сам очищает токены и триггерит
    // onSessionExpired выше.
    onUnauthorized: async () => (await refreshSession()).outcome === 'refreshed',
  })

  // Транспорт `/auth/refresh` живёт рядом с клиентом, логика — в refresh.ts.
  setRefreshRequest(refreshToken => client.post<unknown>(
    '/auth/refresh',
    { refreshToken },
    { auth: false, timeoutMs: REFRESH_TIMEOUT_MS },
  ))

  setHttpClient(client)
  return client
}
