import { describe, expect, it } from 'vitest';
import { changedFields } from '../src/records/types';
import { record } from './helpers';

describe('changedFields', () => {
  it('returns nothing for identical records', () => {
    expect(changedFields(record(1), record(1))).toEqual([]);
  });

  it('lists each field that differs', () => {
    expect(changedFields(record(1), record(1, { name: 'new', body: 'new body' }))).toEqual(['name', 'body']);
    expect(changedFields(record(1), record(1, { postId: 99 }))).toEqual(['postId']);
  });

  it('treats a change in letter case as a change', () => {
    expect(changedFields(record(1, { email: 'a@b.com' }), record(1, { email: 'A@b.com' }))).toEqual(['email']);
  });
});
