import type { RecordData } from '../src/records/types';

export const HEADER = '"postId","id","name","email","body"';

export function csvOf(records: RecordData[], header = HEADER): Buffer {
  const quote = (value: string | number) => `"${String(value).replace(/"/g, '""')}"`;
  const lines = records.map((r) => [r.postId, r.id, r.name, r.email, r.body].map(quote).join(','));
  return Buffer.from([header, ...lines].join('\n'));
}

export function record(id: number, overrides: Partial<RecordData> = {}): RecordData {
  return {
    id,
    postId: Math.ceil(id / 5),
    name: `name ${id}`,
    email: `user${id}@example.com`,
    body: `body of record ${id}`,
    ...overrides,
  };
}

export function range(from: number, to: number): number[] {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
