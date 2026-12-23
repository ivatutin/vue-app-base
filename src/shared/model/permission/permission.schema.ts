import { z } from 'zod'

export const permissionSchema = z.enum([
  'user.read',
  'user.update',
  'user.delete',
  'role.manage',
  'settings.manage',
])

export type PermissionCode = z.infer<typeof permissionSchema>
