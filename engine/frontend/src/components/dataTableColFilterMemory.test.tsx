import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import {
  primeInVisitColFilters,
  resetInVisitColFilters,
  useInVisitColFilters,
  type ColFilters,
} from "./dataTableColFilterMemory";

afterEach(() => {
  cleanup();
  resetInVisitColFilters();
});

type Api = { value: ColFilters; set: (v: ColFilters) => void };
let api: Api;

function Probe({ idKey }: { idKey: string }) {
  const [value, set] = useInVisitColFilters(idKey);
  api = { value, set };
  return <span data-testid="v">{JSON.stringify(value)}</span>;
}

describe("useInVisitColFilters", () => {
  it("is empty on a fresh mount when the store is empty", () => {
    const { getByTestId } = render(<Probe idKey="k1" />);
    expect(getByTestId("v").textContent).toBe("{}");
  });

  it("reads a value the store was primed with (a funnel set earlier this visit)", () => {
    primeInVisitColFilters("k2", { status: ["Open"] });
    const { getByTestId } = render(<Probe idKey="k2" />);
    expect(getByTestId("v").textContent).toBe(JSON.stringify({ status: ["Open"] }));
  });

  it("keeps a set value across an unmount/remount, and drops it on reset", () => {
    const first = render(<Probe idKey="k3" />);
    act(() => api.set({ status: ["Open"] }));
    expect(first.getByTestId("v").textContent).toBe(JSON.stringify({ status: ["Open"] }));
    first.unmount();

    const second = render(<Probe idKey="k3" />);
    expect(second.getByTestId("v").textContent).toBe(JSON.stringify({ status: ["Open"] }));
    second.unmount();

    resetInVisitColFilters();
    const third = render(<Probe idKey="k3" />);
    expect(third.getByTestId("v").textContent).toBe("{}");
  });

  it("drops the bucket when the funnel is cleared to empty", () => {
    primeInVisitColFilters("k4", { status: ["Open"] });
    const { getByTestId, unmount } = render(<Probe idKey="k4" />);
    act(() => api.set({}));
    expect(getByTestId("v").textContent).toBe("{}");
    unmount();
    const again = render(<Probe idKey="k4" />);
    expect(again.getByTestId("v").textContent).toBe("{}");
  });

  it("re-reads the new bucket when the idKey moves (company resolves after mount)", () => {
    primeInVisitColFilters("c1:k5", { status: ["Closed"] });
    const view = render(<Probe idKey="k5" />);
    expect(view.getByTestId("v").textContent).toBe("{}");
    view.rerender(<Probe idKey="c1:k5" />);
    expect(view.getByTestId("v").textContent).toBe(JSON.stringify({ status: ["Closed"] }));
  });
});
