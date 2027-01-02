// What people read while The Conts is closed for maintenance: the website, its phone app and the supply chain screens use
// this one file. The same words and the same look as in the group's other systems. English only.

/** A closing planned ahead, or a cancelled one. */
export interface Dates {
  startsAt: string;
  expectedEndAt: string | null;
}

export const UPGRADE_HEADER = "x-system-upgrade";
export const UPGRADE_STATUS_PATH = "/api/system-upgrade";
export const TESTER_COOKIE = "hz_tester";
export const TESTER_HEADER = "x-tester-pass";

export const NOTICE = {
  system: "The Conts",
  title: "Under maintenance",
  back: "Back around",
  late: "It is taking a little longer than expected.",
  text: "This page opens by itself when it is ready. No need to refresh.",
  typed: "What you typed is still here. Please keep this page open.",
  refused: "Your last press was not accepted. When the system opens, check the list before you press again.",
  planned: (when: string) => `Maintenance on ${when}.`,
  plannedText: "The system cannot be used then. Please finish your work before it starts.",
  cancelled: (day: string) => `Maintenance on ${day} is cancelled.`,
  cancelledText: "You can work as usual.",
  ok: "OK",
  soon: "Save your work now.",
  soonText: (time: string) => `Maintenance starts at ${time}.`,
  reopened: "The system is open again. Please save your work.",
  tester: "Tester",
  testerCode: "Tester code",
  testerGo: "Enter",
  testerWrong: "This code does not work for this maintenance.",
  testerNoAnswer: "No answer. Please try again.",
  testerChecking: "Checking",
  testing: "Testing during maintenance. Changes are real.",
  leaveTesting: "Leave testing",
  clock: "Clocking in or out? Please tell HR your time.",
} as const;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Malaysia has one clock, 8 hours ahead all year. */
const malaysia = (at: number) => new Date(at + 8 * 3_600_000);

/** "Sat 9 Jan" */
export function noticeDay(at: number): string {
  const d = malaysia(at);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "10:00 pm" */
export function noticeClock(at: number): string {
  const d = malaysia(at);
  return `${d.getUTCHours() % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${d.getUTCHours() < 12 ? "am" : "pm"}`;
}
/** The time, with the day in front of it when that is not today. */
export const noticeTime = (at: number, now: number): string => (noticeDay(at) === noticeDay(now) ? noticeClock(at) : `${noticeDay(at)}, ${noticeClock(at)}`);
/** "Sat 9 Jan, 10:00 pm to 1:00 am"; the day of the end too when it is not the same night. */
export function noticeSpan({ startsAt, expectedEndAt }: Dates): string {
  const from = Date.parse(startsAt);
  const to = expectedEndAt ? Date.parse(expectedEndAt) : NaN;
  if (!(to > from)) return `${noticeDay(from)}, from ${noticeClock(from)}`;
  const start = `${noticeDay(from)}, ${noticeClock(from)}`;
  return `${start} to ${to - from < 86_400_000 ? noticeClock(to) : `${noticeDay(to)}, ${noticeClock(to)}`}`;
}

/** The big line of the cover: when the system should be back, or that it takes longer. */
export function backAround(expectedEndAt: string | null, now: number): { day: string | null; clock: string } | "late" | null {
  const at = expectedEndAt ? Date.parse(expectedEndAt) : NaN;
  if (Number.isNaN(at)) return null;
  if (at < now) return "late";
  return { day: noticeDay(at) === noticeDay(now) ? null : noticeDay(at), clock: noticeClock(at) };
}

// One look by day and by night, the same in every system. Some colours are one step off the other systems' values, or the
// engine's build would swap them for The Conts's own (engine/frontend/conts/palette.mjs).
export const NOTICE_CSS = `
.hzu{box-sizing:border-box;position:fixed;inset:0;z-index:2147483647;width:100%;height:100%;max-width:none;max-height:none;margin:0;border:0;overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:32px;background:rgb(19 32 29);color:rgb(231 234 229);color-scheme:dark;
padding:calc(env(safe-area-inset-top) + 28px) calc(env(safe-area-inset-right) + 24px) calc(env(safe-area-inset-bottom) + 20px) calc(env(safe-area-inset-left) + 24px);
font-family:var(--font-sans,"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);font-size:18px;line-height:1.55;text-align:left}
.hzu::backdrop{background:rgb(19 32 29)}
.hzu *{box-sizing:border-box}
.hzu-name{display:flex;align-items:center;gap:12px;font-size:17px;font-weight:600}
.hzu-name img{flex:none;width:44px;height:44px;border-radius:10px}
.hzu-main{width:100%;max-width:620px;margin:auto;display:flex;flex-direction:column;gap:26px;overflow-wrap:anywhere}
.hzu h1{margin:0;font-size:clamp(28px,8vw,40px);line-height:1.2;font-weight:700;color:rgb(255 255 255);outline:none}
.hzu p{margin:0}
.hzu-back{border:solid rgb(64 80 74);border-width:1px 0;padding:18px 0;font-size:17px;color:rgb(196 204 193)}
.hzu-back b{display:block;font-size:22px;line-height:1.35;font-weight:600;color:rgb(216 168 91)}
.hzu-back strong{display:block;font-size:52px;line-height:1.15;font-weight:600;color:rgb(216 168 91)}
.hzu-strong{color:rgb(255 255 255);font-weight:600}
.hzu-refused{border-left:4px solid rgb(227 154 106);padding-left:14px;color:rgb(255 255 255);font-weight:600}
.hzu-note{white-space:pre-line}
.hzu button{font:inherit;cursor:pointer}
.hzu-link{display:block;min-height:44px;padding:0;border:0;background:none;color:rgb(180 189 178);font-size:16px!important;text-decoration:underline;text-underline-offset:3px}
.hzu form{max-width:360px;margin:8px 0 0}
.hzu label{display:block;font-size:15px;color:rgb(196 204 193)}
.hzu input{display:block;width:100%;height:44px;margin-top:4px;padding:0 12px;border:1px solid rgb(109 124 117);border-radius:8px;background:rgb(13 23 20);color:rgb(255 255 255);font:inherit;font-size:16px}
.hzu form button{width:100%;height:44px;margin-top:10px;border:0;border-radius:8px;background:rgb(231 234 229);color:rgb(19 32 29);font-size:16px;font-weight:600}
.hzu form button:disabled{opacity:.6}
.hzu-wrong{color:rgb(243 176 138);font-size:15px;margin:8px 0 0!important}
.hzu :focus-visible{outline:2px solid rgb(216 168 91);outline-offset:3px}
.hzu h1:focus-visible{outline:none}
.hzu [hidden]{display:none}
.hzu-bar{box-sizing:border-box;position:sticky;top:0;z-index:30;display:flex;align-items:center;justify-content:space-between;gap:8px 16px;width:100%;padding:calc(env(safe-area-inset-top) + 8px) 16px 8px;background:rgb(246 239 218);color:rgb(79 55 13);font-family:var(--font-sans,"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);font-size:14px;line-height:1.45;text-align:left}
.hzu-bar p{margin:0;min-width:0}
.hzu-bar strong{display:block;font-weight:600}
.hzu-bar button{flex:none;min-height:44px;padding:0 18px;border:1px solid rgb(138 106 42);border-radius:8px;background:none;color:inherit;font:inherit;font-weight:600;cursor:pointer}
.hzu-bar button:focus-visible{outline:2px solid rgb(79 55 13);outline-offset:2px}
.hzu-bar[data-kind=soon]{background:rgb(143 61 25);color:rgb(255 255 255)}
.hzu-bar[data-kind=soon] strong{font-size:16px}
.hzu-bar[data-kind=reopened]{font-weight:600}
.hzu-left{flex:none;font-size:24px;font-weight:600;white-space:nowrap}
html{--upgrade-strip:0px}
html[data-upgrade-strip] #root:has([data-app-shell]){height:calc(100dvh - var(--upgrade-strip))}
html[data-upgrade-strip] #root [data-app-shell]{height:calc(100dvh - var(--upgrade-strip))!important;min-height:0!important}
html[data-upgrade-strip] #root [data-app-shell]>*{height:auto!important}
html[data-upgrade-strip] #root>.hz-m{top:var(--upgrade-strip)!important}
@media print{.hzu,.hzu-bar{display:none!important}}
`;

