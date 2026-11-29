import { parse } from 'csv-parse/sync';

/** Columns the CSV must have. Order in the file may differ; names are matched case-insensitively. */
export const EXPECTED_COLUMNS = ['postId', 'id', 'name', 'email', 'body'] as const;
export type Column = (typeof EXPECTED_COLUMNS)[number];

/**
 * A problem with the file as a whole (not one row): empty, not CSV, wrong header.
 * The API turns these into 400 responses and nothing is saved.
 */
export class CsvFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvFileError';
  }
}

/** One data row as raw strings, before validation. */
export interface RawRow {
  /** Line number in the file (the header is line 1), so errors can point at the right place. */
  line: number;
  /** How many fields the row actually had; validation rejects rows with the wrong count. */
  columnCount: number;
  values: Partial<Record<Column, string>>;
}

interface ParsedRecord {
  record: string[];
  info: { lines: number };
}

export function parseCsv(content: Buffer): RawRow[] {
  // A NUL byte never appears in a text CSV; it means an image, zip, Excel file etc.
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
      bom: true, // Excel adds a byte-order mark at the start of UTF-8 files
      info: true, // gives us line numbers for error messages
      skip_empty_lines: true,
      trim: true,
      // Don't fail the whole file when one row has too many/few fields:
      // that row gets reported as invalid and the rest still import.
      relax_column_count: true,
    }) as ParsedRecord[];
  } catch (err) {
    // Unclosed quotes and similar problems mean we can't trust where rows start and end.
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

/** Checks the header and returns the position of each expected column. */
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
