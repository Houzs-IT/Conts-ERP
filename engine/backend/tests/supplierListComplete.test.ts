// The supplier list every picker reads asked for 2,000 rows, and the database answers at most 1,000 at a time without
// saying so: past that number the last names could not be chosen.
import { Hono } from 'hono';
import { expect, test, vi } from 'vitest';
import { fakeSb } from '../src/scm/lib/fake-postgrest';

const rows = Array.from({ length: 1205 }, (_, i) => ({ id: `s${String(i).padStart(4, '0')}`, company_id: 1, name: `Supplier ${String(i).padStart(4, '0')}`, status: 'ACTIVE' }));
vi.mock('../src/scm/middleware/auth', () => ({
  supabaseAuth: async (c: { set: (k: string, v: unknown) => void }, next: () => Promise<void>) => {
    c.set('supabase', fakeSb({ suppliers_with_derived_category: rows }, {}, [], [], 1000));
    c.set('companyId', 1);
    await next();
  },
}));
import { suppliers } from '../src/scm/routes/suppliers';

test('every supplier is in the list, each once', async () => {
  const res = await new Hono().route('/suppliers', suppliers).request('/suppliers');
  const body: { suppliers: Array<{ id: string }> } = await res.json();
  expect(new Set(body.suppliers.map((s) => s.id)).size).toBe(1205);
  expect(body.suppliers).toHaveLength(1205);
});
