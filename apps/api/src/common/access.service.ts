import { ForbiddenException, Global, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Prisma } from '@ipo/database';
import { PrismaService } from './prisma.service';
import { AuthUser, isAdmin } from './auth-user';

/**
 * Account-level permissions. Every query for investor-linked data goes through these
 * filters so an Account Manager can never read records outside their assignment.
 */
@Injectable()
export class AccessService {
  constructor(private prisma: PrismaService) {}

  investorWhere(user: AuthUser): Prisma.InvestorWhereInput {
    return isAdmin(user) ? {} : { assignedManagerId: user.id };
  }

  bankWhere(user: AuthUser): Prisma.BankAccountWhereInput {
    return isAdmin(user) ? {} : { investor: { assignedManagerId: user.id } };
  }

  applicationWhere(user: AuthUser): Prisma.IpoApplicationWhereInput {
    return isAdmin(user) ? {} : { investor: { assignedManagerId: user.id } };
  }

  ticketWhere(user: AuthUser): Prisma.TicketWhereInput {
    return isAdmin(user)
      ? {}
      : { OR: [{ investor: { assignedManagerId: user.id } }, { createdById: user.id }, { assignedToId: user.id }] };
  }

  async assertInvestor(user: AuthUser, investorId: string) {
    const inv = await this.prisma.investor.findFirst({ where: { id: investorId, ...this.investorWhere(user) } });
    if (!inv) throw new NotFoundException('Account not found');
    return inv;
  }

  async assertBank(user: AuthUser, bankAccountId: string) {
    const bank = await this.prisma.bankAccount.findFirst({ where: { id: bankAccountId, ...this.bankWhere(user) } });
    if (!bank) throw new NotFoundException('Bank account not found');
    return bank;
  }

  requireFinanceView(user: AuthUser) {
    if (!user.canViewFinance) throw new ForbiddenException('You are not authorised to view financial records');
  }

  requireFinanceEntry(user: AuthUser) {
    if (!user.canEnterFinance) throw new ForbiddenException('You are not authorised to enter financial transactions');
  }
}

@Global()
@Module({ providers: [AccessService], exports: [AccessService] })
export class AccessModule {}
