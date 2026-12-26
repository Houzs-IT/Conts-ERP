import { useCallback, useEffect, useState } from "react";
import { api } from "./kit";
import { DAY, monthGrid, startOfDay, startOfWeek, type Bootstrap, type CalView, type Meeting } from "../../lib/meetings";
import { errorMessage } from "./use-toast";
import { MeetingsApiError } from "./kit-api";

const POLL_MS = 60_000;

function rangeFor(view: CalView, anchor: number, isPhone: boolean): [number, number] {
  if (view === "day" || view === "rooms") return [startOfDay(anchor), startOfDay(anchor) + DAY];
  if (view === "week" && isPhone) return [startOfDay(anchor), startOfDay(anchor) + 3 * DAY];
  if (view === "week" || view === "workweek") return [startOfWeek(anchor), startOfWeek(anchor) + (view === "workweek" ? 5 : 7) * DAY];
  if (view === "list") return [startOfDay(anchor) - 7 * DAY, startOfDay(anchor) + 49 * DAY];
  const { first, cellCount } = monthGrid(anchor);
  return [first, first + cellCount * DAY];
}

export type MeetingsData = {
  boot: Bootstrap | null;
  bootError: string | null;
  /** Meetings is not connected on this system (the server's 501): a setting, not a failed read, so the page says it calmly. */
  bootOff: string | null;
  meetings: Meeting[];
  calError: string | null;
  hasLoadedCalendar: boolean;
  now: number;
  tick: number;
  reload: () => void;
};

export function useMeetingsData(view: CalView, anchor: number, isPhone: boolean): MeetingsData {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootOff, setBootOff] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [calError, setCalError] = useState<string | null>(null);
  const [hasLoadedCalendar, setHasLoadedCalendar] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [tick, setTick] = useState(0);
  useEffect(() => { const intervalId = setInterval(() => { setNow(Date.now()); setTick((n) => n + 1); }, POLL_MS); return () => clearInterval(intervalId); }, []);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    api.get<Bootstrap>("/api/meetings/bootstrap")
      .then((b) => { if (live) { setBoot(b); setBootError(null); setBootOff(null); } })
      .catch((error) => {
        if (!live) return;
        setBootError(errorMessage(error));
        setBootOff(error instanceof MeetingsApiError && error.status === 501 ? errorMessage(error) : null);
      });
    return () => { live = false; };
  }, [tick]);

  const [from, to] = rangeFor(view, anchor, isPhone);
  useEffect(() => {
    let live = true;
    const qs = `from=${encodeURIComponent(new Date(from).toISOString())}&to=${encodeURIComponent(new Date(to).toISOString())}`;
    api.get<{ meetings: Meeting[] }>(`/api/meetings/calendar?${qs}`).then((calendarReply) => { if (live) { setMeetings(calendarReply.meetings); setCalError(null); setHasLoadedCalendar(true); } }).catch((error) => live && setCalError(errorMessage(error)));
    return () => { live = false; };
  }, [from, to, tick]);

  return { boot, bootError, bootOff, meetings, calError, hasLoadedCalendar, now, tick, reload };
}
