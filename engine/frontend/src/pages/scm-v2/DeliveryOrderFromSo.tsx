import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { writeScmHandoff } from '../../lib/scmHandoffStorage';
import { readConvertScope, UnrecognisedScopeNotice } from '../../lib/convertScope';
import { ArrowRight, X, CheckSquare, Square } from 'lucide-react';
import { Button } from '@2990s/design-system';
import { VariantDescription } from '../../vendor/scm/components/VariantDescription';
import { useDeliverableSoLinesForDocs, useDeliverableSoLinesPaged, type DeliverableSoLine } from '../../vendor/scm/lib/delivery-order-queries';
import { DataGridCompat, type GridColumn } from '../../components/DataGridCompat';
import { ActionResultDialog } from '../../vendor/scm/components/ActionResultDialog';
import { ItemGroupPill } from '../../vendor/scm/lib/category-badges';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';
import { soRefOfCamelStamp } from '../../lib/so-ref-search';
import { lineDiscountShare } from '../../vendor/shared/line-discount-share';
import { fmtMoneySen, fmtQty } from '@2990s/shared';
import { SoLineStatusCell, soLineStatusText, useSoLineStatus } from './SoLineStatus';

const pickDiscount = (r: DeliverableSoLine, pickQty: number): number =>
  lineDiscountShare(r.discountSen, r.qty, r.qty - r.remaining, pickQty);

const ICON = { size: 16, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number, currency = 'MYR'): string => fmtMoneySen(centi, currency);

const STORAGE_KEY = 'pr-g.do-from-so-lines.layout.v1';

const QTY_INPUT: CSSProperties = {
  height: 28,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-sm)',
  padding: '0 8px',
  fontSize: 'var(--fs-12)',
  background: 'var(--c-paper)',
  color: 'var(--c-ink)',
};

const custKey = (l: DeliverableSoLine): string =>
  (l.debtorCode && l.debtorCode.trim())
    ? `code:${l.debtorCode.trim().toUpperCase()}`
    : `name:${(l.debtorName ?? '').trim().toUpperCase()}`;

type Pick = { picked: boolean; qty: number };

export const DeliveryOrderFromSo = () => {
  const navigate = useNavigate();

  const [searchParams] = useSearchParams();
  const scope = useMemo(
    () => readConvertScope('soToDo', searchParams, []),
    [searchParams],
  );

  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [dialog, setDialog] = useState<{ title: string; body: string } | null>(null);

  const scopedDocs = useMemo(() => [...scope.keys], [scope.keys]);
  const scoped = scopedDocs.length > 0;
  const [searchText, setSearchText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setQ(searchText.trim()), 300);
    return () => clearTimeout(t);
  }, [searchText]);
  const scopedQ = useDeliverableSoLinesForDocs(scopedDocs);
  const pagedQ = useDeliverableSoLinesPaged(q, { enabled: !scoped });
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = pagedQ;
  const linesQ = scoped
    ? { isLoading: scopedQ.isLoading, isError: scopedQ.isError, isFetching: scopedQ.isFetching }
    : { isLoading: pagedQ.isLoading, isError: pagedQ.isError, isFetching: pagedQ.isFetching };

  const rowCache = useRef(new Map<string, DeliverableSoLine>());
  const { allRows, rowById } = useMemo(() => {
    const src = scoped ? (scopedQ.data ?? []) : (pagedQ.data?.pages ?? []).flatMap((p) => p.lines);
    const seen = new Set<string>();
    const out: DeliverableSoLine[] = [];
    for (const r of src) {
      if (seen.has(r.soItemId)) continue;
      seen.add(r.soItemId);
      out.push(r);
      rowCache.current.set(r.soItemId, r);
    }
    return { allRows: out, rowById: new Map(rowCache.current) };
  }, [scoped, scopedQ.data, pagedQ.data]);
  const rows = allRows;

  const docCustKey = useMemo(() => {
    const m = new Map<string, { key: string; label: string }>();
    for (const r of rowById.values()) {
      if (m.has(r.docNo)) continue;
      const code = (r.debtorCode ?? '').trim();
      const name = (r.debtorName ?? '').trim();
      if (!code && !name) continue;
      m.set(r.docNo, { key: custKey(r), label: name || code });
    }
    return m;
  }, [rowById]);

  const keyOf = (r: DeliverableSoLine): string => docCustKey.get(r.docNo)?.key ?? custKey(r);
  const labelOf = (r: DeliverableSoLine): string =>
    docCustKey.get(r.docNo)?.label ?? r.debtorName ?? r.debtorCode ?? '(none)';

  const lockedCustomer = useMemo(() => {
    for (const [id, v] of Object.entries(picks)) {
      if (!v.picked) continue;
      const r = rowById.get(id);
      if (r) return keyOf(r);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyOf derives from docCustKey, listed
  }, [picks, rowById, docCustKey]);

  const lockedCustomerName = useMemo(() => {
    for (const [id, v] of Object.entries(picks)) {
      if (!v.picked) continue;
      const r = rowById.get(id);
      if (r) return labelOf(r);
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelOf derives from docCustKey, listed
  }, [picks, rowById, docCustKey]);

  const isRowLocked = (r: DeliverableSoLine): boolean =>
    Boolean(lockedCustomer && keyOf(r) !== lockedCustomer && !picks[r.soItemId]?.picked);

  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current) return;
    if (scope.keys.size === 0) return;
    if (linesQ.isLoading) return;
    prefilled.current = true;
    const mine = rows.filter((r) => r.remaining > 0 && !r.notReady);
    const first = mine[0];
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- mine[0] is typed non-optional without noUncheckedIndexedAccess; an empty scope match is real
    if (!first) return;
    const lockTo = keyOf(first);
    setPicks(() => {
      const next: Record<string, Pick> = {};
      for (const l of mine) {
        if (keyOf(l) !== lockTo) continue;
        next[l.soItemId] = { picked: true, qty: l.remaining };
      }
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyOf derives from docCustKey, listed
  }, [rows, linesQ.isLoading, scope.keys, docCustKey]);

  const togglePick = (r: DeliverableSoLine) => {
    if (isRowLocked(r)) return;
    const turningOn = !picks[r.soItemId]?.picked;
    setPicks((s) => ({
      ...s,
      [r.soItemId]: turningOn
        ? { picked: true, qty: s[r.soItemId]?.qty || r.remaining }
        : { picked: false, qty: 0 },
    }));
  };

  const setQty = (r: DeliverableSoLine, qty: number) => {
    if (isRowLocked(r)) return;
    setPicks((s) => ({ ...s, [r.soItemId]: { picked: true, qty } }));
  };

  const [visibleRows, setVisibleRows] = useState<DeliverableSoLine[]>([]);

  const selectableVisibleKeys = useMemo(
    () => visibleRows.filter((r) => !isRowLocked(r)).map((r) => r.soItemId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isRowLocked derives from picks/lockedCustomer, both listed
    [visibleRows, picks, lockedCustomer],
  );

  const toggleKeys = (keys: string[], allSelected: boolean) => {
    setPicks((s) => {
      const next = { ...s };
      if (allSelected) {
        for (const k of keys) next[k] = { picked: false, qty: 0 };
        return next;
      }
      const firstVisible = keys.map((k) => rowById.get(k)).find((r): r is DeliverableSoLine => Boolean(r));
      const key = lockedCustomer ?? (firstVisible ? keyOf(firstVisible) : null);
      if (!key) return next;
      for (const k of keys) {
        const r = rowById.get(k);
        if (r && keyOf(r) === key) next[k] = { picked: true, qty: r.remaining };
      }
      return next;
    });
  };

  const selectAll = () => toggleKeys(selectableVisibleKeys, false);
  const clearAll = () => setPicks({});

  const picked = Object.entries(picks).filter(([, v]) => v.picked && v.qty > 0);
  const pickedCount = picked.length;

  const pickedKeys = useMemo(
    () => new Set(Object.entries(picks).filter(([, v]) => v.picked && v.qty > 0).map(([id]) => id)),
    [picks],
  );

  const lineStatus = useSoLineStatus(allRows.map((r) => r.soItemId));
  const columns = useMemo<GridColumn<DeliverableSoLine>[]>(() => [
    {
      key: 'docNo', label: 'SO No', width: 140, sortable: true, groupable: true,
      accessor: (r) => <span className={styles.codeCell}>{r.docNo}</span>,
      searchValue: (r) => r.docNo,
      groupValue: (r) => r.docNo,
    },
    {
      key: 'soRef', label: 'Ref No.', width: 150, sortable: true,
      accessor: (r) => soRefOfCamelStamp(r) || '—',
      searchValue: (r) => soRefOfCamelStamp(r),
      sortFn: (a, b) => soRefOfCamelStamp(a).localeCompare(soRefOfCamelStamp(b)),
    },
    {
      key: 'debtorName', label: 'Customer', width: 200, sortable: true, groupable: true,
      accessor: (r) => r.debtorName ?? '—',
      searchValue: (r) => r.debtorName ?? '',
      groupValue: (r) => r.debtorName ?? '(none)',
    },
    {
      key: 'itemGroup', label: 'Category', width: 110, sortable: true, groupable: true,
      accessor: (r) => <ItemGroupPill group={r.itemGroup} />,
      searchValue: (r) => r.itemGroup ?? '',
      groupValue: (r) => (r.itemGroup ?? '(none)').toUpperCase(),
    },
    {
      key: 'itemCode', label: 'Item Code', width: 130, sortable: true,
      accessor: (r) => <span style={{ fontWeight: 600 }}>{r.itemCode}</span>,
      searchValue: (r) => r.itemCode ?? '',
    },
    {
      key: 'description', label: 'Description', width: 260, sortable: true,
      accessor: (r) => (
        <VariantDescription
          itemCode={r.itemCode}
          itemGroup={r.itemGroup}
          variants={r.variants}
          description={r.description}
          mutedClassName={styles.muted}
        />
      ),
      searchValue: (r) => `${r.description ?? ''} ${r.description2 ?? ''}`.trim(),
    },
    {
      key: 'lineStatus', label: 'Stock & orders', width: 320, sortable: false,
      accessor: (r) => <SoLineStatusCell s={lineStatus[r.soItemId]} />,
      searchValue: (r) => soLineStatusText(lineStatus[r.soItemId]),
      exportValue: (r) => soLineStatusText(lineStatus[r.soItemId]),
    },
    {
      key: 'qty', label: 'SO Qty', width: 70, align: 'right', sortable: true,
      accessor: (r) => fmtQty(r.qty),
      sortFn: (a, b) => a.qty - b.qty,
    },
    {
      key: 'delivered', label: 'Delivered', width: 80, align: 'right', sortable: true,
      accessor: (r) => <span className={styles.muted}>{r.delivered}</span>,
      sortFn: (a, b) => a.delivered - b.delivered,
    },
    {
      key: 'remaining', label: 'Remaining', width: 80, align: 'right', sortable: true,
      accessor: (r) => <span style={{ fontWeight: 700, color: 'var(--c-burnt)' }}>{fmtQty(r.remaining)}</span>,
      sortFn: (a, b) => a.remaining - b.remaining,
    },
    {
      key: 'pickQty', label: 'Qty to Deliver', width: 110, align: 'right', sortable: false, groupable: false,
      accessor: (r) => {
        const p = picks[r.soItemId];
        const on = Boolean(p?.picked);
        const locked = isRowLocked(r);
        return (
          <input
            type="number"
            min={0}
            max={r.remaining}
            value={on ? p!.qty : ''}
            placeholder={String(r.remaining)}
            disabled={locked}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) =>
              setQty(r, Math.min(r.remaining, Math.max(0, Number(e.target.value) || 0)))}
            style={{ ...QTY_INPUT, width: 76, textAlign: 'right', ...(locked ? { cursor: 'not-allowed', background: 'var(--c-cream)' } : null) }}
          />
        );
      },
    },
    {
      key: 'lineValue', label: 'Line Value', width: 130, align: 'right', sortable: true,
      accessor: (r) => {
        const p = picks[r.soItemId];
        const pickQty = p?.picked ? p.qty : r.remaining;
        return (
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--fs-12)' }}>
            {fmtRm(pickQty * r.unitPriceSen - pickDiscount(r, pickQty))}
          </span>
        );
      },
      exportValue: (r) => {
        const q = Object.hasOwn(picks, r.soItemId) && picks[r.soItemId].picked ? picks[r.soItemId].qty : r.remaining;
        return (q * r.unitPriceSen - pickDiscount(r, q)) / 100;
      },
      exportFormat: 'money',
      sortFn: (a, b) => a.remaining * a.unitPriceSen - b.remaining * b.unitPriceSen,
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- column accessors derive from the pick/qty state already in deps; listing the helpers would only rebuild the columns for no behavioural change
  ], [picks, lockedCustomer, lineStatus]);

  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const pageCount = pagedQ.data?.pages.length ?? 0;
  const nextPageFailed = pagedQ.isFetchNextPageError;
  useEffect(() => {
    const el = loadMoreRef.current;
    if (scoped || !el || !hasNextPage || isFetchingNextPage || nextPageFailed) return;
    const box = el.previousElementSibling?.querySelector<HTMLElement>('.dt-table .thin-scroll') ?? null;
    const boxAtEnd = (): boolean => !box || box.scrollHeight <= box.clientHeight + 1
      || box.scrollTop + box.clientHeight >= box.scrollHeight - 400;
    let lineInView = typeof IntersectionObserver === 'undefined';
    let asked = false;
    const maybeLoad = (): void => {
      if (asked || !lineInView || !boxAtEnd()) return;
      asked = true;
      void fetchNextPage();
    };
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      lineInView = entries.some((e) => e.isIntersecting);
      maybeLoad();
    }, { rootMargin: '400px 0px' });
    io?.observe(el);
    box?.addEventListener('scroll', maybeLoad, { passive: true });
    return () => { io?.disconnect(); box?.removeEventListener('scroll', maybeLoad); };
  }, [scoped, pageCount, hasNextPage, isFetchingNextPage, nextPageFailed, fetchNextPage]);

  const onContinue = () => {
    if (pickedCount === 0) {
      setDialog({ title: 'Nothing picked', body: 'Tick at least one Sales Order line to deliver first.' });
      return;
    }
    const stash = picked
      .map(([soItemId, v]) => {
        const r = rowById.get(soItemId);
        if (!r) return null;
        return {
          soItemId,
          docNo: r.docNo,
          itemCode: r.itemCode,
          itemGroup: r.itemGroup ?? 'others',
          description: r.description ?? '',
          uom: r.uom ?? 'UNIT',
          qty: v.qty,
          unitPriceSen: r.unitPriceSen,
          discountSen: pickDiscount(r, v.qty),
          unitCostSen: r.unitCostSen,
          variants: r.variants ?? {},
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    if (stash.length === 0) {
      setDialog({ title: 'Nothing picked', body: 'Tick at least one Sales Order line to deliver first.' });
      return;
    }
    const firstDocNo = stash.map((s) => s.docNo).sort()[0] ?? '';
    if (!writeScmHandoff('doFromSoPicks', stash)) {
      setDialog({ title: 'Unable to continue', body: 'This browser could not safely store your picked lines. Your selection is still here; free some browser storage and try again.' });
      return;
    }
    navigate(`/scm/delivery-orders/new?fromSo=${encodeURIComponent(firstDocNo)}&fromPicks=1`);
  };

  const toolbar = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
      <Button variant="ghost" size="sm" onClick={selectAll} disabled={rows.length === 0}>
        <CheckSquare {...ICON} /> Select all
      </Button>
      <Button variant="ghost" size="sm" onClick={clearAll} disabled={pickedCount === 0}>
        <Square {...ICON} /> Clear all
      </Button>
      {!scoped && (
        <input
          type="search"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder="Search SO, customer, ref, item…"
          aria-label="Search deliverable SO lines"
          style={{ ...QTY_INPUT, width: 260 }}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader back
        eyebrow="Supply Chain"
        title="Pick sales order lines to deliver"
        actions={
          <>
            <div className={styles.actions}>
              <Button variant="ghost" size="md" onClick={() => navigate('/scm/delivery-orders')}>
                <X {...ICON} /> Cancel
              </Button>
              <Button
                variant="primary" size="md"
                onClick={() => onContinue()}
                disabled={pickedCount === 0}
                title="Carry the picked Sales Order lines into a new Delivery Order to review"
              >
                <ArrowRight {...ICON} />
                {pickedCount === 0
                  ? 'Pick at least 1 line'
                  : `Continue with ${pickedCount} line${pickedCount === 1 ? '' : 's'}`}
              </Button>
            </div>
          </>
        }
      />
      <p style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
        Pick the Sales Order lines you want to deliver and set the quantity for each. A line can be
        delivered in parts across several Delivery Orders — only the remaining (not-yet-delivered)
        quantity is shown. Continue carries the picked lines into a new Delivery Order form for you to
        review — nothing ships and no stock is deducted until you click Create on that screen.
      </p>
      <UnrecognisedScopeNotice unknown={scope.unknown} />
      {scope.keys.size > 0 && (
        <p style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
          Showing the deliverable lines of{' '}
          <strong>
            {scope.keys.size === 1 ? [...scope.keys][0] : `${scope.keys.size} Sales Orders`}
          </strong>{' '}
          only.{' '}
          <Link to="/scm/delivery-orders/from-so" style={{ color: 'var(--c-burnt)', textDecoration: 'underline' }}>
            Show all Sales Orders
          </Link>
        </p>
      )}
      {lockedCustomerName && (
        <p style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
          One customer per Delivery Order — locked to <strong>{lockedCustomerName}</strong>. Other
          customers' lines are greyed out; clear picks to switch.
        </p>
      )}

      <DataGridCompat<DeliverableSoLine>
        rows={rows}
        columns={columns}
        storageKey={STORAGE_KEY}
        rowKey={(r) => r.soItemId}
        hideSearch={!scoped}
        searchPlaceholder="Search SO, customer, item…"
        onRowClick={(r) => togglePick(r)}
        onFilteredRowsChange={setVisibleRows}
        selectable={{
          selectedKeys: pickedKeys,
          onToggle: (key) => { const r = rowById.get(key); if (r) togglePick(r); },
          onToggleAll: toggleKeys,
          isDisabled: (key) => { const r = rowById.get(key); return r ? isRowLocked(r) : false; },
        }}
        rowStyle={(r) => isRowLocked(r)
          ? { opacity: 0.45, background: 'var(--c-cream)', cursor: 'not-allowed' }
          : undefined}
        toolbar={toolbar}
        groupBanner={false}
        isLoading={linesQ.isLoading}
        emptyMessage={linesQ.isError
          ? "We couldn't load the outstanding lines, so this list is incomplete. That is not the same as there being none left — please refresh and try again."
          : !scoped && (hasNextPage || linesQ.isFetching)
            ? 'No deliverable line in the part of the list read so far. More is still loading below.'
            : !scoped && q
              ? 'No deliverable Sales Order line matches this search. That is not the same as there being none left: clear the search to see the full list.'
              : "This search came back with no deliverable Sales Order lines. That is not the same as everything having been delivered — the list only covers the company you are working in, and lines it cannot see look identical to lines that are done. Open the sales order and check its balance before treating this as nothing left to deliver."}
      />

      {!scoped && (
        <div
          ref={loadMoreRef}
          style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', padding: 'var(--space-2) 0', fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}
        >
          {!linesQ.isLoading && (
            <span>{`Showing ${visibleRows.length} line${visibleRows.length === 1 ? '' : 's'}${hasNextPage ? ' · scroll down for more' : ''}`}</span>
          )}
          {pagedQ.isFetchNextPageError && (
            <span style={{ color: 'var(--c-festive-b, var(--c-festive-b))' }}>The next lines could not be loaded.</span>
          )}
          {hasNextPage && (
            <Button variant="ghost" size="sm" onClick={() => { void fetchNextPage(); }} disabled={isFetchingNextPage}>
              {isFetchingNextPage ? 'Loading…' : pagedQ.isFetchNextPageError ? 'Try again' : 'Load more'}
            </Button>
          )}
        </div>
      )}

      {dialog && (
        <ActionResultDialog
          title={dialog.title}
          body={dialog.body}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
};
