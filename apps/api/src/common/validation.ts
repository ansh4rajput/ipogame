import { BadRequestException } from '@nestjs/common';
import { z, ZodTypeAny } from 'zod';
import { rupeesToPaise } from '@ipo/shared';

/** Validate a request body/query with Zod and return typed data or a 400 with field errors. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new BadRequestException({
      message: 'Validation failed',
      errors: r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
    });
  }
  return r.data;
}

/** Rupee input (number or "1,00,000.50") converted to positive integer paise. */
export const zRupees = z
  .union([z.number(), z.string()])
  .transform((v, ctx) => {
    try {
      return rupeesToPaise(v);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a valid amount with at most 2 decimals' });
      return z.NEVER;
    }
  })
  .refine((p) => p > 0, 'Amount must be greater than zero');

export const zPage = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().optional(),
});

export const zDate = z.coerce.date();

export function paginate(page: number, pageSize: number) {
  return { skip: (page - 1) * pageSize, take: pageSize };
}
