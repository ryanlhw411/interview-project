import { parse } from 'csv-parse/sync';

export const EXPECTED_COLUMNS = ['postId', 'id', 'name', 'email', 'body'] as const;
export type Column = (typeof EXPECTED_COLUMNS)[number];

export class CsvFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvFileError';
  }
}

export interface RawRow {
  line: number;
  columnCount: number;
  values: Partial<Record<Column, string>>;
}

interface ParsedRecord {
  record: string[];
  info: { lines: number };
}

export function parseCsv(content: Buffer): RawRow[] {
  if (content.includes(0)) {
    throw new CsvFileError('The file looks like a binary file, not a CSV text file.');
  }

  const text = content.toString('utf8');
  if (text.replace(/^﻿/, '').trim() === '') {
    throw new CsvFileError('The file is empty.');
  }

  let records: ParsedRecord[];
  try {
    records = parse(text, {
      bom: true,
      info: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }) as ParsedRecord[];
  } catch (err) {
    throw new CsvFileError(`The file could not be read as CSV: ${(err as Error).message}`);
  }

  const [header, ...data] = records;
  const columnIndex = mapHeader(header.record);

  if (data.length === 0) {
    throw new CsvFileError('The file has a header row but no data rows.');
  }

  return data.map(({ record, info }) => {
    const values: Partial<Record<Column, string>> = {};
    for (const column of EXPECTED_COLUMNS) {
      const index = columnIndex[column];
      if (index < record.length) values[column] = record[index];
    }
    return { line: info.lines, columnCount: record.length, values };
  });
}

function mapHeader(header: string[]): Record<Column, number> {
  const normalized = header.map((name) => name.trim().toLowerCase());
  const expected = EXPECTED_COLUMNS.map((name) => name.toLowerCase());

  const missing = EXPECTED_COLUMNS.filter((_, i) => !normalized.includes(expected[i]));
  const unexpected = header.filter((_, i) => !expected.includes(normalized[i]));
  const repeated = [...new Set(normalized.filter((name, i) => normalized.indexOf(name) !== i))];

  if (missing.length || unexpected.length || repeated.length) {
    const problems: string[] = [];
    if (missing.length) problems.push(`missing: ${missing.join(', ')}`);
    if (unexpected.length) problems.push(`unexpected: ${unexpected.join(', ')}`);
    if (repeated.length) problems.push(`repeated: ${repeated.join(', ')}`);
    throw new CsvFileError(
      `The header row must contain exactly these columns: ${EXPECTED_COLUMNS.join(', ')} ` +
        `(${problems.join('; ')}).`,
    );
  }

  return Object.fromEntries(
    EXPECTED_COLUMNS.map((column, i) => [column, normalized.indexOf(expected[i])]),
  ) as Record<Column, number>;
}
