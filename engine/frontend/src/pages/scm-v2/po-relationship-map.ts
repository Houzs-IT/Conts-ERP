import { useCallback, useMemo } from 'react';
import { useOpenDocInTab } from '../../lib/openDocInTab';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { useDocumentFlow, usePoSoCoverage, floatingSoDocNos, type FlowNode, type FlowEdge } from '../../vendor/scm/lib/flow-queries';
import { parseProvenanceNote } from '../../vendor/shared/transfer-vocabulary';
import type { ChainNode, AmendmentChip, PairingKind } from '../../components/scm-v2/DocumentRelationshipMapModal';
import { useDocChoice, type DocChoiceApi } from './doc-choice';

export type PoRelationshipHeader = {
  id: string;
  po_number: string;
  notes?: string | null;
};

export const parsePoNoteSos = parseProvenanceNote;

const docCell = (labels: string[], plural: string, emptyDoc: string) =>
  labels.length === 0
    ? emptyDoc
    : labels.length === 1
      ? labels[0]!
      : `${labels.length} ${plural}`;

export function buildPoChainNodes(
  header: PoRelationshipHeader,
  soLabels: string[],
  grnNodes: FlowNode[],
  piNodes: FlowNode[],
  prNodes: FlowNode[],
  gates: { canOpenSo: boolean; canOpenGrn: boolean; canOpenPi: boolean; canOpenPr: boolean },
  floatingSos: string[] = [],
): ChainNode[] {
  const gateMeta = (
    nodes: FlowNode[],
    canOpen: boolean,
    emptyMeta: string,
    gatedMeta: string,
  ): string =>
    nodes.length === 0
      ? emptyMeta
      : !canOpen
        ? gatedMeta
        : nodes.length === 1
          ? 'Tap to open'
          : 'Tap to list';
  const floatOnly = floatingSos.filter((d) => !soLabels.includes(d));
  const allSo = [...soLabels, ...floatOnly];
  const purelyFloating = soLabels.length === 0 && floatOnly.length > 0;
  return [
    {
      type: 'Sales Order',
      doc: docCell(allSo, 'sales orders', 'Not linked'),
      meta:
        allSo.length === 0
          ? 'Stock buy — no source SO'
          : !gates.canOpenSo
            ? 'Sales document'
            : purelyFloating
              ? allSo.length === 1
                ? 'Live MRP pairing — tap'
                : 'Live MRP pairings — tap'
              : allSo.length === 1
                ? 'Tap to open'
                : 'Tap to list',
      state: soLabels.length > 0 ? 'done' : 'pending',
      actionable: allSo.length > 0,
      float: purelyFloating,
    },
    {
      type: 'Purchase Order',
      doc: header.po_number,
      meta: 'This document',
      state: 'current',
    },
    {
      type: 'GRN',
      doc: docCell(grnNodes.map((n) => n.label), 'GRNs', 'Not created'),
      meta: gateMeta(grnNodes, gates.canOpenGrn, 'On supplier delivery', 'Procurement document'),
      state: grnNodes.length > 0 ? 'done' : 'pending',
    },
    {
      type: 'Purchase Invoice',
      doc: docCell(piNodes.map((n) => n.label), 'invoices', 'Not created'),
      meta: gateMeta(piNodes, gates.canOpenPi, 'On supplier billing', 'Procurement document'),
      state: piNodes.length > 0 ? 'done' : 'pending',
    },
    {
      type: 'Purchase Return',
      doc: docCell(prNodes.map((n) => n.label), 'returns', 'None'),
      meta: gateMeta(prNodes, gates.canOpenPr, 'If goods are sent back', 'Procurement document'),
      state: prNodes.length > 0 ? 'done' : 'pending',
    },
  ];
}

export function usePoRelationshipMap(header: PoRelationshipHeader | null): {
  nodes: ChainNode[];
  onNodeClick: (n: ChainNode) => boolean;
  amendments: AmendmentChip[];
  onAmendmentClick: (a: AmendmentChip) => boolean;
  pairing: { kind: PairingKind } | null;
} & DocChoiceApi {
  const notify = useNotify();
  const openDoc = useOpenDocInTab();
  const { choice, openChoice, closeChoice, pickChoice } = useDocChoice();
  const { can, pageAccess } = useAuth();

  const poId = header?.id ?? null;
  const flow = useDocumentFlow('po', poId);

  const cov = usePoSoCoverage('po', poId);
  const floatingSos = useMemo(() => floatingSoDocNos(cov.data), [cov.data]);

  const { soNodes, grnNodes, piNodes, prNodes } = useMemo(() => {
    const nodes: FlowNode[] = flow.data?.nodes ?? [];
    const edges: FlowEdge[] = flow.data?.edges ?? [];
    const anchorKey = poId ? `po:${poId}` : '';
    const grnKeys = new Set(
      edges.filter((e) => e.from === anchorKey && e.to.startsWith('grn:')).map((e) => e.to),
    );
    const fromGrn = (type: FlowNode['type']) =>
      nodes.filter((n) => n.type === type && edges.some((e) => grnKeys.has(e.from) && e.to === n.key));
    return {
      soNodes: nodes.filter((n) => n.type === 'so'),
      grnNodes: nodes.filter((n) => grnKeys.has(n.key)),
      piNodes: fromGrn('pi'),
      prNodes: fromGrn('pr'),
    };
  }, [flow.data, poId]);

  const flowLoaded = !flow.isLoading && flow.data != null;
  const noteSos = useMemo(
    () => (flowLoaded && soNodes.length === 0 ? parsePoNoteSos(header?.notes) : []),
    [flowLoaded, soNodes.length, header?.notes],
  );
  const soLabels = useMemo(
    () => (soNodes.length > 0 ? soNodes.map((n) => n.label) : noteSos),
    [soNodes, noteSos],
  );
  const floatOnlySos = useMemo(
    () => floatingSos.filter((d) => !soLabels.includes(d)),
    [floatingSos, soLabels],
  );
  const pairing = useMemo<{ kind: PairingKind } | null>(
    () =>
      floatingSos.length > 0
        ? { kind: 'floating' }
        : soLabels.length > 0
          ? { kind: 'provenance' }
          : null,
    [floatingSos, soLabels],
  );

  const amendments: AmendmentChip[] = useMemo(() => {
    const so = (flow.data?.amendments ?? []).map((a) => ({
      id: `so:${a.id}`,
      label: `VO ${a.amendmentNo}`,
      status: a.status,
    }));
    const po = (flow.data?.poAmendments ?? [])
      .filter((a) => a.poId === poId)
      .map((a) => ({
        id: `po:${a.id}`,
        label: `PO Amendment ${a.amendmentNo}`,
        status: a.status,
      }));
    return [...so, ...po];
  }, [flow.data, poId]);
  const onAmendmentClick = useCallback(
    (a: AmendmentChip): boolean => {
      const [kind, ...rest] = a.id.split(":");
      const realId = rest.join(":");
      openDoc(kind === "so" ? `/scm/amendments/${realId}` : `/scm/po-amendments/${realId}`);
      return true;
    },
    [openDoc],
  );

  /* Route-gate mirrors (same OR-shape as ScmGuard): the SO detail route mounts
     on scm.sales.orders, GRN / PI / PR on their procurement areas — never hand
     the operator a node that navigates straight into <Forbidden>. */
  const canOpenSo = can('scm.access') || pageAccess('scm.sales.orders') !== 'none';
  const canOpenGrn = can('scm.access') || pageAccess('scm.procurement.grn') !== 'none';
  const canOpenPi = can('scm.access') || pageAccess('scm.procurement.pi') !== 'none';
  const canOpenPr = can('scm.access') || pageAccess('scm.procurement.pr') !== 'none';

  const nodes: ChainNode[] = useMemo(
    () =>
      header
        ? buildPoChainNodes(header, soLabels, grnNodes, piNodes, prNodes, {
            canOpenSo,
            canOpenGrn,
            canOpenPi,
            canOpenPr,
          }, floatingSos)
        : [],
    [header, soLabels, grnNodes, piNodes, prNodes, canOpenSo, canOpenGrn, canOpenPi, canOpenPr, floatingSos],
  );

  const onNodeClick = useCallback(
    (n: ChainNode): boolean => {
      if (n.type === 'Sales Order' && (soLabels.length > 0 || floatOnlySos.length > 0)) {
        if (!canOpenSo) {
          void notify({
            title: 'Sales Orders are not open to you',
            body:
              (soLabels.length > 0
                ? `This PO was raised from ${soLabels.join(', ')}. `
                : `MRP currently pairs this PO with ${floatOnlySos.join(', ')} — a live pairing, not a stored link. `) +
              `Opening a Sales Order needs sales access — ask an admin if you need it.`,
          });
          return false;
        }
        const storedRows = soNodes.length > 0
          ? soNodes.map((so) => ({ id: so.id, label: so.label, sub: so.status as string | null }))
          : noteSos.map((doc) => ({ id: doc, label: doc, sub: null as string | null }));
        const floatRows = floatOnlySos.map((doc) => ({
          id: doc, label: `${doc} ~`, sub: 'Live MRP pairing — may change' as string | null,
        }));
        const rows = [...storedRows, ...floatRows];
        if (rows.length === 1) {
          openDoc(`/scm/sales-orders/${encodeURIComponent(rows[0]!.id)}`);
          return true;
        }
        openChoice({
          title: floatRows.length === 0
            ? 'Raised from more than one sales order'
            : 'Paired with more than one sales order',
          intro: floatRows.length === 0
            ? 'This PO covers several Sales Orders. Pick one to open it.'
            : 'Plain rows are stored raise-links; "~" rows are the live MRP pairing and may change on the next view. Pick one to open it.',
          docs: rows.map((d) => ({ ...d, to: `/scm/sales-orders/${encodeURIComponent(d.id)}` })),
        });
        return false;
      }
      if (n.type === 'GRN' && grnNodes.length > 0) {
        if (!canOpenGrn) {
          void notify({
            title: 'Goods Received is not open to you',
            body:
              `This PO's goods were received on ${grnNodes.map((g) => g.label).join(', ')}. ` +
              `Opening a GRN needs Procurement access — ask an admin if you need it.`,
          });
          return false;
        }
        if (grnNodes.length === 1) {
          openDoc(`/scm/grns/${grnNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Received on more than one GRN',
          intro: "This PO's goods arrived across several Goods Received notes. Pick one to open it.",
          docs: grnNodes.map((g) => ({ id: g.id, label: g.label, sub: g.status, to: `/scm/grns/${g.id}` })),
        });
        return false;
      }
      if (n.type === 'Purchase Invoice' && piNodes.length > 0) {
        if (!canOpenPi) {
          void notify({
            title: 'Purchase Invoices are not open to you',
            body:
              `The supplier billed this PO on ${piNodes.map((p) => p.label).join(', ')}. ` +
              `Opening a PI needs Procurement access — ask an admin if you need it.`,
          });
          return false;
        }
        if (piNodes.length === 1) {
          openDoc(`/scm/purchase-invoices/${piNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Billed on more than one invoice',
          intro: 'The supplier billed this PO across several Purchase Invoices. Pick one to open it.',
          docs: piNodes.map((p) => ({ id: p.id, label: p.label, sub: p.status, to: `/scm/purchase-invoices/${p.id}` })),
        });
        return false;
      }
      if (n.type === 'Purchase Return' && prNodes.length > 0) {
        if (!canOpenPr) {
          void notify({
            title: 'Purchase Returns are not open to you',
            body:
              `Goods from this PO were returned on ${prNodes.map((p) => p.label).join(', ')}. ` +
              `Opening a return needs Procurement access — ask an admin if you need it.`,
          });
          return false;
        }
        if (prNodes.length === 1) {
          openDoc(`/scm/purchase-returns/${prNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Returned on more than one document',
          intro: 'Goods from this PO went back on several Purchase Returns. Pick one to open it.',
          docs: prNodes.map((p) => ({ id: p.id, label: p.label, sub: p.status, to: `/scm/purchase-returns/${p.id}` })),
        });
        return false;
      }
      return false;
    },
    [openDoc, notify, openChoice, soLabels, floatOnlySos, soNodes, noteSos, grnNodes, piNodes, prNodes, canOpenSo, canOpenGrn, canOpenPi, canOpenPr],
  );

  return { nodes, onNodeClick, amendments, onAmendmentClick, pairing, choice, openChoice, closeChoice, pickChoice };
}
