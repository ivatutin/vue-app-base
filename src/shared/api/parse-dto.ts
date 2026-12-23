import type { z } from 'zod'

/**
 * Разбор DTO на границе API: успех — данные схемы, ошибка — исходный `ZodError`.
 * Единая семантика для API-модулей сущностей; валидация тел запросов остаётся у схем.
 *
 * Перенесено из `videano-front` (`app/shared/api/parse-dto.ts`).
 */
export function parseDto<T extends z.ZodType> (schema: T, raw: unknown): z.infer<T> {
  const result = schema.safeParse(raw)
  if (!result.success) {
    throw result.error
  }
  return result.data
}
