export {
  ERROR_MESSAGES,
  ErrorCode,
  getErrorMessage,
  getRetryAfter,
  matchError,
} from './error-codes'
export {
  classifyFailure,
  FAILURE_MESSAGES,
  getFailureMessage,
  isOffline,
  isRetryableFailure,
} from './failure'
export type { FailureKind } from './failure'
export { HttpClient } from './http-client'
export type { HttpClientOptions, RequestOptions } from './http-client'
export { HttpError } from './http-error'
export { getHttpClient, setHttpClient } from './instance'
export { parseDto } from './parse-dto'
export { REFRESH_RETRY_MS, startProactiveRefresh, stopProactiveRefresh } from './proactive-refresh'
export { getQueryClient, peekQueryClient, setQueryClient } from './query-client-instance'
export {
  REFRESH_TIMEOUT_MS,
  refreshSession,
  SessionRefreshError,
  setRefreshRequest,
} from './refresh'
export type { RefreshOutcome, RefreshRequest, RefreshResult } from './refresh'
export { onSessionExpired, session, SESSION_REFRESH_LEAD_MS } from './session'
export { TOKEN_STORAGE_KEYS, tokenStorage } from './token-storage'
