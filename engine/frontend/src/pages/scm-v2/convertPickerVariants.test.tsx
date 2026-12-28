import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

const { pcOrderLines, pcReceiveLines } = vi.hoisted(() => ({
  pcOrderLines: vi.fn(),
  pcReceiveLines: vi.fn(),
}));

vi.mock("../../vendor/scm/lib/purchase-consignment-receive-queries", () => ({
  useOutstandingPcOrderLines: pcOrderLines,
}));
vi.mock("../../vendor/scm/lib/purchase-consignment-return-queries", () => ({
  useReturnablePcReceiveLines: pcReceiveLines,
}));

import { PurchaseConsignmentReceiveFromOrder } from "./PurchaseConsignmentReceiveFromOrder";
import { PurchaseConsignmentReturnFromReceive } from "./PurchaseConsignmentReturnFromReceive";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const loaded = (rows: unknown[]) => ({ data: rows, isLoading: false, isError: false });

const SOFA_VARIANTS = {
  fabricCode: "PC151-01",
  colourLabel: "Pearl",
  seatHeight: '24"',
  legHeight: '6"',
};

const lhf = (over: Record<string, unknown> = {}) => ({
  itemCode: "9028-1A(LHF)",
  materialName: "9028 SOFA",
  itemGroup: "sofa",
  description: null,
  variants: SOFA_VARIANTS,
  supplierId: "sup-1",
  supplierName: "HOOKKA INDUSTRIES SDN. BHD.",
  materialKind: "mfg_product",
  supplierSku: null,
  uom: "UNIT",
  unitPriceSen: 0,
  ...over,
});

describe("PC Receive ← PC Order picker", () => {
  it("shows each module's variant summary, not just the shared material name", () => {
    pcOrderLines.mockReturnValue(loaded([
      {
        ...lhf(),
        orderItemId: "oi-1",
        purchaseConsignmentOrderId: "pco-1",
        pcNumber: "HC-PC-2608-001",
        ordered: 2, received: 0, outstanding: 2,
      },
      {
        ...lhf({ itemCode: "9028-1A(RHF)", variants: { ...SOFA_VARIANTS, seatHeight: '28"' } }),
        orderItemId: "oi-2",
        purchaseConsignmentOrderId: "pco-1",
        pcNumber: "HC-PC-2608-001",
        ordered: 1, received: 0, outstanding: 1,
      },
    ]));

    render(
      <MemoryRouter initialEntries={["/scm/purchase-consignment-receive/from-pc-order"]}>
        <PurchaseConsignmentReceiveFromOrder />
      </MemoryRouter>,
    );

    expect(screen.getAllByText("9028 SOFA").length).toBe(2);
    expect(screen.getByText('PC151-01 Pearl / SEAT 24" / LEG 6"')).toBeTruthy();
    expect(screen.getByText('PC151-01 Pearl / SEAT 28" / LEG 6"')).toBeTruthy();
  });
});

describe("PC Return ← PC Receive picker", () => {
  it("shows the received module's variant summary on the row being returned", () => {
    pcReceiveLines.mockReturnValue(loaded([
      {
        ...lhf(),
        receiveItemId: "ri-1",
        pcReceiveId: "pcr-1",
        receiveNumber: "HC-PCR-2608-001",
        accepted: 2, returned: 0, remaining: 2,
      },
    ]));

    render(
      <MemoryRouter initialEntries={["/scm/purchase-consignment-return/from-pc-receive"]}>
        <PurchaseConsignmentReturnFromReceive />
      </MemoryRouter>,
    );

    expect(screen.getByText("9028 SOFA")).toBeTruthy();
    expect(screen.getByText('PC151-01 Pearl / SEAT 24" / LEG 6"')).toBeTruthy();
  });
});
