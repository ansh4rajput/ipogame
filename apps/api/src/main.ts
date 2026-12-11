import { config } from 'dotenv';
import { resolve } from 'node:path';
// Load the monorepo root .env (and an app-level one if present).
config({ path: resolve(__dirname, '../../../.env') });
config();

import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';

// Money is stored as BigInt paise; serialise as plain numbers (safe up to ₹90 trillion).
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function (this: bigint) {
  return Number(this);
};

async function bootstrap() {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: true });
  app.use(helmet());
  // Behind a proxy (Render / the website's /api rewrite): use the real client IP for rate limits.
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', true);
  app.setGlobalPrefix('api');
  app.enableCors({
    origin: (process.env.CORS_ORIGINS || 'http://localhost:3000').split(',').map((s) => s.trim()),
    credentials: false,
    exposedHeaders: ['Content-Disposition'],
  });
  app.useBodyParser('json', { limit: '6mb' });
  app.enableShutdownHooks();
  const port = Number(process.env.API_PORT || 4000);
  await app.listen(port);
  Logger.log(`API listening on http://localhost:${port}/api`, 'Bootstrap');
}
bootstrap();
