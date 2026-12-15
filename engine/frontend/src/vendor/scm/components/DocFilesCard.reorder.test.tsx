/* The Files card puts the files in print order (finance, 7 Dec 2026): up and down arrows, saved at once; none on a
 * locked document or without a reorder action. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

vi.mock("./ConfirmDialog", () => ({ useConfirm: () => async () => true }));
vi.mock("./NotifyDialog", () => ({ useNotify: () => async () => undefined }));
import { DocFilesCard, type DocFilesCardProps } from "./DocFilesCard";

const file = (id: string, sort: number) => ({ id, file_name: `${id}.pdf`, mime: "application/pdf", size_bytes: 1000, sort_no: sort, created_at: "2026-12-07T00:00:00Z" });
const props = (over: Partial<DocFilesCardProps> = {}): DocFilesCardProps => ({
  files: [file("a", 1), file("b", 2), file("c", 4)], canWrite: true, locked: false, closed: false, lockedNote: "", emptyNote: "", removeBody: "",
  attachAriaLabel: "Attach", uploading: false, removing: false, onUpload: async () => undefined, onRemove: async () => undefined,
  openUrl: async () => ({ url: "" }), ...over,
});
const names = () => screen.getAllByText(/^[abc]\.pdf$/).map((n) => n.textContent);

describe("reordering the files", () => {
  test("down moves a file later, up earlier; each move saves the whole order; numbers run 1, 2, 3", async () => {
    const onReorder = vi.fn(async () => undefined);
    render(<DocFilesCard {...props({ onReorder })} />);
    expect(screen.getByText("3")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Move a.pdf down"));
    expect(names()).toEqual(["b.pdf", "a.pdf", "c.pdf"]);
    expect(onReorder).toHaveBeenLastCalledWith(["b", "a", "c"]);
    fireEvent.click(screen.getByLabelText("Move c.pdf up"));
    await waitFor(() => expect(onReorder).toHaveBeenLastCalledWith(["b", "c", "a"]));
    expect((screen.getByLabelText("Move b.pdf up") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Move a.pdf down") as HTMLButtonElement).disabled).toBe(true);
  });
  test("a refused save puts the order back", async () => {
    render(<DocFilesCard {...props({ onReorder: async () => { throw new Error("stale"); } })} />);
    fireEvent.click(screen.getByLabelText("Move a.pdf down"));
    await waitFor(() => expect(names()).toEqual(["a.pdf", "b.pdf", "c.pdf"]));
  });
  test("no arrows on a locked document, or with no reorder action", () => {
    const { unmount } = render(<DocFilesCard {...props({ onReorder: async () => undefined, locked: true })} />);
    expect(screen.queryByLabelText("Move a.pdf down")).toBeNull();
    unmount();
    render(<DocFilesCard {...props()} />);
    expect(screen.queryByLabelText("Move a.pdf down")).toBeNull();
  });
});
