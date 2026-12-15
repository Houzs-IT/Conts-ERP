import { describe, expect, test } from 'vitest';
import { getQuotation } from './renovation-quotation';
import { readVo } from './renovation-vo';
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

const VO_ID = '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f';

function recordingVoDb(): { db: RenoDb; calls: Array<{ text: string; params: readonly unknown[] }> } {
  const calls: Array<{ text: string; params: readonly unknown[] }> = [];
  const db: RenoDb = {
    q: async <T,>(text: string, params: readonly unknown[] = []) => {
      calls.push({ text, params });
      if (text.includes('from scm.reno_variation_orders where')) {
        return [{ id: VO_ID, vo_no: 'VO-TC-SO-2611-001-01', so_doc_no: 'TC-SO-2611-001', seq: 1, status: 'APPROVED', version: 1 }] as T[];
      }
      return [] as T[];
    },
  };
  return { db, calls };
}

describe('readVo reads a variation order by its id or its VO number', () => {
  test('a VO number is looked up by vo_no and its lines by the record id', async () => {
    const { db, calls } = recordingVoDb();
    const vo = await readVo(db, 'VO-TC-SO-2611-001-01', 1);
    expect(calls[0].text).toContain('vo_no = $1');
    expect(calls[0].params).toEqual(['VO-TC-SO-2611-001-01', 1]);
    expect(calls.slice(1).some((call) => call.params.includes(VO_ID))).toBe(true);
    expect(calls.slice(1).some((call) => call.params.includes('VO-TC-SO-2611-001-01'))).toBe(false);
    expect(vo.id).toBe(VO_ID);
  });

  test('a record id is looked up by id', async () => {
    const { db, calls } = recordingVoDb();
    await readVo(db, VO_ID, 1);
    expect(calls[0].text).toContain('where id = $1');
  });
});
