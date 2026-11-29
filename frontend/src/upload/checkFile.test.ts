import { describe, expect, it } from 'vitest';
import { checkFile, MAX_UPLOAD_BYTES } from './checkFile';

const fileOf = (name: string, size: number) => {
  const file = new File(['x'], name, { type: 'text/csv' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
};

describe('checkFile', () => {
  it('accepts a normal CSV', () => {
    expect(checkFile(fileOf('data.csv', 1000))).toBeNull();
  });

  it('accepts an upper-case extension', () => {
    expect(checkFile(fileOf('DATA.CSV', 1000))).toBeNull();
  });

  it('accepts a file exactly at the size limit', () => {
    expect(checkFile(fileOf('data.csv', MAX_UPLOAD_BYTES))).toBeNull();
  });

  it('asks for a file when none is chosen', () => {
    expect(checkFile(null)).toMatch(/Choose a CSV file/);
  });

  it.each(['data.xlsx', 'data.csv.txt', 'data', 'csv'])('rejects %s (not .csv)', (name) => {
    expect(checkFile(fileOf(name, 1000))).toMatch(/not a \.csv file/);
  });

  it('rejects an empty file', () => {
    expect(checkFile(fileOf('data.csv', 0))).toMatch(/empty/);
  });

  it('rejects a file over the limit', () => {
    expect(checkFile(fileOf('big.csv', MAX_UPLOAD_BYTES + 1))).toMatch(/limit is 10 MB/);
  });
});
