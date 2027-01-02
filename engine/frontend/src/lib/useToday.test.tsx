// A screen left open while 31 December turns into 1 January, Malaysia time. Synthetic ZZTEST data only.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../conts/ledgerSettings", async (original) => ({
  ...(await original<typeof import("../conts/ledgerSettings")>()),
  useLedgerSettings: () => ({ data: { ledgerStartDate: "2026-01-01", fiscalYearEndMonth: 12 } }),
}));
const asked = vi.hoisted(() => [] as string[]);
vi.mock("../api/client", async (original) => {
  const real = await original<typeof import("../api/client")>();
  return { ...real, api: { ...real.api, get: async (path: string) => { asked.push(path); return { projects: [], tasks: [] }; } } };
});

const { ToastProvider } = await import("../hooks/useToast");
const { useFollowing, useOnNewDay, useToday } = await import("./useToday");
const { useStatementPeriod } = await import("../conts/statementParts");
const { ProjectsCalendarView } = await import("../pages/projects/ProjectsCalendarView");

const passMs = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = (page: React.ReactElement, path = "/") => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><ToastProvider>{page}</ToastProvider></MemoryRouter></QueryClientProvider>,
);

beforeEach(() => {
  asked.length = 0;
  vi.useFakeTimers({ now: new Date("2026-12-31T23:59:00+08:00") });
});
afterEach(() => vi.useRealTimers());

describe("the day turns while a screen is open", () => {
  it("moves on from today, leaves a picked day alone, and reads again once", async () => {
    let pick: (day: string) => void = () => {};
    const readAgain = vi.fn();
    const Probe = () => {
      const [day, setDay] = useFollowing(useToday());
      pick = setDay;
      useOnNewDay(readAgain);
      return <p>day {day}</p>;
    };
    show(<Probe />);
    expect(screen.getByText("day 2026-12-31")).toBeTruthy();
    await passMs(70_000);
    expect(screen.getByText("day 2027-01-01")).toBeTruthy();
    expect(readAgain).toHaveBeenCalledTimes(1);
    act(() => pick("2026-12-25"));
    await passMs(24 * 3_600_000);
    expect(screen.getByText("day 2026-12-25")).toBeTruthy();
  });

  it("moves on when a computer that slept through midnight is opened again", () => {
    const Probe = () => <p>day {useToday()}</p>;
    show(<Probe />);
    vi.setSystemTime(new Date("2027-01-01T09:00:00+08:00"));
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(screen.getByText("day 2027-01-01")).toBeTruthy();
  });

  it("a finance statement can go on to January", async () => {
    const Statement = () => {
      const period = useStatementPeriod();
      return <button disabled={period.latest >= period.latestOpen} onClick={() => period.setMonth("2026-12")}>{period.latest} to {period.latestOpen}</button>;
    };
    show(<Statement />);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button", { name: "2026-12 to 2026-12" })).toHaveProperty("disabled", true);
    await passMs(60_000);
    expect(screen.getByRole("button", { name: "2026-12 to 2027-01" })).toHaveProperty("disabled", false);
  });
});

describe("the project calendar", () => {
  const lastAsked = () => asked.filter((path) => path.includes("/calendar/events")).at(-1);

  it("moves from December to January", async () => {
    show(<ProjectsCalendarView />);
    await passMs(100);
    expect(screen.getByText("December 2026")).toBeTruthy();
    await passMs(60_000);
    expect(screen.getByText("January 2027")).toBeTruthy();
  });

  it("Today in week view shows the week that holds today", async () => {
    vi.setSystemTime(new Date("2027-01-06T10:00:00+08:00"));
    show(<ProjectsCalendarView />, "/?mode=week&week=2026-11-02");
    await passMs(100);
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await passMs(100);
    expect(lastAsked()).toContain("from=2027-01-04&to=2027-01-10");
  });
});
