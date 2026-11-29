import { describe, expect, it } from 'vitest';
import { CsvFileError, parseCsv } from '../src/csv/parse';
import { HEADER } from './helpers';

const buf = (text: string) => Buffer.from(text);

describe('parseCsv', () => {
  it('parses quoted rows and maps them to column names', () => {
    const rows = parseCsv(buf(`${HEADER}\n"1","2","a name","a@b.com","hello"`));
    expect(rows).toEqual([
      { line: 2, columnCount: 5, values: { postId: '1', id: '2', name: 'a name', email: 'a@b.com', body: 'hello' } },
    ]);
  });

  it('reports the file line number of each row', () => {
    const rows = parseCsv(buf(`${HEADER}\n1,1,a,a@b.com,x\n1,2,b,b@b.com,y\n1,3,c,c@b.com,z`));
    expect(rows.map((r) => r.line)).toEqual([2, 3, 4]);
  });

  it('accepts columns in any order and any letter case', () => {
    const rows = parseCsv(buf('BODY,Email,name,ID,postid\nhello,a@b.com,n,7,3'));
    expect(rows[0].values).toEqual({ postId: '3', id: '7', name: 'n', email: 'a@b.com', body: 'hello' });
  });

  it('handles commas, escaped quotes and real line breaks inside quoted fields', () => {
    const rows = parseCsv(buf(`${HEADER}\n"1","1","Smith, John","a@b.com","she said ""hi""\nsecond line"`));
    expect(rows[0].values.name).toBe('Smith, John');
    expect(rows[0].values.body).toBe('she said "hi"\nsecond line');
  });

  it('keeps a literal backslash-n (as in the sample data) as-is', () => {
    const rows = parseCsv(buf(`${HEADER}\n"1","1","n","a@b.com","line one\\nline two"`));
    expect(rows[0].values.body).toBe('line one\\nline two');
  });

  it('strips a UTF-8 byte-order mark (added by Excel)', () => {
    const rows = parseCsv(buf(`﻿${HEADER}\n1,1,n,a@b.com,x`));
    expect(rows).toHaveLength(1);
  });

  it('handles Windows line endings', () => {
    const rows = parseCsv(buf(`${HEADER}\r\n1,1,n,a@b.com,x\r\n1,2,n,b@b.com,y\r\n`));
    expect(rows).toHaveLength(2);
    expect(rows[1].values.body).toBe('y');
  });

  it('skips blank lines', () => {
    const rows = parseCsv(buf(`${HEADER}\n\n1,1,n,a@b.com,x\n\n\n1,2,n,b@b.com,y\n`));
    expect(rows).toHaveLength(2);
  });

  it('trims whitespace around fields', () => {
    const rows = parseCsv(buf(`${HEADER}\n 1 , 2 ,  n  , a@b.com ,x `));
    expect(rows[0].values).toMatchObject({ postId: '1', id: '2', name: 'n', email: 'a@b.com', body: 'x' });
  });

  it('keeps unicode text intact', () => {
    const rows = parseCsv(buf(`${HEADER}\n1,1,名前 José 😀,a@b.com,ünïcødé`));
    expect(rows[0].values.name).toBe('名前 José 😀');
    expect(rows[0].values.body).toBe('ünïcødé');
  });

  it('records the real column count of short and long rows instead of failing the file', () => {
    const rows = parseCsv(buf(`${HEADER}\n1,1,n\n1,2,n,b@b.com,y,extra`));
    expect(rows.map((r) => r.columnCount)).toEqual([3, 6]);
  });

  describe('rejects the whole file when', () => {
    const cases: [string, string, RegExp][] = [
      ['it is empty', '', /empty/],
      ['it is only whitespace', '  \n \n', /empty/],
      ['it has only a header', HEADER, /no data rows/],
      ['a column is missing', '"postId","id","name","email"\n1,1,n,a@b.com', /missing: body/],
      ['there is an unexpected column', `${HEADER},"age"\n1,1,n,a@b.com,x,3`, /unexpected: age/],
      ['a column is repeated', '"postId","id","id","name","email","body"\n1,1,1,n,a@b.com,x', /repeated: id/],
      ['there is no header (first row is data)', '"1","1","n","a@b.com","x"', /missing: postId/],
      ['a quote is never closed', `${HEADER}\n1,1,"unterminated,a@b.com,x`, /could not be read as CSV/],
    ];
    it.each(cases)('%s', (_name, text, message) => {
      expect(() => parseCsv(buf(text))).toThrow(CsvFileError);
      expect(() => parseCsv(buf(text))).toThrow(message);
    });

    it('it is a binary file', () => {
      const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x1a]);
      expect(() => parseCsv(binary)).toThrow(/binary file/);
    });
  });
});
