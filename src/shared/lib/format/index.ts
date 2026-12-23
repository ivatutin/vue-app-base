import { plural } from '../utils'

/**
 * Человекочитаемая длительность: `0` → «0 сек», `95` → «1 мин 35 сек»,
 * `3725` → «1 ч 2 мин». Пусто/отрицательно/не число → «—».
 *
 * Перенесено из `videano-front` (`app/shared/lib/format.ts`, generic-часть);
 * date/time/phone-форматтеры продукта не переносились.
 */
export function formatDuration (seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return '—'
  }

  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60

  const parts: string[] = []
  if (hours > 0) {
    parts.push(`${hours} ${plural(hours, ['час', 'часа', 'часов'])}`)
  }
  if (minutes > 0) {
    parts.push(`${minutes} ${plural(minutes, ['мин', 'мин', 'мин'])}`)
  }
  if (rest > 0 || parts.length === 0) {
    parts.push(`${rest} ${plural(rest, ['сек', 'сек', 'сек'])}`)
  }

  return parts.join(' ')
}

/**
 * «через 29 мин» для кодов с `details.retryAfter` (`OtpRateLimited`,
 * `CallVerificationPending` — ADR-0011, поправка 27.10.2026).
 *
 * Бэкенд отдаёт секунды, а пользователю нужно конкретное время ожидания:
 * без него текст «слишком частые запросы» не объясняет, что делать и когда
 * пробовать снова. Строка уже содержит «через» — в сообщениях писать
 * `` `…повторить можно ${formatRetryAfter(retryAfter)}` `` без второго «через».
 */
export function formatRetryAfter (seconds: number | null | undefined): string {
  const value = formatDuration(seconds ?? 0)
  return value === '—' ? 'позже' : `через ${value}`
}
