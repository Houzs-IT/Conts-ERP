import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { buildModel, LEGACY_WORK_TYPES, type DesignProject } from "./renovationBetaBoard";
import type { BetaBoard, BetaBoardProject, BetaWorkType } from "./renovationBetaBoardApi";
import { BetaCalProgress, type ProgressActions } from "./BetaCalProgress";

const JX = { id: 1, name: "Jia Xin" };

function project(over: Partial<BetaBoardProject> & { id: number }): BetaBoardProject {
  return {
    code: null, name: `Aster ${over.id}`, building: "Aster", unitNo: `A${over.id}`, customerName: "Mr Aiden", salesName: null, createdOn: null, handoverOn: null,
    lead: JX, person3d: null, person2d: null, sitePic: null, measuredOn: null,
    start3dOn: null, start2dOn: null, poDoneOn: null, files: [], notes: [], reviews: [], appointments: [], payment: { state: "ok", label: "1st payment" },
    ...over,
  };
}

const SECOND_PAYMENT: BetaWorkType = { id: -99, code: "payment_2", label: "2nd payment", rule: "booking", bookable: false, inDesign: true, sortOrder: 40, active: true, system: true };

function board(projects: BetaBoardProject[]): BetaBoard {
  return {
    today: "2026-10-23", mePersonId: 1, settings: { design3dDays: 10, design2dDays: 12, amendmentDays: 3 },
    people: [{ ...JX, roles: [] }], projects, events: [], workTypes: [...LEGACY_WORK_TYPES, SECOND_PAYMENT],
  };
}

const bookedMeasure = project({
  id: 21,
  appointments: [{ kind: "site_measure", onDate: "2026-10-30", atTime: "10:00:00", personId: 1, withText: "Client", doneAt: null }],
});
const model = buildModel(board([project({ id: 20 }), bookedMeasure]));
function projectOf(projectId: number): DesignProject {
  const found = model.byId.get(projectId);
  if (!found) throw new Error(`no project ${projectId}`);
  return found;
}
const overrideModel = buildModel({ ...board([project({ id: 20 })]), canOverrideDesign: true });
const overridable = overrideModel.byId.get(20);
const unbooked = projectOf(20);
const booked = projectOf(21);

const onBook = vi.fn();
const onStart = vi.fn();
const onSkip = vi.fn();
let actions: ProgressActions;

function Where(): null {
  const location = useLocation();
  document.body.dataset.path = location.pathname;
  return null;
}

function renderProgress(canWrite = true, withSkip = false, progressModel = model): void {
  actions = { canWrite, busy: false, onBook, onStart, ...(withSkip ? { onSkip } : {}) };
  render(
    <MemoryRouter initialEntries={["/renovation/calendar"]}>
      <Routes>
        <Route path="/renovation/calendar" element={<><BetaCalProgress m={progressModel} who={1} viewingName="Jia Xin" actions={actions} /><Where /></>} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

const stepButton = (row: DesignProject, name: RegExp): HTMLElement => {
  const projectRow = screen.getByRole("link", { name: row.name }).closest("li");
  if (!projectRow) throw new Error(`no row for ${row.name}`);
  const found = Array.from(projectRow.querySelectorAll("button")).find((button) => name.test(button.querySelector("[role=img]")?.getAttribute("aria-label") ?? ""));
  if (!found) throw new Error(`no step ${name}`);
  return found;
};

beforeEach(() => {
  onBook.mockClear();
  onStart.mockClear();
  onSkip.mockClear();
  document.body.dataset.path = "";
  window.matchMedia = ((query: string) => ({
    matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});

describe("Progress stepper", () => {
  test("a step toggles its menu and says it with aria-expanded", () => {
    renderProgress();
    const measure = stepButton(unbooked, /^Measure/);
    expect(measure.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(measure);
    expect(measure.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("group", { name: "Measure step" })).toBeTruthy();
    fireEvent.click(measure);
    expect(screen.queryByRole("group", { name: "Measure step" })).toBeNull();
  });

  test("an unbooked measure offers Book time for the site measure", () => {
    renderProgress();
    fireEvent.click(stepButton(unbooked, /^Measure/));
    fireEvent.click(screen.getByRole("button", { name: "Book time" }));
    expect(onBook).toHaveBeenCalledWith(20, "msr");
  });

  test("a booked measure shows its date and Edit booking", () => {
    renderProgress();
    fireEvent.click(stepButton(booked, /^Measure/));
    expect(within(screen.getByRole("group", { name: "Measure step" })).getByText(/Site measure booked/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit booking" }));
    expect(onBook).toHaveBeenCalledWith(21, "msr");
  });

  test("an unstarted 3D starts today through the calendar's start action", () => {
    renderProgress();
    fireEvent.click(stepButton(unbooked, /^3D/));
    fireEvent.click(screen.getByRole("button", { name: "Start 3D" }));
    expect(onStart).toHaveBeenCalledWith(unbooked, "3");
  });

  test("an override user with onSkip set can skip an unfinished 3D", () => {
    if (!overridable) throw new Error("no project 20");
    renderProgress(true, true, overrideModel);
    fireEvent.click(stepButton(overridable, /^3D/));
    fireEvent.click(screen.getByRole("button", { name: "Skip 3D" }));
    expect(onSkip).toHaveBeenCalledWith(overridable, "3");
  });

  test("without onSkip an unfinished 3D shows no Skip 3D button", () => {
    renderProgress(true, false, overrideModel);
    fireEvent.click(stepButton(unbooked, /^3D/));
    expect(screen.queryByRole("button", { name: "Skip 3D" })).toBeNull();
  });

  test("a user without the override permission sees no Skip 3D button even with onSkip set", () => {
    renderProgress(true, true);
    fireEvent.click(stepButton(unbooked, /^3D/));
    expect(screen.queryByRole("button", { name: "Skip 3D" })).toBeNull();
  });

  test("2D waits for 3D approval and offers no start", () => {
    renderProgress();
    fireEvent.click(stepButton(unbooked, /^2D/));
    expect(within(screen.getByRole("group", { name: "2D step" })).getByText("Starts after 3D is approved")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start 2D" })).toBeNull();
  });

  test("the second payment step only reports Not received", () => {
    renderProgress();
    fireEvent.click(stepButton(unbooked, /^2nd payment/));
    expect(within(screen.getByRole("group", { name: "2nd payment step" })).getByText("Not received")).toBeTruthy();
    expect(screen.getByRole("group", { name: "2nd payment step" }).querySelector("button")).toBeNull();
  });

  test("Variants opens the project page", () => {
    renderProgress();
    fireEvent.click(stepButton(unbooked, /^Variants/));
    fireEvent.click(screen.getByRole("button", { name: "Open project" }));
    expect(document.body.dataset.path).toBe("/renovation/projects/20");
  });

  test("a reader without write access sees the state and no booking button", () => {
    renderProgress(false);
    fireEvent.click(stepButton(unbooked, /^Measure/));
    expect(within(screen.getByRole("group", { name: "Measure step" })).getByText("Site measure not booked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Book time" })).toBeNull();
  });
});
