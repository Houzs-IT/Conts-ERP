import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { ComboSelect } from '../../components/Select';
import { StaleBanner } from '../../components/DataState';
import { RowsSkeleton } from '../../components/Loading';
import { MoneyInput } from '../../components/inputs';
import { api, errorMessage } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { rm } from '../../lib/format';
import { cx } from '../../lib/design-tokens';
import { MAX_CLAIM_POS, ORDER_WORD, amountKey, isClosed, linesOnPos, paidOn, poNote, totalPaidSen, type ClaimPo, type OrderKind, type TypedAmounts } from '../../lib/claimPos';
import { ClaimSection, RowHelp } from './FormLayout';

const notRead = (kind: OrderKind) => `The ${ORDER_WORD[kind].many} could not be read. Try again.`;

/** The POs one Claim to me pays (chew, 16 Dec 2026): ticked on the purchase order list, or added on the form. Or the
 *  production orders ticked on theirs (finance, 30 Dec 2026). */
export function useClaimPos(ticked: string[], tickedKind: OrderKind = 'po') {
  const [kind, setKind] = useState(tickedKind);
  const [pos, setPos] = useState<ClaimPo[]>([]);
  /* The ones still to read: the ticked ones first, then each one added. They stay here while a read has failed. */
  const [wanted, setWanted] = useState(ticked);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(0);
  const [typed, setTyped] = useState<TypedAmounts>({});

  useEffect(() => {
    if (!wanted.length || error) return;
    let live = true;
    api.get<{ purchaseOrders: ClaimPo[] }>(`/claims/${kind === 'pro' ? 'production' : 'purchase'}-orders?ids=${wanted.join(',')}`)
      .then(({ purchaseOrders }) => {
        if (!live) return;
        if (!purchaseOrders.length) { setError(notRead(kind)); return; }
        setPos(now => [...now, ...purchaseOrders]);
        setNotFound(wanted.length - purchaseOrders.length);
        setWanted([]);
      })
      .catch((e: unknown) => { if (live) setError(errorMessage(e, notRead(kind))); });
    return () => { live = false; };
  }, [wanted, error, kind]);

  return {
    pos, kind, typed, error, notFound,
    /** Whether the claim is for orders at all; with every one removed it is an ordinary claim again. */
    isOpen: pos.length > 0 || wanted.length > 0,
    isLoading: wanted.length > 0 && !error,
    totalSen: totalPaidSen(pos, typed, kind),
    /** Adds a PO. Production orders are only ticked on their list. */
    add: (poId: string) => { if (!pos.length) setKind('po'); if (!pos.some(po => po.id === poId)) setWanted(now => [...now, poId]); },
    remove: (poId: string) => { setPos(now => now.filter(po => po.id !== poId)); setNotFound(0); },
    retry: () => setError(null),
    leaveOut: () => { setWanted([]); setError(null); },
    setPaid: (poId: string, projectId: number | null, sen: number | null) => setTyped(now => ({ ...now, [amountKey(poId, projectId)]: sen })),
    lines: (): ReturnType<typeof linesOnPos> => (wanted.length ? { ok: false, message: `Not every ${ORDER_WORD[kind].one} has been read yet.` } : linesOnPos(pos, typed, kind)),
  };
}
export type ClaimPosState = ReturnType<typeof useClaimPos>;

/** The one PO picked on the form, with its projects and what already pays it; null until it is read. */
export function useOnePo(poId: string): ClaimPo | null {
  const read = useApi<{ purchaseOrders: ClaimPo[] }>(poId ? `/claims/purchase-orders?ids=${poId}` : null);
  return read.data?.purchaseOrders.find(po => po.id === poId) ?? null;
}

function PoRow({ po, claim }: { po: ClaimPo; claim: ClaimPosState }) {
  const note = poNote(po, rm, claim.kind);
  return (
    <li className="flex flex-col gap-2 px-3 py-2.5 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 flex flex-col">
          <span className="text-copy [overflow-wrap:anywhere]"><b>{po.poNumber}</b> {po.supplierName}</span>
          <span className={cx('text-meta', note.isWarning ? 'text-danger' : 'text-muted-ink')}>{note.text}</span>
        </span>
        <Button variant="tertiary" size="sm" aria-label={`Remove ${po.poNumber}`} onClick={() => claim.remove(po.id)}>Remove</Button>
      </div>
      {!isClosed(po, claim.kind) && po.projects.map(project => (
        <div key={project.projectId ?? 'none'} className="grid grid-cols-[minmax(0,1fr)_124px] sm:grid-cols-[minmax(0,1fr)_170px] gap-3 items-center">
          <span className="text-copy [overflow-wrap:anywhere]">{project.label ?? <>No project<span className="block text-meta text-muted-ink">Your department's own cost</span></>}</span>
          <MoneyInput aria-label={`Paid on ${po.poNumber}${project.label ? ` for ${project.label}` : ''}`} valueSen={paidOn(po, project, claim.typed)}
            onChangeSen={sen => claim.setPaid(po.id, project.projectId, sen)} />
        </div>
      ))}
    </li>
  );
}

/** Each PO with what was paid for each of its projects; what is left on it to start with. */
export function ClaimPos({ claim }: { claim: ClaimPosState }) {
  const [search, setSearch] = useState('');
  const typed = search.trim();
  const word = ORDER_WORD[claim.kind];
  const found = useApi<{ purchaseOrders: { id: string; poNumber: string; totalSen: number }[] }>(typed.length >= 2 ? `/claims/purchase-orders?q=${encodeURIComponent(typed)}` : null);
  const options = (found.data?.purchaseOrders ?? []).filter(po => !claim.pos.some(on => on.id === po.id)).map(po => ({ value: po.id, label: `${po.poNumber} · ${rm(po.totalSen)}` }));
  return (
    <ClaimSection title={claim.kind === 'pro' ? 'Production orders' : 'Purchase orders'} hint="One claim for all of them: check what you paid on each">
      {claim.error && <StaleBanner message={claim.error} onRetry={claim.retry} />}
      {claim.error && claim.pos.length > 0 && <div><Button variant="tertiary" size="sm" onClick={claim.leaveOut}>Go on without it</Button></div>}
      {claim.notFound > 0 && <RowHelp>{claim.notFound === 1 ? `1 ${word.one} was not found and is` : `${claim.notFound} ${word.many} were not found and are`} left out.</RowHelp>}
      {claim.isLoading && !claim.pos.length && <RowsSkeleton rows={3} cols={2} header={false} />}
      {claim.pos.length > 0 && (
        <ul className="m-0 p-0 list-none rounded-control border border-solid border-line-soft">
          {claim.pos.map(po => <PoRow key={po.id} po={po} claim={claim} />)}
          <li className="flex items-baseline justify-between gap-3 px-3 py-2.5 [border-top:1px_solid_var(--color-line)] text-copy font-semibold">
            <span>Total of {claim.pos.length === 1 ? `1 ${word.one}` : `${claim.pos.length} ${word.many}`}</span>
            <span className="tabular-nums">{rm(claim.totalSen)}</span>
          </li>
        </ul>
      )}
      {claim.pos.some(po => po.projects.some(p => p.projectId == null)) && (
        <RowHelp>A {word.one} with no project counts as your department's own cost. If it was for a project, choose the project on the {word.one} first.</RowHelp>
      )}
      {claim.kind === 'pro' && <RowHelp>To add another, tick it on the Production orders list.</RowHelp>}
      {claim.kind === 'po' && !claim.isLoading && !claim.error && claim.pos.length < MAX_CLAIM_POS && (
        <ComboSelect key={claim.pos.length} label="Add another purchase order" value="" placeholder="Type a PO number" options={options} onQueryChange={setSearch}
          onChange={id => { if (id) claim.add(id); }} />
      )}
    </ClaimSection>
  );
}
