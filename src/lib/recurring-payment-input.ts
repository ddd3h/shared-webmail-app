// 定期の振込申請の、API が受け取る形（Next.js の route.ts からは HTTP メソッド以外を export できないので別ファイル）。
import { z } from 'zod';
import { MAX_AMOUNT, isValidBreakdown } from '@/lib/payment';
import { isValidMonth } from '@/lib/work';

const month = z.string().refine(isValidMonth, 'invalid_month');

export const recurringPaymentPlanSchema = z.object({
  vendor_id: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  amount: z.number().int().min(1).max(MAX_AMOUNT),
  deduction_amount: z.number().int().min(0).max(MAX_AMOUNT).default(0),
  fee: z.number().int().min(0).max(1_000_000).default(0),
  fee_bearer: z.enum(['us', 'vendor']).default('us'),
  description: z.string().trim().max(2000).nullable().optional(),
  due_day: z.number().int().min(0).max(31),
  starts_month: month,
  ends_month: month.nullable().optional(),
  active: z.boolean().optional(),
}).refine(p => !p.ends_month || p.ends_month >= p.starts_month, { message: 'ends_before_starts' })
  .refine(isValidBreakdown, { message: 'invalid_breakdown' });
