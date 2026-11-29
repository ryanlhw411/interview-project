import { z } from 'zod';
import type { RecordData } from '../records/types';
import { EXPECTED_COLUMNS, type Column, type RawRow } from './parse';

/** Largest value a Postgres INTEGER column can hold. */
export const MAX_INT = 2_147_483_647;

export interface RowError {
  line: number;
  field?: Column;
  message: string;
}

export interface ValidRow extends RecordData {
  line: number;
}

export interface ValidationResult {
  valid: ValidRow[];
  /** Every problem found (a row can have several). */
  errors: RowError[];
  /** Number of rows rejected (each counted once, however many problems it had). */
  invalidRows: number;
}

const required = (field: string) => (value: string, ctx: z.RefinementCtx) => {
  if (value === '') ctx.addIssue({ code: 'custom', message: `${field} is required` });
};

const positiveInt = (field: string) =>
  z.string().transform((value, ctx) => {
    if (value === '') {
      ctx.addIssue({ code: 'custom', message: `${field} is required` });
      return z.NEVER;
    }
    if (!/^\d+$/.test(value)) {
      ctx.addIssue({ code: 'custom', message: `${field} must be a positive whole number (got "${value}")` });
      return z.NEVER;
    }
    const number = Number(value);
    if (number < 1 || number > MAX_INT) {
      ctx.addIssue({ code: 'custom', message: `${field} must be between 1 and ${MAX_INT}` });
      return z.NEVER;
    }
    return number;
  });

const text = (field: string, maxLength: number) =>
  z
    .string()
    .superRefine(required(field))
    .refine((value) => value.length <= maxLength, `${field} must be at most ${maxLength} characters`);

const rowSchema = z.object({
  postId: positiveInt('postId'),
  id: positiveInt('id'),
  name: text('name', 500),
  email: text('email', 320).refine(
    (value) => value === '' || z.string().email().safeParse(value).success,
    'email is not a valid email address',
  ),
  body: text('body', 10_000),
});

/**
 * Validates every row and splits them into valid rows and errors.
 * Invalid rows are skipped rather than failing the whole upload, so one typo
 * doesn't block hundreds of good rows; the user sees exactly which lines were skipped.
 */
export function validateRows(rows: RawRow[]): ValidationResult {
  const valid: ValidRow[] = [];
  const errors: RowError[] = [];
  let invalidRows = 0;
  const firstLineById = new Map<number, number>();

  for (const row of rows) {
    if (row.columnCount !== EXPECTED_COLUMNS.length) {
      errors.push({
        line: row.line,
        message: `expected ${EXPECTED_COLUMNS.length} columns but found ${row.columnCount}`,
      });
      invalidRows++;
      continue;
    }

    const result = rowSchema.safeParse(row.values);
    if (!result.success) {
      // Report at most one problem per field to keep messages readable.
      const seen = new Set<string>();
      for (const issue of result.error.issues) {
        const field = issue.path[0] as Column;
        if (seen.has(field)) continue;
        seen.add(field);
        errors.push({ line: row.line, field, message: issue.message });
      }
      invalidRows++;
      continue;
    }

    // The same id twice in one file is ambiguous (which one is right?), so the
    // first occurrence wins and later ones are reported.
    const firstLine = firstLineById.get(result.data.id);
    if (firstLine !== undefined) {
      errors.push({
        line: row.line,
        field: 'id',
        message: `duplicate id ${result.data.id} (already used on line ${firstLine})`,
      });
      invalidRows++;
      continue;
    }
    firstLineById.set(result.data.id, row.line);

    valid.push({ ...result.data, line: row.line });
  }

  return { valid, errors, invalidRows };
}
