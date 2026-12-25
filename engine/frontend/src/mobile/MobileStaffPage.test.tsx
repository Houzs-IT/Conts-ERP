import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

let page: ReactNode = <div>the computer page</div>;
vi.mock("../App", () => ({ StaffRoutes: () => page }));
vi.mock("../components/PullToRefresh", () => ({
  PullToRefresh: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PullToRefreshGuardProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { PageHeader } from "../components/Layout";
import { MobileStaffPage } from "./MobileStaffPage";

describe("MobileStaffPage", () => {
  it("frames the computer page under its menu name with a way back", () => {
    const onBack = vi.fn();
    render(<MobileStaffPage title="MRP" onBack={onBack} />);
    expect(screen.getByText("the computer page")).toBeTruthy();
    expect(screen.getByText("MRP")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Back/ }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("writes the page's title once, with one Back", () => {
    page = <PageHeader title="Delivery zones" eyebrow="Delivery" back="/scm" />;
    render(
      <MemoryRouter>
        <MobileStaffPage title="Zones" onBack={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText("Delivery zones")).toHaveLength(1);
    expect(screen.queryByText("Zones")).toBeNull();
    expect(screen.queryByText("Delivery")).toBeNull();
    expect(screen.getAllByRole("button", { name: /Back/ })).toHaveLength(1);
  });
});
