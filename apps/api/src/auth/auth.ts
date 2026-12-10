import {
  BadRequestException,
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  Module,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import * as bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import { z } from 'zod';
import type { User } from '@ipo/database';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser, CurrentUser, Public } from '../common/auth-user';
import { parse } from '../common/validation';
import type { JwtPayload } from '../common/auth.guard';

interface Meta {
  ip?: string;
  userAgent?: string;
}
/** IP and user agent for public routes (no logged-in user yet). */
const Ctx = createParamDecorator((_: unknown, ctx: ExecutionContext): Meta => {
  const req = ctx.switchToHttp().getRequest();
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
});

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export const PASSWORD_RULE = z
  .string()
  .min(10, 'Use at least 10 characters')
  .regex(/[A-Z]/, 'Include an uppercase letter')
  .regex(/[a-z]/, 'Include a lowercase letter')
  .regex(/[0-9]/, 'Include a number');

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwt: JwtService,
    private audit: AuditService,
  ) {}

  publicUser(u: User) {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      mfaEnabled: u.mfaEnabled,
      canViewFinance: u.role === 'SUPER_ADMIN' || u.canViewFinance,
      canEnterFinance: u.role === 'SUPER_ADMIN' || u.canEnterFinance,
    };
  }

  private sign(u: User, typ: JwtPayload['typ']) {
    const payload: JwtPayload = { sub: u.id, ver: u.tokenVersion, typ };
    return this.jwt.signAsync(payload, typ === 'mfa' ? { expiresIn: '5m' } : {});
  }

  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    const fail = async (reason: string) => {
      await this.audit.log(user ? { id: user.id, ...meta } : null, 'auth.login_failed', 'User', user?.id ?? null, {
        after: { email, reason },
      });
      throw new UnauthorizedException('Incorrect email or password');
    };
    if (!user || user.status !== 'ACTIVE') return fail('unknown_or_inactive');
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException(`Too many attempts. Try again after ${user.lockedUntil.toLocaleTimeString('en-IN')}`);
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      const failed = user.failedLogins + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLogins: failed >= MAX_FAILED ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
        },
      });
      if (failed >= MAX_FAILED) {
        await this.audit.log({ id: user.id, ...meta }, 'auth.account_locked', 'User', user.id);
      }
      return fail('bad_password');
    }

    if (user.mfaEnabled) {
      return { mfaRequired: true, mfaToken: await this.sign(user, 'mfa') };
    }
    return this.completeLogin(user, meta);
  }

  async verifyMfa(mfaToken: string, code: string, meta: { ip?: string; userAgent?: string }) {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(mfaToken);
    } catch {
      throw new UnauthorizedException('MFA step expired, sign in again');
    }
    if (payload.typ !== 'mfa') throw new UnauthorizedException('Invalid MFA token');
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.mfaSecret || user.status !== 'ACTIVE' || user.tokenVersion !== payload.ver) {
      throw new UnauthorizedException('Invalid MFA token');
    }
    if (!authenticator.verify({ token: code, secret: user.mfaSecret })) {
      await this.audit.log({ id: user.id, ...meta }, 'auth.mfa_failed', 'User', user.id);
      throw new UnauthorizedException('Incorrect verification code');
    }
    return this.completeLogin(user, meta);
  }

  private async completeLogin(user: User, meta: { ip?: string; userAgent?: string }) {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
    });
    await this.audit.log({ id: user.id, ...meta }, 'auth.login', 'User', user.id);
    return { accessToken: await this.sign(updated, 'access'), user: this.publicUser(updated) };
  }
}

@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body() body: unknown, @Ctx() meta: Meta) {
    const b = parse(z.object({ email: z.string().email(), password: z.string().min(1) }), body);
    return this.auth.login(b.email, b.password, meta);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('mfa/verify')
  @HttpCode(200)
  async verifyMfa(@Body() body: unknown, @Ctx() meta: Meta) {
    const b = parse(z.object({ mfaToken: z.string(), code: z.string().regex(/^\d{6}$/) }), body);
    return this.auth.verifyMfa(b.mfaToken, b.code, meta);
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    return this.auth.publicUser(u);
  }

  /** Invalidate every session of the current employee on every device. */
  @Post('logout-all')
  @HttpCode(200)
  async logoutAll(@CurrentUser() user: AuthUser) {
    await this.prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
    await this.audit.log(user, 'auth.logout_all', 'User', user.id);
    return { ok: true };
  }

  @Post('change-password')
  @HttpCode(200)
  async changePassword(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ currentPassword: z.string(), newPassword: PASSWORD_RULE }), body);
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await bcrypt.compare(b.currentPassword, u.passwordHash))) {
      throw new BadRequestException('Current password is incorrect');
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(b.newPassword, 12), tokenVersion: { increment: 1 } },
    });
    await this.audit.log(user, 'auth.password_changed', 'User', user.id);
    return { ok: true, reloginRequired: true };
  }

  /** Step 1 of MFA enrolment: returns a secret + otpauth URL for an authenticator app. */
  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@CurrentUser() user: AuthUser) {
    const secret = authenticator.generateSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaSecret: secret, mfaEnabled: false } });
    return { secret, otpauthUrl: authenticator.keyuri(user.email, 'IPO Management', secret) };
  }

  /** Step 2: confirm with a code from the app; MFA is then required on every login. */
  @Post('mfa/enable')
  @HttpCode(200)
  async mfaEnable(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const b = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), body);
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!u.mfaSecret || !authenticator.verify({ token: b.code, secret: u.mfaSecret })) {
      throw new BadRequestException('Incorrect verification code');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
    await this.audit.log(user, 'auth.mfa_enabled', 'User', user.id);
    return { ok: true };
  }
}

@Module({ providers: [AuthService], controllers: [AuthController], exports: [AuthService] })
export class AuthModule {}
