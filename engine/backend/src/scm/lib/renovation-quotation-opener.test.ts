/* A new quotation that names no salesperson belongs to the person opening it (owner, 26 Dec 2026: "a quotation belongs
 * to whoever opened it; how can it have no salesperson?"). createQuotation runs on a scripted database here; what it
 * stamps is read off the one statement that writes the revision's salesperson (renovation-doc-flow.ts
 * writeRevisionProperty, salesperson_id = nullif($10, '')::uuid). */
import { describe, expect, it } from 'vitest';
import { createQuotation, type RenoActor } from './renovation-quotation';
import type { RenoDb } from './renovation-db';

const OPENER_STAFF = '00000000-0000-4000-8000-000000000911';
const PICKED_STAFF = '00000000-0000-4000-8000-000000000913';
const PROJECT_STAFF = '00000000-0000-4000-8000-000000000912';

const actor: RenoActor = { name: 'Jin', staffId: '00000000-0000-4000-8000-000000000001', userId: 11, companyId: 1, docPrefix: 'TC-' };

class ScriptedDb implements RenoDb {
  readonly calls: Array<{ text: string; params: readonly unknown[] }> = [];
  constructor(private readonly world: { projectSalesperson?: string | null; openerHasStaffRow?: boolean }) {}
  async q<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
    this.calls.push({ text, params });
    return this.answer(text) as T[];
  }
  private answer(text: string): unknown[] {
    if (text.includes('select 1 from public.projects')) return [{ ok: 1 }];
    if (text.includes("->>'salesperson_staff_id' as salesperson")) return [{ salesperson: this.world.projectSalesperson ?? null }];
    if (text.includes('from scm.staff where user_id')) return this.world.openerHasStaffRow === false ? [] : [{ id: OPENER_STAFF }];
    if (text.includes("column_name = 'built_up_sqft'")) return [{ ok: true }];
    if (text.includes('next_doc_no_n')) return [{ n: 7 }];
    if (text.includes('insert into scm.reno_quotations')) return [{ id: 'Q-NEW' }];
    if (text.includes('insert into scm.reno_quotation_revisions')) return [{ id: 'R-NEW' }];
    return [];
  }
  /** The salesperson the revision was written with: '' writes none. */
  stampedSalesperson(): unknown {
    const write = this.calls.find((c) => c.text.includes("salesperson_id = nullif($10, '')::uuid"));
    if (!write) throw new Error('the revision salesperson was never written');
    return write.params[9];
  }
  asked(fragment: string): boolean {
    return this.calls.some((c) => c.text.includes(fragment));
  }
}

const create = (db: ScriptedDb, body: { projectId?: number | null; salespersonId?: string }, who: RenoActor = actor) =>
  createQuotation(db, who, { projectId: body.projectId ?? null, header: body.salespersonId === undefined ? {} : { salespersonId: body.salespersonId } });

describe('a new quotation\'s salesperson when the form names none', () => {
  it('is the person opening it', async () => {
    const db = new ScriptedDb({});
    await expect(create(db, {})).resolves.toMatchObject({ id: 'Q-NEW', quoteNo: expect.stringMatching(/^QT-\d{4}-007$/) });
    expect(db.stampedSalesperson()).toBe(OPENER_STAFF);
    expect(db.calls.find((c) => c.text.includes('from scm.staff where user_id'))?.params).toEqual([11]);
  });

  it('a blank pick counts as none', async () => {
    const db = new ScriptedDb({});
    await create(db, { salespersonId: '  ' });
    expect(db.stampedSalesperson()).toBe(OPENER_STAFF);
  });

  it('a salesperson the form names is kept, and the opener is not looked up', async () => {
    const db = new ScriptedDb({});
    await create(db, { salespersonId: PICKED_STAFF });
    expect(db.stampedSalesperson()).toBe(PICKED_STAFF);
    expect(db.asked('from scm.staff where user_id')).toBe(false);
  });

  it('for a project with a salesperson: nothing is stamped, the quotation stays the project salesperson\'s as converting reads it', async () => {
    const db = new ScriptedDb({ projectSalesperson: PROJECT_STAFF });
    await create(db, { projectId: 70 });
    expect(db.stampedSalesperson()).toBe('');
    expect(db.asked('from scm.staff where user_id')).toBe(false);
  });

  it('for a project with no salesperson: the person opening it', async () => {
    const db = new ScriptedDb({ projectSalesperson: null });
    await create(db, { projectId: 71 });
    expect(db.stampedSalesperson()).toBe(OPENER_STAFF);
  });

  it('an opener with no staff row, or a call with no signed-in person, stamps none', async () => {
    const noRow = new ScriptedDb({ openerHasStaffRow: false });
    await create(noRow, {});
    expect(noRow.stampedSalesperson()).toBe('');
    const headless = new ScriptedDb({});
    await create(headless, {}, { ...actor, userId: null });
    expect(headless.stampedSalesperson()).toBe('');
    expect(headless.asked('from scm.staff where user_id')).toBe(false);
  });
});
