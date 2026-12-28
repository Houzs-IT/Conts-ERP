import { customerRefOf } from '../../lib/customer-ref';
import { useCallback, useMemo } from 'react';
import { useOpenDocInTab } from '../../lib/openDocInTab';
import { useAuth } from '../../auth/AuthContext';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { useDocumentFlow, useCandidatePos, type FlowNode } from '../../vendor/scm/lib/flow-queries';
import type { ChainNode, AmendmentChip, PairingKind } from '../../components/scm-v2/DocumentRelationshipMapModal';
import { useDocChoice, type DocChoiceApi } from './doc-choice';

export type SoRelationshipHeader = {
  doc_no: string;
  po_doc_no?: string | null;
  customer_so_no?: string | null;
  ref?: string | null;
};

export function useCustomerPoNotice() {
  const notify = useNotify();
  return useCallback(
    (poRef: string) => {
      void notify({
        title: `Customer PO ${poRef}`.trim(),
        body:
          `${poRef} is the customer's own reference for this order. It is their ` +
          `document, not ours, so there is no file here to open.`,
      });
    },
    [notify],
  );
}

const flowNodesOf = (data: { nodes: FlowNode[] } | undefined, type: FlowNode['type']) =>
  (data?.nodes ?? []).filter((n) => n.type === type);

export function useSoRelationshipMap(salesOrder: SoRelationshipHeader | null): {
  nodes: ChainNode[];
  onNodeClick: (n: ChainNode) => boolean;
  amendments: AmendmentChip[];
  onAmendmentClick: (a: AmendmentChip) => boolean;
  pairing: { kind: PairingKind } | null;
} & DocChoiceApi {
  const notify = useNotify();
  const openDoc = useOpenDocInTab();
  const { choice, openChoice, closeChoice, pickChoice } = useDocChoice();
  const showCustomerPo = useCustomerPoNotice();
  const { can, pageAccess } = useAuth();

  const docNo = salesOrder?.doc_no ?? null;
  const flow = useDocumentFlow('so', docNo);
  const doNodes = useMemo(() => flowNodesOf(flow.data, 'do'), [flow.data]);
  const siNodes = useMemo(() => flowNodesOf(flow.data, 'si'), [flow.data]);
  const grnNodes = useMemo(() => flowNodesOf(flow.data, 'grn'), [flow.data]);
  const poNodes = useMemo(() => flowNodesOf(flow.data, 'po'), [flow.data]);
  const piNodes = useMemo(() => flowNodesOf(flow.data, 'pi'), [flow.data]);

  const amendments: AmendmentChip[] = useMemo(
    () =>
      (flow.data?.amendments ?? []).map((a) => ({
        id: a.id,
        label: `VO ${a.amendmentNo}`,
        status: a.status,
      })),
    [flow.data],
  );
  const onAmendmentClick = useCallback(
    (a: AmendmentChip): boolean => {
      openDoc(`/scm/amendments/${a.id}`);
      return true;
    },
    [openDoc],
  );

  const flowLoaded = !flow.isLoading && flow.data != null;
  const candQ = useCandidatePos(flowLoaded && poNodes.length === 0 ? docNo : null);
  const candidatePos = useMemo(() => candQ.data?.candidates ?? [], [candQ.data]);

  const canOpenGrn = can('scm.access') || pageAccess('scm.procurement.grn') !== 'none';
  const canOpenPo = can('scm.access') || pageAccess('scm.procurement.po') !== 'none';
  const canOpenPi = can('scm.access') || pageAccess('scm.procurement.pi') !== 'none';

  const poRef = customerRefOf(salesOrder);

  const nodes: ChainNode[] = useMemo(() => {
    if (!salesOrder) return [];
    return [
      {
        type: 'Customer PO',
        doc: poRef || 'Not linked',
        meta: poRef ? "Customer's own doc" : '—',
        state: poRef ? 'done' : 'pending',
      },
      {
        type: 'Sales Order',
        doc: salesOrder.doc_no,
        meta: 'This document',
        state: 'current',
      },
      {
        type: 'Delivery Order',
        doc:
          doNodes.length === 0
            ? 'Not created'
            : doNodes.length === 1
              ? doNodes[0]!.label
              : `${doNodes.length} delivery orders`,
        meta:
          doNodes.length === 0
            ? 'After confirmation'
            : doNodes.length === 1
              ? 'Tap to open'
              : 'Tap to view all',
        state: doNodes.length > 0 ? 'done' : 'pending',
      },
      {
        type: 'Sales Invoice',
        doc:
          siNodes.length === 0
            ? 'Not created'
            : siNodes.length === 1
              ? siNodes[0]!.label
              : `${siNodes.length} invoices`,
        meta:
          siNodes.length === 0
            ? 'On completion'
            : siNodes.length === 1
              ? 'Tap to open'
              : 'Tap to view all',
        state: siNodes.length > 0 ? 'done' : 'pending',
      },
      {
        type: 'Purchase Order',
        doc:
          poNodes.length === 1
            ? poNodes[0]!.label
            : poNodes.length > 1
              ? `${poNodes.length} purchase orders`
              : candidatePos.length > 0
                ? 'Not linked'
                : 'Not created',
        meta:
          poNodes.length > 0
            ? !canOpenPo
              ? 'Procurement document'
              : poNodes.length === 1
                ? 'Tap to open'
                : 'Tap to list'
            : candidatePos.length > 0
              ? `${candidatePos.length} candidate${candidatePos.length > 1 ? 's' : ''} — tap`
              : 'On supplier order',
        state: poNodes.length > 0 ? 'done' : 'pending',
        actionable: poNodes.length > 0 || candidatePos.length > 0,
      },
      {
        type: 'GRN',
        doc:
          grnNodes.length === 0
            ? 'Not created'
            : grnNodes.length === 1
              ? grnNodes[0]!.label
              : `${grnNodes.length} GRNs`,
        meta:
          grnNodes.length === 0
            ? 'On supplier delivery'
            : !canOpenGrn
              ? 'Procurement document'
              : grnNodes.length === 1
                ? 'Tap to open'
                : 'Tap to list',
        state: grnNodes.length > 0 ? 'done' : 'pending',
      },
      {
        type: 'Purchase Invoice',
        doc:
          piNodes.length === 0
            ? 'Not created'
            : piNodes.length === 1
              ? piNodes[0]!.label
              : `${piNodes.length} invoices`,
        meta:
          piNodes.length === 0
            ? 'On supplier billing'
            : !canOpenPi
              ? 'Procurement document'
              : piNodes.length === 1
                ? 'Tap to open'
                : 'Tap to list',
        state: piNodes.length > 0 ? 'done' : 'pending',
      },
    ];
  }, [salesOrder, poRef, doNodes, siNodes, grnNodes, poNodes, piNodes, candidatePos, canOpenGrn, canOpenPo, canOpenPi]);

  const onNodeClick = useCallback(
    (n: ChainNode): boolean => {
      if (n.type === 'Delivery Order' && doNodes.length > 0) {
        if (doNodes.length === 1) {
          openDoc(`/scm/delivery-orders/${doNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Delivered on more than one DO',
          intro: 'This order shipped across several Delivery Orders. Pick one to open it.',
          docs: doNodes.map((d) => ({ id: d.id, label: d.label, sub: d.status, to: `/scm/delivery-orders/${d.id}` })),
        });
        return false;
      }
      if (n.type === 'Sales Invoice' && siNodes.length > 0) {
        if (siNodes.length === 1) {
          openDoc(`/scm/sales-invoices/${siNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Billed on more than one invoice',
          intro: 'This order was invoiced across several Sales Invoices. Pick one to open it.',
          docs: siNodes.map((d) => ({ id: d.id, label: d.label, sub: d.status, to: `/scm/sales-invoices/${d.id}` })),
        });
        return false;
      }
      if (n.type === 'Purchase Order' && poNodes.length > 0) {
        if (!canOpenPo) {
          void notify({
            title: 'Purchase Orders are not open to you',
            body:
              `This order is purchased on ${poNodes.map((p) => p.label).join(', ')}. ` +
              `Opening a PO needs Procurement access — ask an admin if you need it.`,
          });
          return false;
        }
        if (poNodes.length === 1) {
          openDoc(`/scm/purchase-orders/${poNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Purchased on more than one PO',
          intro: 'This order is purchased across several Purchase Orders. Pick one to open it.',
          docs: poNodes.map((p) => ({ id: p.id, label: p.label, sub: p.status, to: `/scm/purchase-orders/${p.id}` })),
        });
        return false;
      }
      if (n.type === 'Purchase Order' && candidatePos.length > 0) {
        openChoice({
          title: 'No purchase order linked to this sale',
          intro:
            'This sale predates linked purchasing, so its PO was never recorded against it. '
            + 'By item code, these live purchase orders MIGHT cover it — a GUESS, not a link. '
            + 'Open one to verify before relying on it.',
          docs: candidatePos.map((p) => ({
            id: p.id, label: p.poNumber, sub: p.status, to: `/scm/purchase-orders/${p.id}`,
          })),
        });
        return false;
      }
      if (n.type === 'Purchase Invoice' && piNodes.length > 0) {
        if (!canOpenPi) {
          void notify({
            title: 'Purchase Invoices are not open to you',
            body:
              `The supplier billed this order on ${piNodes.map((p) => p.label).join(', ')}. ` +
              `Opening a PI needs Procurement access — ask an admin if you need it.`,
          });
          return false;
        }
        if (piNodes.length === 1) {
          openDoc(`/scm/purchase-invoices/${piNodes[0]!.id}`);
          return true;
        }
        openChoice({
          title: 'Billed on more than one supplier invoice',
          intro: 'The supplier billed this order across several Purchase Invoices. Pick one to open it.',
          docs: piNodes.map((p) => ({ id: p.id, label: p.label, sub: p.status, to: `/scm/purchase-invoices/${p.id}` })),
        });
        return false;
      }
      if (n.type === 'GRN' && grnNodes.length > 0) {
        if (!canOpenGrn) {
          void notify({
            title: 'Goods Received is not open to you',
            body:
              `This order's goods were received on ${grnNodes.map((g) => g.label).join(', ')}. ` +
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
          intro: "This order's goods arrived across several Goods Received notes. Pick one to open it.",
          docs: grnNodes.map((g) => ({ id: g.id, label: g.label, sub: g.status, to: `/scm/grns/${g.id}` })),
        });
        return false;
      }
      if (n.type === 'Customer PO' && n.state === 'done') {
        showCustomerPo(n.doc);
      }
      return false;
    },
    [openDoc, notify, openChoice, showCustomerPo, salesOrder?.doc_no, doNodes, siNodes, grnNodes, poNodes, piNodes, candidatePos, canOpenGrn, canOpenPo, canOpenPi],
  );

  const pairing = useMemo<{ kind: PairingKind } | null>(
    () => (poNodes.length > 0 ? { kind: 'provenance' } : null),
    [poNodes],
  );

  return { nodes, onNodeClick, amendments, onAmendmentClick, pairing, choice, openChoice, closeChoice, pickChoice };
}
