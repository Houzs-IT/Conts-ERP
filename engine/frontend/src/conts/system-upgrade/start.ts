// The small part of the maintenance switch that loads with the page; the notices themselves (view.ts) come beside it, so
// a page opens no later than before. Used by the website (src/main.tsx) and by the supply chain screens.

import type { Send } from "./screen";

/** Who the page is open for: a supplier, a guest and the sign-in page have no seat and get no line days ahead. */
export type Seat = "staff" | "field" | "owner" | null;

export interface UpgradeOptions {
  /** Carries the page's own questions for the status. */
  send: Send;
  /** Inside the website's frame the website draws the bars. */
  bars: boolean;
  /** A page that keeps working while the system is closed. */
  apart?: () => boolean;
  onRefused?: (press: boolean) => void;
  /** Called when the state or the tester code changes. */
  onChange?: () => void;
}

type Running = Awaited<ReturnType<typeof import("./view").begin>>;
let loaded: Promise<Running | null> = Promise.resolve(null);
let seat: Seat = null;

/** Every request of the page to its own server goes through here; `own` sends it. */
let ask = (own: Send, input: RequestInfo | URL, init?: RequestInit): Promise<Response> => own(input, init);
export const throughMaintenance: typeof ask = (own, input, init) => ask(own, input, init);

export function startSystemUpgrade(options: UpgradeOptions): void {
  // Until the notices have loaded.
  ask = async (own, input, init) => {
    const res = await own(input, init);
    if (res.headers.get("x-system-upgrade") !== "closed") return res;
    return (await loaded)?.through(own, input, init, res) ?? res;
  };
  loaded = import("./view")
    .then((m) => {
      const running = m.begin(options);
      ask = running.through;
      running.setSeat(seat);
      return running;
    })
    .catch((e: unknown) => {
      console.error("The maintenance notice could not be loaded", e);
      return null;
    });
}

export function setUpgradeSeat(next: Seat): void {
  seat = next;
  void loaded.then((running) => running?.setSeat(next));
}

/** The tester code this page holds, to hand to the supply chain frame; "" for none. */
export const testerPass = async (): Promise<string> => (await loaded)?.pass() ?? "";
/** The supply chain frame was refused. */
export const frameRefused = (press: boolean): void => void loaded.then((running) => running?.told(press));
/** The tester code handed over by the website around this frame. */
export const takeTesterPass = (pass: string): void => void loaded.then((running) => running?.takePass(pass));
