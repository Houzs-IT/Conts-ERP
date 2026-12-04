/* A journal posted inside a command mints its number through the command's own client (chew, 4 Dec 2026: editing the
 * posted AP invoice TC-API-2611-113 failed with "The operation was rolled back"). nextJeNo reads the month's last JE
 * with `.like('je_no', 'JE-2611-%')`, and pgTransactionSupabase had no like(): it threw "like is not a function" and
 * every re-post of an edited AP invoice rolled back. The tests of the edit use fake-postgrest, which has like(); this
 * drives the real shim over a minimal SQL executor. */
import { describe, expect, test } from 'vitest';
import { pgTransactionSupabase } from './pg-supabase-transaction';
import { nextJeNo } from './doc-no';

function fakeSql() {
  const statements: Array<{ text: string; values: unknown[] }> = [];
  const unsafe = async (text: string, values: unknown[] = []) => {
    statements.push({ text, values });
    if (/SAVEPOINT/.test(text)) return [];
    if (/next_doc_no_n/.test(text)) return [{ n: 7 }];
    if (/journal_entries/.test(text)) return [{ je_no: 'JE-2611-0006' }];
    return [];
  };
  const sql = { unsafe, json: (v: unknown) => v, typed: (v: unknown) => v } as unknown as Parameters<typeof pgTransactionSupabase>[0];
  return { sql, statements };
}

describe('like() inside a command (the journal number of a re-post)', () => {
  test('nextJeNo mints through the transaction client: a LIKE on je_no, then the counter', async () => {
    const { sql, statements } = fakeSql();
    const jeNo = await nextJeNo(pgTransactionSupabase(sql), new Date('2026-11-27'));
    expect(jeNo).toBe('JE-2611-0007');
    const read = statements.find((s) => /journal_entries/.test(s.text))!;
    expect(read.text).toMatch(/"je_no" LIKE \$1/);
    expect(read.values).toContain('JE-2611-%');
  });

  test('ilike reads the same way, case ignored', async () => {
    const { sql, statements } = fakeSql();
    await pgTransactionSupabase(sql).from('suppliers').select('id').ilike('name', '%gypsum%');
    expect(statements.find((s) => /suppliers/.test(s.text))!.text).toMatch(/"name" ILIKE \$1/);
  });
});
