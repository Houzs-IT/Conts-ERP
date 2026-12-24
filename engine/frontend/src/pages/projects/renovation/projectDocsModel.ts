export interface ProjectPo {
  id: string; poNumber: string; status: string; poDate: string | null; expectedAt: string | null; totalSen: number;
  supplierName: string | null; categoryGroup: string | null; subCategory: string | null;
  orderedQty: number; receivedQty: number; receipt: "none" | "partial" | "full";
}
export interface ProjectGr { id: string; grnNumber: string; receivedAt: string | null; status: string; totalSen: number; poIds: string[]; atSite: boolean }
export interface ProjectDocRow { id: string; no: string; date: string | null; status: string; amountSen: number | null }
export interface ProjectDo extends ProjectDocRow { soDocNo: string | null; deliveredAt: string | null; podR2Key: string | null; signed: boolean }
export interface ProjectSi extends ProjectDocRow { soDocNo: string | null; deliveryOrderId: string | null }
export interface ProjectReturn extends ProjectDocRow { parentId: string | null }
export interface ProjectDocuments {
  ready: boolean;
  projectId: number;
  quotations?: ProjectDocRow[];
  salesOrders?: Array<ProjectDocRow & { kind: string }>;
  purchaseOrders?: ProjectPo[];
  goodsReceipts?: ProjectGr[];
  deliveryOrders?: ProjectDo[];
  salesInvoices?: ProjectSi[];
  deliveryReturns?: ProjectReturn[];
  purchaseReturns?: ProjectReturn[];
}

export function todayKl(now = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}
