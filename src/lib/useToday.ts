import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { todayMyt } from './format';

/* Today in Malaysia, for a page left open. A page that works out "today" once keeps yesterday after midnight: its Next
   button stays off and its month list ends at the old month or year. */

const DAY_MS = 864e5;
const MALAYSIA_OFFSET_MS = 8 * 36e5;
/** A read asked for in the first second of the day could still be answered with yesterday when two clocks differ a little. */
const READ_AGAIN_AFTER_MS = 5000;

const listeners = new Set<() => void>();
let midnight: ReturnType<typeof setTimeout> | undefined;

function waitForMidnight() {
  clearTimeout(midnight);
  midnight = setTimeout(checkDay, DAY_MS - ((Date.now() + MALAYSIA_OFFSET_MS) % DAY_MS));
}
function checkDay() {
  for (const listener of [...listeners]) listener();
  waitForMidnight();
}
// A sleeping computer or a phone in the pocket holds timers back; coming back to the page checks the day again.
const checkWhenSeen = () => { if (document.visibilityState !== 'hidden') checkDay(); };

function subscribe(listener: () => void) {
  if (!listeners.size) {
    waitForMidnight();
    document.addEventListener('visibilitychange', checkWhenSeen);
    window.addEventListener('focus', checkWhenSeen);
    window.addEventListener('pageshow', checkWhenSeen);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    clearTimeout(midnight);
    document.removeEventListener('visibilitychange', checkWhenSeen);
    window.removeEventListener('focus', checkWhenSeen);
    window.removeEventListener('pageshow', checkWhenSeen);
  };
}

/** Today in Malaysia (YYYY-MM-DD); whoever uses it is drawn again when the day turns. */
export const useToday = (): string => useSyncExternalStore(subscribe, () => todayMyt(), () => todayMyt());

/** A picked day, month or year that starts on `current` and moves along with it. Another one, once picked, stays. */
export function useFollowing<T extends string | number>(current: T): [T, (next: T | ((shown: T) => T)) => void] {
  const [picked, setPicked] = useState<T | null>(null);
  return [picked ?? current, next => setPicked(was => {
    const value = typeof next === 'function' ? next(was ?? current) : next;
    return value === current ? null : value;
  })];
}

/** What was current when the page opened. For a page that locks, makes final, pays or bills the month on screen: that
 *  month never changes by itself under somebody's work. */
export const useAtOpening = <T>(current: T): T => useState(current)[0];

/** Reads again when the day turns, for a page whose "today" comes from the server under a path that does not name it. */
export function useOnNewDay(readAgain: () => void) {
  const today = useToday();
  const shownDay = useRef(today);
  const latest = useRef(readAgain);
  latest.current = readAgain;
  useEffect(() => {
    if (shownDay.current === today) return;
    const t = setTimeout(() => { shownDay.current = today; latest.current(); }, READ_AGAIN_AFTER_MS);
    return () => clearTimeout(t);
  }, [today]);
}
