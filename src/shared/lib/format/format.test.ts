import { describe, expect, it } from 'vitest'
import { formatDuration, formatRetryAfter } from './index'

describe('formatDuration', () => {
  it('ноль → «0 сек»', () => {
    expect(formatDuration(0)).toBe('0 сек')
  })

  it('секунды', () => {
    expect(formatDuration(5)).toBe('5 сек')
    expect(formatDuration(59)).toBe('59 сек')
  })

  it('минуты и секунды', () => {
    expect(formatDuration(60)).toBe('1 мин')
    expect(formatDuration(95)).toBe('1 мин 35 сек')
    expect(formatDuration(600)).toBe('10 мин')
  })

  it('часы, минуты и секунды', () => {
    expect(formatDuration(3600)).toBe('1 час')
    expect(formatDuration(3725)).toBe('1 час 2 мин 5 сек')
  })

  it('склонения: час/часа/часов', () => {
    expect(formatDuration(3600)).toBe('1 час')
    expect(formatDuration(7200)).toBe('2 часа')
    expect(formatDuration(18_000)).toBe('5 часов')
  })

  it('пусто/отрицательно/не число → «—»', () => {
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(undefined)).toBe('—')
    expect(formatDuration(-1)).toBe('—')
    expect(formatDuration(Number.NaN)).toBe('—')
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('—')
  })

  it('дробные секунды округляются вниз', () => {
    expect(formatDuration(95.9)).toBe('1 мин 35 сек')
  })
})

describe('formatRetryAfter', () => {
  it('секунды → «через N сек»', () => {
    expect(formatRetryAfter(30)).toBe('через 30 сек')
  })

  it('минуты → «через N мин»', () => {
    expect(formatRetryAfter(1740)).toBe('через 29 мин')
  })

  it('пусто → «через 0 сек»; отрицательно/не число → «позже» (как в продукте)', () => {
    expect(formatRetryAfter(0)).toBe('через 0 сек')
    expect(formatRetryAfter(null)).toBe('через 0 сек')
    expect(formatRetryAfter(undefined)).toBe('через 0 сек')
    expect(formatRetryAfter(-1)).toBe('позже')
    expect(formatRetryAfter(Number.NaN)).toBe('позже')
  })
})
