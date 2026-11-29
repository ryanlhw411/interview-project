import { describe, expect, it } from 'vitest';
import type { RawRow } from '../src/csv/parse';
import { MAX_INT, validateRows } from '../src/csv/validate';

let nextLine = 2;
const row = (values: Partial<Record<'postId' | 'id' | 'name' | 'email' | 'body', string>>, columnCount = 5): RawRow => ({
  line: nextLine++,
  columnCount,
  values: { postId: '1', id: '1', name: 'n', email: 'a@b.com', body: 'x', ...values },
});

describe('validateRows', () => {
  it('converts a valid row to numbers and keeps its line', () => {
    const r = row({ postId: '3', id: '12' });
    const result = validateRows([r]);
    expect(result.errors).toEqual([]);
    expect(result.invalidRows).toBe(0);
    expect(result.valid).toEqual([{ line: r.line, postId: 3, id: 12, name: 'n', email: 'a@b.com', body: 'x' }]);
  });

  it('accepts ids with leading zeros and the largest allowed integer', () => {
    const result = validateRows([row({ id: '007' }), row({ id: String(MAX_INT) })]);
    expect(result.valid.map((v) => v.id)).toEqual([7, MAX_INT]);
  });

  describe('rejects a row when', () => {
    const cases: [string, Parameters<typeof row>[0], string, RegExp][] = [
      ['id is empty', { id: '' }, 'id', /id is required/],
      ['id is not a number', { id: 'abc' }, 'id', /positive whole number/],
      ['id is negative', { id: '-5' }, 'id', /positive whole number/],
      ['id is a decimal', { id: '1.5' }, 'id', /positive whole number/],
      ['id is zero', { id: '0' }, 'id', /between 1 and/],
      ['id is too large for the database', { id: String(MAX_INT + 1) }, 'id', /between 1 and/],
      ['postId is not a number', { postId: 'x1' }, 'postId', /positive whole number/],
      ['name is empty', { name: '' }, 'name', /name is required/],
      ['name is too long', { name: 'a'.repeat(501) }, 'name', /at most 500/],
      ['email is empty', { email: '' }, 'email', /email is required/],
      ['email has no @', { email: 'not-an-email' }, 'email', /not a valid email/],
      ['email has no domain', { email: 'a@' }, 'email', /not a valid email/],
      ['email has spaces', { email: 'a b@c.com' }, 'email', /not a valid email/],
      ['body is empty', { body: '' }, 'body', /body is required/],
      ['body is too long', { body: 'a'.repeat(10_001) }, 'body', /at most 10000/],
    ];
    it.each(cases)('%s', (_name, values, field, message) => {
      const r = row(values);
      const result = validateRows([r]);
      expect(result.valid).toEqual([]);
      expect(result.invalidRows).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({ line: r.line, field });
      expect(result.errors[0].message).toMatch(message);
    });
  });

  it('rejects rows with the wrong number of columns', () => {
    const short = row({}, 3);
    const long = row({}, 7);
    const result = validateRows([short, long]);
    expect(result.invalidRows).toBe(2);
    expect(result.errors).toEqual([
      { line: short.line, message: 'expected 5 columns but found 3' },
      { line: long.line, message: 'expected 5 columns but found 7' },
    ]);
  });

  it('reports every bad field in a row but counts the row once', () => {
    const result = validateRows([row({ id: 'x', email: 'bad', body: '' })]);
    expect(result.invalidRows).toBe(1);
    expect(result.errors.map((e) => e.field)).toEqual(['id', 'email', 'body']);
  });

  it('keeps the first of two rows with the same id and reports the second', () => {
    const first = row({ id: '5', name: 'first' });
    const second = row({ id: '5', name: 'second' });
    const result = validateRows([first, second]);
    expect(result.valid.map((v) => v.name)).toEqual(['first']);
    expect(result.invalidRows).toBe(1);
    expect(result.errors[0]).toEqual({
      line: second.line,
      field: 'id',
      message: `duplicate id 5 (already used on line ${first.line})`,
    });
  });

  it('does not count an invalid row as the "first" occurrence of an id', () => {
    const invalid = row({ id: '9', email: 'bad' });
    const valid = row({ id: '9' });
    const result = validateRows([invalid, valid]);
    expect(result.valid).toHaveLength(1);
    expect(result.errors.map((e) => e.field)).toEqual(['email']);
  });

  it('keeps valid rows when others in the file are invalid', () => {
    const result = validateRows([row({ id: '1' }), row({ id: 'bad' }), row({ id: '3' })]);
    expect(result.valid.map((v) => v.id)).toEqual([1, 3]);
    expect(result.invalidRows).toBe(1);
  });

  it('returns nothing for no rows', () => {
    expect(validateRows([])).toEqual({ valid: [], errors: [], invalidRows: 0 });
  });
});
