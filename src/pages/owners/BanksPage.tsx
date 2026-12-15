import { useState } from 'react';
import PageHeader from '../../components/PageHeader';
import { Card } from '../../components/Card';
import { Button } from '../../components/Button';
import { Field } from '../../components/Field';
import { StatusBadge } from '../../components/StatusBadge';
import { StaleBanner } from '../../components/DataState';
import { SkeletonRows } from '../../components/States';
import { useToast } from '../../components/Toast';
import { api, notifyFailure, ApiFailure } from '../../lib/api';
import { plural } from '../../lib/format';
import { useBanks } from '../../lib/banks';
import { bankCodeOf } from '../../../functions/_lib/bankList';

/** Owners > Banks: the bank list an owner's payout account is picked from (Edit payout details, Add owner, Other
 *  accounts), kept by staff on a page instead of in code (chew, 2 Dec 2026). The code is what is saved on the
 *  owner, so it never changes; the name, which the screens and the payouts Excel print, can. A bank is hidden, never
 *  deleted: the owners who have it keep it. */
export default function BanksPage() {
  const toast = useToast();
  const banks = useBanks();
  const list = banks.data?.data ?? [];
  const canEdit = !!banks.data?.ready && !!banks.data.mayEdit;
  const [names, setNames] = useState<Record<string, string>>({});
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, call: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(key);
    try { await call(); toast({ tone: 'success', title: done }); banks.reload(); return true; }
    catch (e) { if (e instanceof ApiFailure && e.fields) setFields(e.fields); notifyFailure(e); return false; }
    finally { setBusy(null); }
  }
  async function add(): Promise<void> {
    setFields({});
    const added = name.trim();
    if (await run('new', () => api.post('/banks', { code: bankCodeOf(code), name: added }), `${added} added. It can be picked for owners now.`)) {
      setCode(''); setName('');
    }
  }

  return (
    <>
      <PageHeader title="Banks" sub="The banks an owner's payout account is picked from" />
      <p className="m-0 mt-5 mb-3 text-copy text-muted-ink">
        The Bank list on Edit payout details, Add owner and Other accounts. The code is saved on each owner, so it cannot be
        changed once added; the name is what the screens and the payouts Excel show. A hidden bank stays on the owners who have it.
      </p>
      {banks.data && !banks.data.ready && <p className="m-0 mb-3 text-meta text-warning">The bank list cannot be changed on this database yet.</p>}
      {banks.error && <StaleBanner message={banks.data ? `Showing the last list we have. ${banks.error}` : banks.error} onRetry={banks.reload} />}
      {banks.loading && !banks.data ? <SkeletonRows rows={9} /> : !banks.data ? null : (
        <Card>
          <ul className="m-0 p-0 list-none divide-y divide-line-soft">
            {list.map(b => {
              const value = names[b.code] ?? b.name, renamed = value.trim() !== b.name;
              return (
                <li key={b.code} className="flex flex-wrap items-center gap-2 py-3 px-5">
                  <span className="w-[96px] shrink-0"><StatusBadge tone="accent" label={b.code} size="sm" /></span>
                  <div className="flex-1 basis-[200px] min-w-0">
                    <Field aria-label={`Name of ${b.code}`} value={value} maxLength={60} disabled={!canEdit} style={{ minHeight: 44 }}
                      onChange={e => setNames(n => ({ ...n, [b.code]: e.target.value }))} />
                  </div>
                  <span className="text-meta text-muted-ink">{b.inUse ? `Used on ${plural(b.inUse, 'account')}` : 'Not used yet'}</span>
                  {!b.isActive && <span className="text-meta text-muted-ink">Hidden</span>}
                  {canEdit && renamed && (
                    <Button size="sm" variant="primary" className="max-md:min-h-11" loading={busy === b.code} disabled={!value.trim()} disabledReason="Enter a name"
                      onClick={() => void run(b.code, () => api.patch(`/banks/${encodeURIComponent(b.code)}`, { name: value.trim() }), 'Bank renamed.')}>Save</Button>
                  )}
                  {canEdit && (
                    <Button size="sm" variant="tertiary" className="max-md:min-h-11" loading={busy === `${b.code}:active`}
                      onClick={() => void run(`${b.code}:active`, () => api.patch(`/banks/${encodeURIComponent(b.code)}`, { isActive: !b.isActive }), b.isActive ? 'Bank hidden.' : 'Bank shown again.')}>
                      {b.isActive ? 'Hide' : 'Show'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {canEdit && (
            <div className="flex flex-wrap items-start gap-2 py-3 px-5 [border-top:1px_solid_var(--color-line-soft)]">
              <div className="w-[140px] max-md:flex-1 max-md:basis-[120px] min-w-0">
                <Field label="Code" placeholder="e.g. HSBC" value={code} maxLength={11} style={{ minHeight: 44 }} error={fields.code}
                  onChange={e => { setCode(e.target.value.toUpperCase()); setFields(f => ({ ...f, code: '' })); }} />
              </div>
              <div className="flex-1 basis-[200px] min-w-0">
                <Field label="Bank name" placeholder="e.g. HSBC Bank" value={name} maxLength={60} style={{ minHeight: 44 }} error={fields.name}
                  onChange={e => { setName(e.target.value); setFields(f => ({ ...f, name: '' })); }} />
              </div>
              <Button size="sm" variant="secondary" className="max-md:min-h-11 md:mt-[26px]" loading={busy === 'new'}
                disabled={!bankCodeOf(code) || !name.trim()} disabledReason="Enter the code and the name" onClick={() => void add()}>Add bank</Button>
            </div>
          )}
        </Card>
      )}
      {banks.data?.ready && !banks.data.mayEdit && (
        <p className="m-0 mt-3 text-meta text-muted-ink">Only people with full access to Owners can change this list.</p>
      )}
    </>
  );
}
