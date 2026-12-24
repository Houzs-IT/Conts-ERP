export type ReadinessRowInput = {
  isFullyReady: boolean;
  isShipReady: boolean;
  isMainReady: boolean;
  stockRemark: string;
};

export type ReadinessRowFields = {
  stock_status: string | null;
  stock_remark: string | null;
  is_main_ready: boolean | null;
  is_ship_ready: boolean | null;
};

export function readinessRowFields(r: ReadinessRowInput): ReadinessRowFields {
  return {
    stock_status: r.isFullyReady ? 'READY' : 'PENDING',
    stock_remark: r.stockRemark,
    is_main_ready: r.isMainReady,
    is_ship_ready: r.isShipReady,
  };
}

export const NO_STOCK_ROW: ReadinessRowFields = {
  stock_status: null,
  stock_remark: null,
  is_main_ready: null,
  is_ship_ready: null,
};
