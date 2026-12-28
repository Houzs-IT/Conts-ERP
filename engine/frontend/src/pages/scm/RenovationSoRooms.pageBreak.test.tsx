import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn(async () => true) }));

import { RenovationSoRooms } from "./RenovationSoRooms";

afterEach(cleanup);

test("each room has a New page box that reports the room it belongs to", () => {
  const onPageBreak = vi.fn();
  render(
    <RenovationSoRooms rooms={["Living hall", "PAINTING"]} layout={null} onRoomsChange={() => {}} onRowRoom={() => {}} onAddLine={() => {}}
      rows={[]} pageBreak={{ isNewPage: (room) => room === "PAINTING", set: onPageBreak }} />,
  );
  expect((screen.getByLabelText("New page in PAINTING") as HTMLInputElement).checked).toBe(true);
  expect((screen.getByLabelText("New page in Living hall") as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByLabelText("New page in Living hall"));
  expect(onPageBreak).toHaveBeenCalledWith("Living hall", true);
});
