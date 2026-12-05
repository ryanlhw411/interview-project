export interface RecordData {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

export const COMPARED_FIELDS = ['postId', 'name', 'email', 'body'] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];

export function changedFields(existing: RecordData, incoming: RecordData): ComparedField[] {
  return COMPARED_FIELDS.filter((field) => existing[field] !== incoming[field]);
}
