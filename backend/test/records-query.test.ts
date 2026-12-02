import { describe, expect, it } from 'vitest';
import { escapeLike } from '../src/records/list';
import { DEFAULT_PAGE_SIZE, MAX_PAGE, MAX_PAGE_SIZE, parseListQuery } from '../src/records/listQuery';

describe('parseListQuery', () => {
  it('uses defaults when nothing is given', () => {
    expect(parseListQuery({})).toEqual({ ok: true, params: { page: 1, pageSize: DEFAULT_PAGE_SIZE, q: '' } });
  });

  it('treats empty values as defaults', () => {
    expect(parseListQuery({ page: '', pageSize: '', q: '' })).toEqual({
      ok: true,
      params: { page: 1, pageSize: DEFAULT_PAGE_SIZE, q: '' },
    });
  });

  it('reads page, pageSize and a trimmed search term', () => {
    expect(parseListQuery({ page: '3', pageSize: '50', q: '  labore  ' })).toEqual({
      ok: true,
      params: { page: 3, pageSize: 50, q: 'labore' },
    });
  });

  it('accepts the largest allowed values', () => {
    const result = parseListQuery({ page: String(MAX_PAGE), pageSize: String(MAX_PAGE_SIZE) });
    expect(result).toMatchObject({ ok: true, params: { page: MAX_PAGE, pageSize: MAX_PAGE_SIZE } });
  });

  it('treats a search of only spaces as no search', () => {
    expect(parseListQuery({ q: '    ' })).toMatchObject({ ok: true, params: { q: '' } });
  });

  describe('rejects', () => {
    const cases: [string, Record<string, unknown>, RegExp][] = [
      ['page 0', { page: '0' }, /page must be between 1/],
      ['a negative page', { page: '-1' }, /page must be a positive whole number/],
      ['a decimal page', { page: '1.5' }, /page must be a positive whole number/],
      ['a non-numeric page', { page: 'two' }, /page must be a positive whole number/],
      ['a page beyond the maximum', { page: String(MAX_PAGE + 1) }, /page must be between 1 and/],
      ['pageSize 0', { pageSize: '0' }, /pageSize must be between 1 and 100/],
      ['a pageSize over 100', { pageSize: '101' }, /pageSize must be between 1 and 100/],
      ['page given twice', { page: ['1', '2'] }, /page must be given once/],
      ['q given twice', { q: ['a', 'b'] }, /q must be given once/],
      ['a search over 200 characters', { q: 'a'.repeat(201) }, /at most 200 characters/],
    ];
    it.each(cases)('%s', (_name, query, message) => {
      const result = parseListQuery(query);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(message);
    });
  });
});

describe('escapeLike', () => {
  it('escapes LIKE wildcards and backslashes', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
  });

  it('leaves normal text alone', () => {
    expect(escapeLike('Eliseo@gardner.biz')).toBe('Eliseo@gardner.biz');
  });
});
