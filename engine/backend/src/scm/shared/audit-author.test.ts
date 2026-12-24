import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import {
  classifyAuditAuthor,
  isPersonAuthored,
  auditMachineSql,
  auditPersonSql,
} from './audit-author';
import { supabaseAuth, SCM_SYSTEM_STAFF_ID } from '../middleware/auth';
import type { Variables } from '../env';

const PINNED_STAFF_ID = '00000000-0000-4000-8000-000000000001';

describe('classifyAuditAuthor — the machine writers, verbatim', () => {
  const MACHINE_ROWS: Array<[string, { actor_id: string | null; actor_name_snapshot: string }]> = [
    ['so-stock-allocation.ts:998 (the allocation cron, UPDATE_LINE)',
      { actor_id: null, actor_name_snapshot: 'system (auto-allocate)' }],
    ['so-stock-allocation.ts:1082 (the allocation cron, UPDATE_STATUS)',
      { actor_id: null, actor_name_snapshot: 'System (auto-allocate)' }],
    ['free-gift-reconcile.ts:138 (DELETE_LINE)',
      { actor_id: null, actor_name_snapshot: 'System (free gift)' }],
    ['free-gift-reconcile.ts:237 (ADD_LINE)',
      { actor_id: null, actor_name_snapshot: 'System (free gift)' }],
    ['so-delivery-sync.ts:129 (release refused), triggered by a caller',
      { actor_id: PINNED_STAFF_ID, actor_name_snapshot: 'System (delivery sync)' }],
    ['so-delivery-sync.ts:360 (lines auto-stamped READY), unattributed',
      { actor_id: null, actor_name_snapshot: 'System (delivery sync)' }],
    ['backfill-2990-delivered-dos.mjs:127',
      { actor_id: null, actor_name_snapshot: 'System (2990 delivered-chain backfill)' }],
  ];

  for (const [where, row] of MACHINE_ROWS) {
    it(`is a machine: ${where}`, () => {
      expect(classifyAuditAuthor(row)).toBe('machine');
      expect(isPersonAuthored(row)).toBe(false);
    });
  }
});

describe('classifyAuditAuthor — a person', () => {
  it("a salesperson's own edit is a PERSON, even though actor_id is the pinned system uuid", () => {
    const row = { actor_id: PINNED_STAFF_ID, actor_name_snapshot: 'Wei Siang' };
    expect(classifyAuditAuthor(row)).toBe('person');
  });

  it('a person whose name merely CONTAINS "system" is still a person', () => {
    expect(classifyAuditAuthor({ actor_id: PINNED_STAFF_ID, actor_name_snapshot: 'Ecosystem Lim' }))
      .toBe('person');
  });

  it('an unattributed, unnamed row counts as a PERSON — the direction that surfaces it', () => {
    expect(classifyAuditAuthor({ actor_id: null, actor_name_snapshot: null })).toBe('person');
    expect(classifyAuditAuthor({ actor_id: null, actor_name_snapshot: '   ' })).toBe('person');
  });

  it('leading whitespace does not smuggle a machine row past the prefix', () => {
    expect(classifyAuditAuthor({ actor_id: null, actor_name_snapshot: '  System (free gift)' }))
      .toBe('machine');
  });
});

describe('auditMachineSql / auditPersonSql — the same rule in SQL', () => {
  it('builds the ILIKE predicate for a qualified column', () => {
    expect(auditMachineSql('a.actor_name_snapshot'))
      .toBe("(COALESCE(a.actor_name_snapshot, '') ILIKE 'system%')");
    expect(auditPersonSql('a.actor_name_snapshot'))
      .toBe("NOT (COALESCE(a.actor_name_snapshot, '') ILIKE 'system%')");
  });

  it('accepts a bare column', () => {
    expect(auditMachineSql('actor_name_snapshot'))
      .toBe("(COALESCE(actor_name_snapshot, '') ILIKE 'system%')");
  });

  it('refuses anything that is not a plain column reference', () => {
    for (const bad of ["a.name'; DROP TABLE scm.staff --", 'a.b.c', '', 'lower(a.name)', '1']) {
      expect(() => auditMachineSql(bad)).toThrow(/not a plain column reference/);
    }
  });

  it('the SQL fragment coalesces NULL so an unnamed row lands on the person side', () => {
    expect(auditMachineSql('actor_name_snapshot')).toContain("COALESCE");
    expect(classifyAuditAuthor({ actor_name_snapshot: null })).toBe('person');
  });
});

describe('the pinned actor — measured, not quoted', () => {
  it('supabaseAuth replaces the caller id with ONE uuid, so actor_id carries no authorship', async () => {
    const app = new Hono<{ Variables: Variables }>();
    let seenUserId: unknown = 'the handler never ran';
    let seenHouzsId: unknown = null;

    app.use('*', async (c, next) => {
      c.set('user', { id: 4242, email: 'ws@example.com', name: 'Wei Siang', permissions: ['*'] } as never);
      await next();
    });
    app.use('*', supabaseAuth);
    app.get('/probe', (c) => {
      seenUserId = (c.get('user') as { id?: unknown }).id;
      seenHouzsId = (c.get('houzsUser') as { id?: unknown } | undefined)?.id ?? null;
      return c.text('ok');
    });

    const res = await app.request('/probe', {}, {
      SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'x'.repeat(40),
    } as never);

    expect(res.status).toBe(200);
    expect(seenUserId).toBe(SCM_SYSTEM_STAFF_ID);
    expect(seenHouzsId).toBe(4242);
  });
});
