import { describe, expect, it } from 'vitest'
import {
  ERROR_MESSAGES,
  ErrorCode,
  getErrorMessage,
  getRetryAfter,
  matchError,
} from './error-codes'
import { classifyFailure, isRetryableFailure } from './failure'
import { HttpError } from './http-error'

describe('matchError', () => {
  it('возвращает true для HttpError с подходящим errorName', () => {
    const err = new HttpError(409, 'Conflict', ErrorCode.CONTACT_ALREADY_EXISTS, 'msg')
    expect(matchError(err, ErrorCode.CONTACT_ALREADY_EXISTS)).toBe(true)
  })

  it('возвращает false для HttpError с другим errorName', () => {
    const err = new HttpError(409, 'Conflict', ErrorCode.CONTACT_ALREADY_EXISTS, 'msg')
    expect(matchError(err, ErrorCode.OTP_INVALID)).toBe(false)
  })

  it('возвращает false для обычного Error', () => {
    expect(matchError(new Error('boom'), ErrorCode.OTP_INVALID)).toBe(false)
  })

  it('возвращает false для null / undefined / строки', () => {
    expect(matchError(null, ErrorCode.OTP_INVALID)).toBe(false)
    expect(matchError(undefined, ErrorCode.OTP_INVALID)).toBe(false)
    expect(matchError('error', ErrorCode.OTP_INVALID)).toBe(false)
  })
})

describe('getErrorMessage', () => {
  it('возвращает сообщение из реестра для известного errorName', () => {
    const err = new HttpError(422, 'Unprocessable', ErrorCode.OTP_EXPIRED, 'raw')
    expect(getErrorMessage(err)).toBe(ERROR_MESSAGES[ErrorCode.OTP_EXPIRED])
  })

  it('5xx без доменного кода → «Сервис временно недоступен» (контрактный 503)', () => {
    // NestJS отдаёт 503 как `Service Unavailable`; с v1.6 это код реестра,
    // но текст остаётся тем же — «повторите позже», а не «Что-то пошло не так».
    const err = new HttpError(503, 'Service Unavailable', 'Service Unavailable', 'Internal server error')
    expect(getErrorMessage(err)).toBe(ERROR_MESSAGES[ErrorCode.SERVICE_UNAVAILABLE])
  })

  it('ServiceUnavailable матчится по коду (контракт v1.6)', () => {
    const err = new HttpError(503, 'Service Unavailable', ErrorCode.SERVICE_UNAVAILABLE, 'x')
    expect(matchError(err, ErrorCode.SERVICE_UNAVAILABLE)).toBe(true)
  })

  it('503 с Retry-After подсказывает, через сколько повторить', () => {
    const err = new HttpError(
      503,
      'Service Unavailable',
      ErrorCode.SERVICE_UNAVAILABLE,
      'Internal server error',
      undefined,
      undefined,
      30,
    )
    expect(getErrorMessage(err)).toBe('Сервис временно недоступен — повторите через 30 с')
  })

  it('чужой 5xx без кода по-прежнему получает generic-текст', () => {
    const err = new HttpError(502, 'Bad Gateway', 'BadGateway', 'upstream failed')
    expect(getErrorMessage(err)).toBe('Сервис временно недоступен')
  })

  it('возвращает дефолт для незнакомого кода вне 5xx', () => {
    const err = new HttpError(418, 'Teapot', 'SomeUnknownThing', 'raw')
    expect(getErrorMessage(err)).toBe('Что-то пошло не так')
  })

  it('400 от серверной валидации — человеческий текст', () => {
    // Форма отправила номер в поле e-mail → backend вернул ZodValidationException (400).
    const err = new HttpError(400, 'Bad Request', 'ZodValidationException', 'Validation failed')
    expect(getErrorMessage(err)).toBe('Проверьте корректность введённых данных')
  })

  it('ProfileNameInvalid (422) — текст реестра и не retryable (контракт v1.7)', () => {
    // Отказ политики имени в Keycloak: исправить значение, повтор бессмысленен.
    const err = new HttpError(422, 'Unprocessable', ErrorCode.PROFILE_NAME_INVALID, 'name invalid')
    expect(getErrorMessage(err)).toBe(ERROR_MESSAGES[ErrorCode.PROFILE_NAME_INVALID])
    expect(isRetryableFailure(classifyFailure(err))).toBe(false)
  })

  it('возвращает дефолт для обычной Error', () => {
    expect(getErrorMessage(new Error('boom'))).toBe('Что-то пошло не так')
  })

  it('возвращает дефолт для не-Error значений', () => {
    expect(getErrorMessage(null)).toBe('Что-то пошло не так')
    expect(getErrorMessage('strings are not errors')).toBe('Что-то пошло не так')
  })
})

describe('getRetryAfter', () => {
  it('читает retryAfter из details OTP_RATE_LIMITED', () => {
    const err = new HttpError(422, 'Unprocessable', ErrorCode.OTP_RATE_LIMITED, 'msg', {
      retryAfter: 60,
    })
    expect(getRetryAfter(err)).toBe(60)
  })

  it('читает retryAfter из details CALL_VERIFICATION_PENDING (контракт v1.10)', () => {
    // Звонок ещё не зафиксирован провайдером: seconds до конца окна звонка.
    const err = new HttpError(422, 'Unprocessable', ErrorCode.CALL_VERIFICATION_PENDING, 'msg', {
      retryAfter: 45,
    })
    expect(getRetryAfter(err)).toBe(45)
  })

  it('возвращает null если errorName другой', () => {
    const err = new HttpError(422, 'Unprocessable', ErrorCode.OTP_INVALID, 'msg', {
      retryAfter: 60,
    })
    expect(getRetryAfter(err)).toBeNull()
  })

  it('возвращает null если details отсутствуют или невалидны', () => {
    expect(getRetryAfter(new HttpError(422, 'X', ErrorCode.OTP_RATE_LIMITED, 'm'))).toBeNull()
    expect(getRetryAfter(new HttpError(422, 'X', ErrorCode.OTP_RATE_LIMITED, 'm', { foo: 1 }))).toBeNull()
    expect(getRetryAfter(new HttpError(422, 'X', ErrorCode.OTP_RATE_LIMITED, 'm', { retryAfter: 'soon' }))).toBeNull()
    expect(getRetryAfter(new HttpError(422, 'X', ErrorCode.CALL_VERIFICATION_PENDING, 'm'))).toBeNull()
  })

  it('возвращает null для не-HttpError', () => {
    expect(getRetryAfter(new Error('boom'))).toBeNull()
    expect(getRetryAfter(null)).toBeNull()
  })
})

describe('ERROR_MESSAGES', () => {
  it('покрывает все ErrorCode значения', () => {
    const codes = Object.values(ErrorCode)
    for (const code of codes) {
      expect(ERROR_MESSAGES[code]).toBeTypeOf('string')
      expect(ERROR_MESSAGES[code].length).toBeGreaterThan(0)
    }
  })

  it('в реестре нет кодов v1.11 (streamer-request) и видео-кодов', () => {
    const codes = Object.values(ErrorCode)
    expect(codes.some(code => code.startsWith('Streamer'))).toBe(false)
    expect(codes.some(code => code.startsWith('Recording'))).toBe(false)
  })

  it('новые коды v1.8–v1.12 матчатся и имеют текст (contract core set)', () => {
    const additions: Array<[ErrorCode, number]> = [
      [ErrorCode.UNAUTHORIZED, 401],
      [ErrorCode.PHONE_AUTH_DISABLED, 403],
      [ErrorCode.VERIFICATION_CHANNEL_DISABLED, 403],
      [ErrorCode.SETTING_INVALID, 422],
      [ErrorCode.SETTING_CONFLICT, 409],
      [ErrorCode.CALL_VERIFICATION_PENDING, 422],
      [ErrorCode.OLD_CONTACT_NOT_VERIFIED, 422],
      [ErrorCode.PHONE_NOT_REGISTERED, 404],
    ]
    for (const [code, status] of additions) {
      const err = new HttpError(status, 'X', code, 'raw')
      expect(matchError(err, code), code).toBe(true)
      expect(ERROR_MESSAGES[code].length).toBeGreaterThan(0)
    }
  })
})
