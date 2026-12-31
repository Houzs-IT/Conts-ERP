/* Only a draft with no project can be deleted; any other quotation is rejected, revised, or cancelled. Cancel takes a draft or a
 * sent quotation only, never an accepted one or one made into a sales order; it keeps the number and is audited like
 * every status change (with the reason as its note). A cancelled quotation can be restored (owner, 27 Dec 2026), back
 * to the status its cancel moved it away from. On a scripted database; scripts/api-checks/renovation-sales.mjs runs
 * the same flow on Postgres with every migration. */
import { describe, expect, it } from 'vitest';
import {
  deleteQuotation, newRevision, quotationTransitionAllowed, readCancellation, restoreQuotation, setQuotationStatus, type QuotationStatus, type RenoActor,
} from './renovation-quotation';
import { RenoError, type RenoDb } from './renovation-db';

const actor: RenoActor = { name: 'Jin', staffId: '00000000-0000-4000-8000-000000000001', userId: 11, companyId: 1, docPrefix: 'TC-' };

class ScriptedDb implements RenoDb {
  readonly calls: Array<{ text: string; params: readonly unknown[] }> = [];
  constructor(
    private readonly head: { status: QuotationStatus; lockedAt?: string | null; convertedSoDocNo?: string | null; cancelledFrom?: QuotationStatus | null; projectId?: number },
    private readonly updateError?: unknown,
  ) {}
  async q<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
    this.calls.push({ text, params });
    if (text.includes('from scm.reno_quotations q where q.id = $1 and q.company_id = $2 for update')) {
      return [{
        id: 'q-1', quote_no: 'QT-2612-005', project_id: this.head.projectId ?? null, brand_id: null, status: this.head.status, current_rev: 1,
        accepted_rev: this.head.status === 'ACCEPTED' ? 1 : null, converted_so_doc_no: this.head.convertedSoDocNo ?? null,
        locked_at: this.head.lockedAt ?? null, template_id: null, version: 3, created_at: '2026-12-20',
      }] as T[];
    }
    if (text.includes('from scm.entity_audit_log')) {
      return (this.head.cancelledFrom === undefined
        ? []
        : [{ actor_name: 'Lee Wei Siang', on_date: '2026-12-26', reason: null, from_status: this.head.cancelledFrom }]) as T[];
    }
    if (text.includes('update scm.reno_quotations set status')) {
      if (this.updateError) throw this.updateError;
      return [{ version: 4 }] as T[];
    }
    return [];
  }
  call(fragment: string) {
    return this.calls.find((c) => c.text.includes(fragment));
  }
}

const refusalOf = async (p: Promise<unknown>): Promise<RenoError> => {
  try { await p; } catch (e) { if (e instanceof RenoError) return e; throw e; }
  throw new Error('expected a refusal');
};

describe('which quotations can be cancelled', () => {
  it('a draft and a sent quotation; a cancelled one only goes back to draft or sent', () => {
    expect(quotationTransitionAllowed('DRAFT', 'CANCELLED')).toBe(true);
    expect(quotationTransitionAllowed('SENT', 'CANCELLED')).toBe(true);
    for (const from of ['ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const) expect(quotationTransitionAllowed(from, 'CANCELLED')).toBe(false);
    for (const to of ['DRAFT', 'SENT'] as const) expect(quotationTransitionAllowed('CANCELLED', to)).toBe(true);
    for (const to of ['ACCEPTED', 'REJECTED', 'EXPIRED'] as const) expect(quotationTransitionAllowed('CANCELLED', to)).toBe(false);
  });
});

describe('cancelling a quotation', () => {
  it('a draft becomes cancelled, keeps its number, and is audited as a status change with the reason as its note', async () => {
    const db = new ScriptedDb({ status: 'DRAFT' });
    await expect(setQuotationStatus(db, actor, 'q-1', 'CANCELLED', 3, 'Customer went with another contractor')).resolves.toEqual({ status: 'CANCELLED', version: 4 });
    expect(db.call('update scm.reno_quotations set status')?.params).toEqual(['q-1', 'CANCELLED']);
    const audit = db.call('insert into scm.entity_audit_log');
    expect(audit?.params).toEqual([
      1, 'reno_quotation', 'q-1', 'QT-2612-005', 'STATUS', 'Jin', JSON.stringify([{ field: 'status', from: 'DRAFT', to: 'CANCELLED' }]),
      'Customer went with another contractor',
    ]);
  });

  it('a sent quotation too; with no reason the note stays empty', async () => {
    const db = new ScriptedDb({ status: 'SENT' });
    await setQuotationStatus(db, actor, 'q-1', 'CANCELLED', 3);
    expect(db.call('insert into scm.entity_audit_log')?.params[7]).toBeNull();
  });

  it('an accepted, rejected, expired or already cancelled quotation is refused in words, and nothing is written', async () => {
    for (const status of ['ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'] as const) {
      const db = new ScriptedDb({ status });
      const refused = await refusalOf(setQuotationStatus(db, actor, 'q-1', 'CANCELLED', 3));
      expect([refused.status, refused.code, refused.message]).toEqual([409, 'not_cancellable', 'Only a draft or sent quotation can be cancelled.']);
      expect(db.call('update scm.reno_quotations')).toBeUndefined();
    }
  });

  it('one made into a sales order is refused as locked', async () => {
    const db = new ScriptedDb({ status: 'SENT', lockedAt: '2026-12-21', convertedSoDocNo: 'TC-SO-2612-001' });
    expect((await refusalOf(setQuotationStatus(db, actor, 'q-1', 'CANCELLED', 3))).code).toBe('quotation_locked');
    expect(db.call('update scm.reno_quotations')).toBeUndefined();
  });

  it('someone else saving first is refused as before', async () => {
    const db = new ScriptedDb({ status: 'DRAFT' });
    expect((await refusalOf(setQuotationStatus(db, actor, 'q-1', 'CANCELLED', 2))).code).toBe('stale_version');
  });

  it('before migration 0545 the database refuses the word: answered in plain words, not as a failure', async () => {
    const oldList = Object.assign(new Error('new row violates check constraint "reno_quotations_status_check"'), {
      code: '23514', constraint_name: 'reno_quotations_status_check',
    });
    const refused = await refusalOf(setQuotationStatus(new ScriptedDb({ status: 'DRAFT' }, oldList), actor, 'q-1', 'CANCELLED', 3));
    expect([refused.status, refused.code]).toEqual([409, 'cancel_not_ready']);
    expect(refused.message).toBe('Cancelling a quotation needs a database update that is not in yet. Nothing was changed.');
    const other = Object.assign(new Error('connection reset'), { code: '08006' });
    await expect(setQuotationStatus(new ScriptedDb({ status: 'DRAFT' }, other), actor, 'q-1', 'CANCELLED', 3)).rejects.toBe(other);
  });

  it('a cancelled quotation cannot be revised', async () => {
    const db = new ScriptedDb({ status: 'CANCELLED' });
    const refused = await refusalOf(newRevision(db, actor, 'q-1', 3));
    expect([refused.status, refused.code]).toEqual([409, 'quotation_cancelled']);
    expect(db.call('insert into scm.reno_quotation_revisions')).toBeUndefined();
  });
});

describe('deleting a quotation', () => {
  it('a draft with no project is marked deleted, its files kept and the delete audited', async () => {
    const db = new ScriptedDb({ status: 'DRAFT' });
    await expect(deleteQuotation(db, actor, 'q-1', 3)).resolves.toEqual({ deleted: true, quoteNo: 'QT-2612-005' });
    expect(db.call("set status = 'DELETED', deleted_at = now()")?.params).toEqual(['q-1', 1]);
    expect(db.call('delete from')).toBeUndefined();
    expect(db.call('scm.doc_attachments')).toBeUndefined();
    expect(db.call('insert into scm.entity_audit_log')?.params.slice(0, 6)).toEqual([1, 'reno_quotation', 'q-1', 'QT-2612-005', 'DELETE', 'Jin']);
  });

  it('any other quotation is refused and nothing is written', async () => {
    const refusals = [
      { head: { status: 'DRAFT', projectId: 7 }, version: 3, code: 'quotation_has_project' },
      { head: { status: 'DRAFT', lockedAt: '2026-12-21' }, version: 3, code: 'quotation_locked' },
      { head: { status: 'DRAFT' }, version: 2, code: 'stale_version' },
      ...(['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'DELETED'] as const).map((status) => ({ head: { status }, version: 3, code: 'not_deletable' })),
    ] as const;
    for (const { head, version, code } of refusals) {
      const db = new ScriptedDb(head);
      expect((await refusalOf(deleteQuotation(db, actor, 'q-1', version))).code).toBe(code);
      expect(db.calls).toHaveLength(1);
    }
  });
});

describe('restoring a deleted quotation', () => {
  it('comes back as a draft, audited as a status change from Deleted', async () => {
    const db = new ScriptedDb({ status: 'DELETED' });
    await expect(restoreQuotation(db, actor, 'q-1', 3)).resolves.toEqual({ status: 'DRAFT', version: 4 });
    expect(db.call("set status = 'DRAFT', deleted_at = null")?.params).toEqual(['q-1']);
    expect(db.call('insert into scm.entity_audit_log')?.params[6]).toBe(JSON.stringify([{ field: 'status', from: 'DELETED', to: 'DRAFT' }]));
  });

  it('nothing else moves it, and a stale restore is refused', async () => {
    for (const to of ['DRAFT', 'SENT', 'CANCELLED'] as const) expect(quotationTransitionAllowed('DELETED', to)).toBe(false);
    const db = new ScriptedDb({ status: 'DELETED' });
    expect((await refusalOf(newRevision(db, actor, 'q-1', 3))).code).toBe('quotation_deleted');
    expect((await refusalOf(restoreQuotation(db, actor, 'q-1', 2))).code).toBe('stale_version');
    expect(db.call('update scm.reno_quotations')).toBeUndefined();
  });
});

describe('restoring a cancelled quotation', () => {
  it('a sent quotation that was cancelled comes back sent, audited as a status change from Cancelled', async () => {
    const db = new ScriptedDb({ status: 'CANCELLED', cancelledFrom: 'SENT' });
    await expect(restoreQuotation(db, actor, 'q-1', 3)).resolves.toEqual({ status: 'SENT', version: 4 });
    expect(db.call('update scm.reno_quotations set status')?.params).toEqual(['q-1', 'SENT']);
    expect(db.call('insert into scm.entity_audit_log')?.params).toEqual([
      1, 'reno_quotation', 'q-1', 'QT-2612-005', 'STATUS', 'Jin', JSON.stringify([{ field: 'status', from: 'CANCELLED', to: 'SENT' }]), null,
    ]);
  });

  it('a draft that was cancelled comes back a draft', async () => {
    const db = new ScriptedDb({ status: 'CANCELLED', cancelledFrom: 'DRAFT' });
    await expect(restoreQuotation(db, actor, 'q-1', 3)).resolves.toEqual({ status: 'DRAFT', version: 4 });
  });

  it('with no audit row to read, or a status it could never be cancelled from, it comes back a draft', async () => {
    await expect(restoreQuotation(new ScriptedDb({ status: 'CANCELLED' }), actor, 'q-1', 3)).resolves.toEqual({ status: 'DRAFT', version: 4 });
    await expect(restoreQuotation(new ScriptedDb({ status: 'CANCELLED', cancelledFrom: null }), actor, 'q-1', 3)).resolves.toEqual({ status: 'DRAFT', version: 4 });
    await expect(restoreQuotation(new ScriptedDb({ status: 'CANCELLED', cancelledFrom: 'ACCEPTED' }), actor, 'q-1', 3)).resolves.toEqual({ status: 'DRAFT', version: 4 });
  });

  it('a quotation that is not cancelled is refused in words, and nothing is written', async () => {
    for (const status of ['DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'] as const) {
      const db = new ScriptedDb({ status });
      const refused = await refusalOf(restoreQuotation(db, actor, 'q-1', 3));
      expect([refused.status, refused.code, refused.message]).toEqual([409, 'not_restorable', 'Only a cancelled or deleted quotation can be restored.']);
      expect(db.call('update scm.reno_quotations')).toBeUndefined();
    }
  });

  it('someone else saving first is refused as before, and nothing is written', async () => {
    const db = new ScriptedDb({ status: 'CANCELLED', cancelledFrom: 'SENT' });
    expect((await refusalOf(restoreQuotation(db, actor, 'q-1', 2))).code).toBe('stale_version');
    expect(db.call('update scm.reno_quotations set status')).toBeUndefined();
  });

  it('one made into a sales order is refused as locked', async () => {
    const db = new ScriptedDb({ status: 'CANCELLED', cancelledFrom: 'SENT', lockedAt: '2026-12-21' });
    expect((await refusalOf(restoreQuotation(db, actor, 'q-1', 3))).code).toBe('quotation_locked');
    expect(db.call('update scm.reno_quotations set status')).toBeUndefined();
  });
});

describe('who cancelled it, on which day and why (the banner on a cancelled quotation)', () => {
  class AuditDb implements RenoDb {
    readonly calls: Array<{ text: string; params: readonly unknown[] }> = [];
    constructor(private readonly rows: unknown[]) {}
    async q<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      this.calls.push({ text, params });
      return (text.includes('from scm.entity_audit_log') ? this.rows : []) as T[];
    }
  }

  it('reads the latest status change to Cancelled of that quotation, on the Malaysian calendar day', async () => {
    const db = new AuditDb([{ actor_name: 'Lee Wei Siang', on_date: '2026-12-26', reason: ' made by mistake ' }]);
    await expect(readCancellation(db, 'q-1')).resolves.toEqual({ by: 'Lee Wei Siang', on: '2026-12-26', reason: 'made by mistake' });
    const read = db.calls.at(0);
    const sql = read?.text.replace(/\s+/g, ' ') ?? '';
    expect(sql).toContain("where entity_type = 'reno_quotation' and entity_id = $1 and action = 'STATUS'");
    expect(sql).toContain(`field_changes @> '[{"field": "status", "to": "CANCELLED"}]'::jsonb`);
    expect(sql).toContain("(created_at at time zone 'Asia/Kuala_Lumpur')::date");
    /* The same row carries the status the cancel moved away from, which Restore puts back. */
    expect(sql).toContain("select c->>'from' from jsonb_array_elements(field_changes) c where c->>'field' = 'status'");
    /* The latest, so a quotation cancelled, restored and cancelled again shows the last cancel. */
    expect(sql).toContain('order by created_at desc limit 1');
    expect(read?.params).toEqual(['q-1']);
  });

  it('no reason, or a blank one, reads as none; no name reads as none; no row reads as nothing to say', async () => {
    await expect(readCancellation(new AuditDb([{ actor_name: 'Jin', on_date: '2026-12-27', reason: null }]), 'q-1'))
      .resolves.toEqual({ by: 'Jin', on: '2026-12-27', reason: null });
    await expect(readCancellation(new AuditDb([{ actor_name: ' ', on_date: '2026-12-27', reason: '  ' }]), 'q-1'))
      .resolves.toEqual({ by: null, on: '2026-12-27', reason: null });
    await expect(readCancellation(new AuditDb([]), 'q-1')).resolves.toBeNull();
  });
});
