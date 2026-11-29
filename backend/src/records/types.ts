/** One CSV record, in the shape the app uses everywhere (camelCase, numbers parsed). */
export interface RecordData {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

/** Fields compared when deciding whether an incoming row differs from the stored one. */
export const COMPARED_FIELDS = ['postId', 'name', 'email', 'body'] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];

/** Returns the fields whose values differ. An empty array means the rows are identical. */
export function changedFields(existing: RecordData, incoming: RecordData): ComparedField[] {
  return COMPARED_FIELDS.filter((field) => existing[field] !== incoming[field]);
}
