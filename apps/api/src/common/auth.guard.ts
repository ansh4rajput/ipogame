import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import type { Role } from '@ipo/database';
import { PrismaService } from './prisma.service';
import { AuthUser, IS_PUBLIC, ROLES } from './auth-user';

export interface JwtPayload {
  sub: string;
  ver: number;
  /** 'access' for full sessions, 'mfa' for the short-lived token between password and OTP. */
  typ: 'access' | 'mfa';
}

/**
 * Global guard. Verifies the JWT, then reloads the employee on every request so that
 * deactivation, role changes and "log out everywhere" take effect immediately.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    req.requestId = req.headers['x-request-id'] || randomUUID();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const header: string | undefined = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Not signed in');

    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(token);
    } catch {
      throw new UnauthorizedException('Session expired');
    }
    if (payload.typ !== 'access') throw new UnauthorizedException('MFA verification required');

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'ACTIVE' || user.tokenVersion !== payload.ver) {
      throw new UnauthorizedException('Session is no longer valid');
    }

    const authUser: AuthUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      canViewFinance: user.role === 'SUPER_ADMIN' || user.canViewFinance,
      canEnterFinance: user.role === 'SUPER_ADMIN' || user.canEnterFinance,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
      requestId: req.requestId,
    };
    req.user = authUser;

    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException('Not permitted for your role');
    return true;
  }
}
