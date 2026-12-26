// @vitest-environment jsdom
/* Experience walk W2-33: opening a service case moved it ("auto-advanced when Service Admin opened the case"), and a stage
   picked in "Change to" moved it with no word. Now opening sends nothing, and a move says where the case went, with Undo. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { WorkflowCard } from "./ServiceCases";

afterEach(cleanup);

/* The page is 8,800 lines and cannot be mounted without the whole detail fetch (see AssrOrderPoLine.test.tsx): what must
   hold is that nothing in it marks a case opened. */
const code = readFileSync(resolve(process.cwd(), "src/pages/ServiceCases.tsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const STAGES: Parameters<typeof WorkflowCard>[0]["stages"] = [
  { id: "pending_review", short: "Review", long: "Pending Review", desc: "" },
  { id: "pending_solution", short: "Solution", long: "Pending Solution", desc: "" },
  { id: "under_verification", short: "Verify", long: "Under Verification", desc: "" },
];

describe("opening a service case", () => {
  test("sends nothing that moves it: the page never calls mark-opened", () => {
    expect(code).not.toContain("mark-opened");
  });
});

describe("a stage picked in Change to", () => {
  test("says where the case went, and Undo asks to move it back", () => {
    const onUndo = vi.fn();
    render(<WorkflowCard currentStage="pending_solution" stages={STAGES} transitioning={false} onChange={() => {}} moved="pending_solution" onUndo={onUndo} />);
    // The same word as the Change to list beside it (the short name), never a second name for one stage (W2-32).
    expect(screen.getByRole("status").textContent).toContain("Moved to Solution.");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  test("says nothing when nobody moved it", () => {
    render(<WorkflowCard currentStage="pending_review" stages={STAGES} transitioning={false} onChange={() => {}} />);
    expect(screen.queryByText(/Moved to/)).toBeNull();
  });
});
