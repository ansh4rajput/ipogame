import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@ipo/database';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  canViewFinance: boolean;
  canEnterFinance: boolean;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export const IS_PUBLIC = 'isPublic';
/** Route does not need a logged-in employee. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const ROLES = 'roles';
/** Restrict a route to the given roles (checked server-side, independent of the UI). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

export const isAdmin = (u: AuthUser) => u.role === 'SUPER_ADMIN';
