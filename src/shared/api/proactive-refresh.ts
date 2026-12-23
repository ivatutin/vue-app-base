import { watch, type WatchStopHandle } from 'vue'
import { refreshSession } from './refresh'
import { session, SESSION_REFRESH_LEAD_MS } from './session'

/**
 * Проактивное обновление: за минуту до истечения access-токена и при возврате
 * на вкладку. Работает без сети так же, как 401-путь: при `unavailable`
 * токены остаются, попытка повторяется позже.
 *
 * Перенесено из продуктового репозитория (shared/api/proactive-refresh).
 */
export const REFRESH_RETRY_MS = 30_000

let started = false
let timer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let running = false
let stopWatch: WatchStopHandle | null = null

function clearTimer (): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
}

function clearRetry (): void {
  if (retryTimer !== null) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
}

function schedule (): void {
  clearTimer()
  // Новая пара (login/refresh/другая вкладка) отменяет старый retry.
  clearRetry()
  const expiresAt = session.expiresAt.value
  if (!expiresAt || !session.refreshToken.value) {
    return
  }
  const delay = Math.max(0, expiresAt - Date.now() - SESSION_REFRESH_LEAD_MS)
  timer = setTimeout(() => {
    timer = null
    void runRefresh()
  }, delay)
}

async function runRefresh (): Promise<void> {
  if (running) {
    return
  }
  running = true
  try {
    const result = await refreshSession()
    if (result.outcome === 'unavailable') {
      clearRetry()
      retryTimer = setTimeout(() => {
        retryTimer = null
        // Logout мог случиться, пока таймер ждал: без refresh-токена повтор бессмыслен.
        if (!session.refreshToken.value) {
          return
        }
        void runRefresh()
      }, REFRESH_RETRY_MS)
    } else {
      clearRetry()
    }
  } finally {
    running = false
  }
}

/** На возврате вкладки из фона таймеры браузера могли не сработать. */
function onVisibilityChange (): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') {
    return
  }
  if (session.needsRefresh() && session.refreshToken.value) {
    void runRefresh()
  } else {
    schedule()
  }
}

export function startProactiveRefresh (): void {
  if (started || typeof window === 'undefined') {
    return
  }
  started = true
  stopWatch = watch(session.expiresAt, schedule, { immediate: true })
  document.addEventListener('visibilitychange', onVisibilityChange)
}

/** Только для тестов: снять таймеры и слушатель. */
export function stopProactiveRefresh (): void {
  if (!started) {
    return
  }
  started = false
  clearTimer()
  clearRetry()
  stopWatch?.()
  stopWatch = null
  if (typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }
}
