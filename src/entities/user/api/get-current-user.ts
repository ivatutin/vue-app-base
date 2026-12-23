import type { User } from '../schema/user.schema'
import { getHttpClient, parseDto } from '@/shared/api'
import { userDtoSchema } from './user.dto'
import { toUser } from './user.mapper'

export async function getCurrentUser (): Promise<User> {
  const raw = await getHttpClient().get<unknown>('/users/me')
  return toUser(parseDto(userDtoSchema, raw))
}
