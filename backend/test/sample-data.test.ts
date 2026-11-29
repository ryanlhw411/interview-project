import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { parseCsv } from '../src/csv/parse';
import { validateRows } from '../src/csv/validate';

// The sample file provided with the assessment (sample/data.csv).
const sample = readFileSync(join(__dirname, '..', '..', 'sample', 'data.csv'));

describe('assessment sample data.csv', () => {
  it('starts with a UTF-8 byte-order mark, which the parser must ignore', () => {
    expect([...sample.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  });

  it('parses all 500 rows with no validation errors', () => {
    const rows = parseCsv(sample);
    const result = validateRows(rows);
    expect(rows).toHaveLength(500);
    expect(result.errors).toEqual([]);
    expect(result.valid).toHaveLength(500);
  });

  it('has unique ids 1-500 and postIds 1-100', () => {
    const { valid } = validateRows(parseCsv(sample));
    expect(valid.map((r) => r.id)).toEqual(Array.from({ length: 500 }, (_, i) => i + 1));
    expect(new Set(valid.map((r) => r.postId)).size).toBe(100);
  });

  it('reads the first record correctly', () => {
    const [first] = validateRows(parseCsv(sample)).valid;
    expect(first).toMatchObject({
      line: 2,
      postId: 1,
      id: 1,
      name: 'id labore ex et quam laborum',
      email: 'Eliseo@gardner.biz',
    });
    // The body contains literal "\n" sequences (backslash + n), kept as-is.
    expect(first.body.startsWith('laudantium enim quasi est quidem magnam voluptate ipsam eos\\ntempora')).toBe(true);
  });
});
