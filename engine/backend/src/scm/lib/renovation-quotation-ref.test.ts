import { describe, expect, test } from 'vitest';
import { getQuotation } from './renovation-quotation';
import type { RenoDb } from './renovation-db';

const QUOTATION_ID = 'ee986337-11ee-46dd-beff-6b29645f4f29';

function recordingDb(): { db: RenoDb; calls: Array<{ text: string; params: readonly unknown[] }> } {
  const calls: Array<{ text: string; params: readonly unknown[] }> = [];
  const db: RenoDb = {
    q: async <T,>(text: string, params: readonly unknown[] = []) => {
      calls.push({ text, params });
      if (text.includes('from scm.reno_quotations q')) {
        return [{ id: QUOTATION_ID, quote_no: 'QT-2612-001', status: 'DRAFT', current_rev: 1, version: 1, project_id: null, brand_id: null, accepted_rev: null }] as T[];
      }
      return [] as T[];
    },
  };
  return { db, calls };
}

describe('getQuotation reads a quotation by its id or its quotation number', () => {
  test('a quotation number is looked up by quote_no and the record id is used after that', async () => {
    const { db, calls } = recordingDb();
    await expect(getQuotation(db, 'QT-2612-001', 1)).rejects.toMatchObject({ code: 'revision_not_found' });
    expect(calls[0].text).toContain('q.quote_no = $1');
    expect(calls[0].params).toEqual(['QT-2612-001', 1]);
    expect(calls.slice(1).every((call) => call.params[0] === QUOTATION_ID)).toBe(true);
  });

  test('a record id is looked up by id', async () => {
    const { db, calls } = recordingDb();
    await expect(getQuotation(db, QUOTATION_ID, 1)).rejects.toMatchObject({ code: 'revision_not_found' });
    expect(calls[0].text).toContain('q.id = $1');
  });
});
