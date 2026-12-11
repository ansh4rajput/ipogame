import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule, PrismaService } from './common/prisma.service';
import { AccessModule } from './common/access.service';
import { AuthGuard } from './common/auth.guard';
import { Public } from './common/auth-user';
import { AuditModule } from './audit/audit.service';
import { NotificationsModule } from './notifications/notifications';
import { AuthModule } from './auth/auth';
import { UsersModule } from './users/users';
import { AccountsModule } from './accounts/accounts';
import { DefaultUpisModule } from './accounts/default-upis';
import { FinanceModule } from './finance/finance.controller';
import { IposModule } from './ipos/ipos';
import { ApplicationsModule } from './applications/applications';
import { TicketsModule } from './tickets/tickets';
import { DashboardModule } from './dashboard/dashboard';
import { ReportsModule } from './reports/reports';

@Controller('health')
class HealthController {
  constructor(private prisma: PrismaService) {}
  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: process.env.JWT_SECRET,
        signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN || '8h') as `${number}h` },
      }),
    }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: Number(process.env.THROTTLE_LIMIT || 600) }]),
    PrismaModule,
    AccessModule,
    AuditModule,
    NotificationsModule,
    FinanceModule,
    AuthModule,
    UsersModule,
    AccountsModule,
    DefaultUpisModule,
    IposModule,
    ApplicationsModule,
    TicketsModule,
    DashboardModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
