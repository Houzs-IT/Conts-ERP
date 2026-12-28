import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Trash2 } from "lucide-react";
import { RowActionsMenu } from "./RowActionsMenu";

const ITEMS = [{ icon: Trash2, label: "Remove", onClick: () => {}, danger: true }];

function renderAt(clipLeft: number, triggerRight: number) {
  render(
    <div style={{ overflowX: "hidden" }} data-testid="clipper">
      <RowActionsMenu items={ITEMS} />
    </div>,
  );
  const clipper = screen.getByTestId("clipper");
  vi.spyOn(clipper, "getBoundingClientRect").mockReturnValue({
    left: clipLeft, right: 1200, top: 0, bottom: 40, width: 1200 - clipLeft, height: 40, x: clipLeft, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  const wrap = clipper.firstElementChild as HTMLElement;
  vi.spyOn(wrap, "getBoundingClientRect").mockReturnValue({
    left: triggerRight - 28, right: triggerRight, top: 0, bottom: 28, width: 28, height: 28,
    x: triggerRight - 28, y: 0, toJSON: () => ({}),
  } as DOMRect);
  return screen.getByRole("button", { name: /row actions/i });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RowActionsMenu", () => {
  it("flips to open RIGHTWARD when the clipping ancestor would cut the panel", async () => {
    const trigger = renderAt(270, 354);
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu");
    await waitFor(() => expect(menu.getAttribute("data-flipped")).toBe("right"));
    expect(menu.className).toContain("left-0");
    expect(menu.className).not.toContain("right-0");
  });

  it("keeps the default right-aligned panel when there IS room", async () => {
    const trigger = renderAt(270, 900);
    fireEvent.click(trigger);

    const menu = await screen.findByRole("menu");
    await waitFor(() => expect(menu.className).toContain("right-0"));
    expect(menu.getAttribute("data-flipped")).toBeNull();
  });

  it("still fires the item's onClick and closes", async () => {
    const onClick = vi.fn();
    render(<RowActionsMenu items={[{ icon: Trash2, label: "Remove", onClick }]} />);
    fireEvent.click(screen.getByRole("button", { name: /row actions/i }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /remove/i }));
    expect(onClick).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });
});
