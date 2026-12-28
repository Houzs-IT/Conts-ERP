import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { hasAnyScmPageAccess } from "../auth/salesAccess";
import type { AuthUser, AccessLevel } from "../types";

const SD_ACCESS: Record<string, AccessLevel> = {
  "scm.sales": "full",
  "scm.sales.orders": "full",
  "scm.sales.delivery": "view",
  "scm.sales.invoices": "view",
  "scm.sales.returns": "none",
};

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: 1,
      name: "Test Sales Director",
      permissions: [],
      position_name: "Sales Director",
      department_name: "Sales Department",
      page_access: SD_ACCESS,
    },
    can: () => false,
    pageAccess: (k: string) => SD_ACCESS[k] ?? "none",
  }),
}));

const asUser = (over: Partial<AuthUser>): AuthUser =>
  ({ id: 1, permissions: [], page_access: {}, ...over }) as unknown as AuthUser;

afterEach(cleanup);

describe("SCM hub gate — hasAnyScmPageAccess (owner 2026-07-20)", () => {
  it("admits a Sales Director whose position grants scm.sales, with no scm.access", () => {
    expect(hasAnyScmPageAccess(asUser({ page_access: SD_ACCESS }))).toBe(true);
  });

  it("admits the `*` wildcard even with an empty page-access map", () => {
    expect(hasAnyScmPageAccess(asUser({ permissions: ["*"], page_access: {} }))).toBe(true);
  });

  it("denies a caller with no scm.* grant and no wildcard", () => {
    expect(
      hasAnyScmPageAccess(asUser({ page_access: { projects: "view", "scm.sales": "none" } })),
    ).toBe(false);
    expect(hasAnyScmPageAccess(null)).toBe(false);
  });
});

describe("ScmSubgroupHub — a Sales Director sees only their own sales modules", () => {
  it("shows Sales Orders / Delivery Orders / Sales Invoices, hides Delivery Returns", async () => {
    const { ScmSubgroupHub } = await import("./ScmSubgroupHub");
    render(
      <MemoryRouter>
        <ScmSubgroupHub groupId="scm-sales" description="Pick a section." />
      </MemoryRouter>,
    );
    expect(screen.getByText("Sales orders")).toBeTruthy();
    expect(screen.getByText("Delivery orders")).toBeTruthy();
    expect(screen.getByText("Sales invoices")).toBeTruthy();
    expect(screen.queryByText("Delivery Returns")).toBeNull();
  });
});
