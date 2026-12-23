import { useAuthStore } from '@/entities/auth'
import { resetSessionStores } from './reset'

/**
 * Полный logout-сценарий:
 * 1. auth.logout — sign-out на бэк (если есть refreshToken) +
 *    локальная очистка токенов через единый `shared/api` путь. Сама по себе
 *    устойчива к сетевым ошибкам через try/finally в auth.store.
 * 2. resetSessionStores — user + contact-change + кэш TanStack Query.
 *    Зовётся **гарантированно** через finally, даже если auth.logout пробросил.
 *
 * Navigation остаётся caller'у. LogoutPage показывает «Вы вышли» в
 * шаблоне; при refresh-fail router-guard при следующем переходе увидит
 * пустую сессию и редиректнет на /auth/login.
 */
export async function logoutFlow (): Promise<void> {
  try {
    await useAuthStore().logout()
  } finally {
    resetSessionStores()
  }
}
