import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn(async () => true) }));

import { RenovationSoRooms } from "./RenovationSoRooms";

afterEach(cleanup);

const row = (key: string, room: string) => ({
  key, room, render: (_lineIndex: number, move?: ReactNode) => <div data-testid={`line-${key}`}>{key}{move}</div>,
});

function renderRooms(onRowMove: (key: string, targetKey: string | null, room: string, place: "before" | "after") => void) {
  render(
    <RenovationSoRooms rooms={["Living hall", "Bathroom 1"]} layout={null} onRoomsChange={() => {}} onRowRoom={() => {}} onAddLine={() => {}}
      rows={[row("a", "Living hall"), row("b", "Living hall"), row("c", "Bathroom 1")]} onRowMove={onRowMove} compact />,
  );
}

const dataTransferStub = () => ({ setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "", dropEffect: "" });

test("dragging a line onto another room's line moves it into that room", () => {
  const onRowMove = vi.fn();
  renderRooms(onRowMove);
  const [firstGrip] = screen.getAllByRole("button", { name: "Drag to reorder this line" });
  const target = screen.getByTestId("line-c").closest("[data-room-row]");
  if (!target) throw new Error("target row missing");
  const dataTransfer = dataTransferStub();
  fireEvent.dragStart(firstGrip, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer, clientY: 0 });
  expect(screen.getByText("Drop here")).toBeTruthy();
  fireEvent.drop(target, { dataTransfer, clientY: 0 });
  expect(onRowMove).toHaveBeenCalledWith("a", "c", "Bathroom 1", "after");
});

test("arrow down on the grip moves the line below its neighbour in the same room", () => {
  const onRowMove = vi.fn();
  renderRooms(onRowMove);
  const [firstGrip, secondGrip] = screen.getAllByRole("button", { name: "Drag to reorder this line" });
  fireEvent.keyDown(firstGrip, { key: "ArrowDown" });
  expect(onRowMove).toHaveBeenCalledWith("a", "b", "Living hall", "after");
  fireEvent.keyDown(secondGrip, { key: "ArrowDown" });
  expect(onRowMove).toHaveBeenCalledTimes(1);
});

test("no grip without onRowMove", () => {
  render(
    <RenovationSoRooms rooms={["Living hall"]} layout={null} onRoomsChange={() => {}} onRowRoom={() => {}} onAddLine={() => {}}
      rows={[row("a", "Living hall")]} compact />,
  );
  expect(screen.queryByRole("button", { name: "Drag to reorder this line" })).toBeNull();
});
