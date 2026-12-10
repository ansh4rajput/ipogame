import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@ipo/database';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * Run a financial write in a SERIALIZABLE transaction, retrying on serialization
   * conflicts so simultaneous employee entries never cause lost updates.
   */
  async serializable<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, retries = 4): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'P2034' && attempt < retries) {
          await new Promise((r) => setTimeout(r, 20 * (attempt + 1) + Math.random() * 30));
          continue;
        }
        throw e;
      }
    }
  }

  /** Next human-readable code, e.g. nextCode(tx, 'TXN', 6) -> TXN-000042 */
  async nextCode(tx: Prisma.TransactionClient, prefix: string, pad = 6): Promise<string> {
    const c = await tx.counter.upsert({
      where: { name: prefix },
      create: { name: prefix, value: 1 },
      update: { value: { increment: 1 } },
    });
    return `${prefix}-${String(c.value).padStart(pad, '0')}`;
  }
}

@Global()
@Module({ providers: [PrismaService], exports: [PrismaService] })
export class PrismaModule {}
