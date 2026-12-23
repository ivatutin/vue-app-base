import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseDto } from './parse-dto'

const schema = z.object({ id: z.string(), count: z.number().int() })

describe('parseDto', () => {
  it('возвращает данные схемы при успехе', () => {
    expect(parseDto(schema, { id: 'user-1', count: 2 })).toEqual({ id: 'user-1', count: 2 })
  })

  it('бросает исходную ошибку ZodError без обёртки', () => {
    expect(() => parseDto(schema, { id: 1, count: 'bad' })).toThrow(z.ZodError)
    try {
      parseDto(schema, { id: 1 })
    } catch (error) {
      expect(error).toBeInstanceOf(z.ZodError)
      expect((error as z.ZodError).issues.length).toBeGreaterThan(0)
    }
  })
})
