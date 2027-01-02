// Draws the maintenance notices: the line days ahead, the strip in the last 15 minutes, and the cover. Plain page code, so
// that the website and the supply chain screens share it and it still works when a screen itself cannot draw.
import { LOGO } from "./logo";
import { NOTICE, NOTICE_CSS, TESTER_COOKIE, backAround, noticeDay, noticeSpan, noticeTime } from "./words";
import { ASK_MS, createScreen, plannedLine, type ScreenView } from "./screen";
import type { Seat, UpgradeOptions } from "./start";

const LINE_KEY = "conts.maintenance.ok";
const PASS_KEY = "conts.maintenance.pass";

type Child = Node | string | null;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean>, ...children: Child[]): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) if (value !== false) made.setAttribute(name, value === true ? "" : value);
  for (const child of children) if (child !== null) made.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  return made;
}

/** Storage that may be switched off in this browser. */
function kept(store: () => Storage, key: string) {
  let here = "";
  return {
    get: (): string => {
      try {
        return store().getItem(key) ?? here;
      } catch {
        return here;
      }
    },
    set: (value: string): void => {
      here = value;
      try {
        if (value) store().setItem(key, value);
        else store().removeItem(key);
      } catch {
        // Kept until the page is loaded again.
      }
    },
  };
}

function buildCover(tryPass: (pass: string) => Promise<"yes" | "no" | "no-answer">) {
  const title = el("h1", { id: "hzu-title", tabindex: "-1" }, NOTICE.title);
  const back = el("div", { class: "hzu-back" });
  const refused = el("p", { class: "hzu-refused", role: "alert", hidden: true });
  const note = el("p", { class: "hzu-note" });
  const typed = el("p", { class: "hzu-strong" }, NOTICE.typed);
  const clock = el("p", {}, NOTICE.clock);

  const input = el("input", { type: "password", autocomplete: "off", autocapitalize: "none", spellcheck: "false" });
  const wrong = el("p", { class: "hzu-wrong", role: "alert", hidden: true });
  const go = el("button", {}, NOTICE.testerGo);
  const form = el("form", { hidden: true }, el("label", {}, NOTICE.testerCode, input), wrong, go);
  const link = el("button", { type: "button", class: "hzu-link", "aria-expanded": "false" }, NOTICE.tester);
  link.addEventListener("click", () => {
    form.hidden = !form.hidden;
    link.setAttribute("aria-expanded", String(!form.hidden));
    if (!form.hidden) input.focus();
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (go.disabled || !input.value.trim()) return;
    go.disabled = true;
    go.textContent = NOTICE.testerChecking;
    void tryPass(input.value.trim()).then((answer) => {
      go.disabled = false;
      go.textContent = NOTICE.testerGo;
      wrong.hidden = answer === "yes";
      wrong.textContent = answer === "no" ? NOTICE.testerWrong : NOTICE.testerNoAnswer;
      if (answer === "yes") input.value = "";
    });
  });

  const box = el("dialog", { class: "hzu", "data-upgrade-cover": true, "aria-labelledby": "hzu-title" },
    el("div", { class: "hzu-name" }, el("img", { src: LOGO, alt: "" }), NOTICE.system),
    el("div", { class: "hzu-main" }, title, back, refused, note, el("p", {}, NOTICE.text), typed, clock),
    el("div", {}, link, form));

  // A modal dialog lies above everything, other dialogs included, and nothing behind it can be pressed or reached with
  // the keyboard. A browser without one still gets the cover itself.
  const raise = () => {
    if (!box.isConnected) return;
    if (typeof box.showModal !== "function") box.setAttribute("open", "");
    else if (!box.open) box.showModal();
  };
  box.addEventListener("cancel", (e) => e.preventDefault());
  box.addEventListener("close", raise);
  // The page's own shortcuts listen on the window.
  box.addEventListener("keydown", (e) => e.stopPropagation());
  const outside = (e: KeyboardEvent) => {
    if (box.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    title.focus();
  };
  let before: Element | null = null;

  return {
    show(view: ScreenView, seat: Seat, now: number): void {
      const when = backAround(view.status?.expectedEndAt ?? null, now);
      back.hidden = when === null;
      back.replaceChildren(...(when === "late" ? [NOTICE.late] : when ? [NOTICE.back, ...(when.day ? [el("b", {}, when.day)] : []), el("strong", {}, when.clock)] : []));
      if (refused.hidden === view.refused) {
        refused.hidden = !view.refused;
        refused.textContent = view.refused ? NOTICE.refused : "";
      }
      const words = view.status?.note?.en ?? "";
      note.hidden = !words;
      note.textContent = words;
      typed.hidden = seat === null;
      clock.hidden = seat !== "field";
      if (box.isConnected) return;
      before = document.activeElement;
      document.body.appendChild(box);
      raise();
      title.focus();
      window.addEventListener("keydown", outside, true);
    },
    hide(): void {
      if (!box.isConnected) return;
      window.removeEventListener("keydown", outside, true);
      box.remove();
      if (box.open && typeof box.close === "function") box.close();
      form.hidden = true;
      link.setAttribute("aria-expanded", "false");
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    },
  };
}

export function begin(options: UpgradeOptions) {
  const line = kept(() => localStorage, LINE_KEY);
  const pass = kept(() => sessionStorage, PASS_KEY);
  let seat: Seat = null;

  const screen = createScreen({
    send: options.send,
    origin: location.origin,
    now: () => Date.now(),
    setTimer: (run, ms) => window.setTimeout(run, ms),
    clearTimer: (timer) => window.clearTimeout(timer as number),
    visible: () => !document.hidden,
    pass: pass.get,
    apart: options.apart,
    onRefused: options.onRefused,
  });
  /** The cookie is for what the browser asks by itself: pictures, files and a page opened anew. */
  const keepPass = (value: string) => {
    pass.set(value);
    document.cookie = `${TESTER_COOKIE}=${encodeURIComponent(value)}; path=/; samesite=lax${location.protocol === "https:" ? "; secure" : ""}${value ? "" : "; max-age=0"}`;
  };

  document.head.appendChild(el("style", {}, NOTICE_CSS));
  const cover = buildCover((typed) => screen.tryPass(typed, keepPass));
  let bar: HTMLElement | null = null;
  let barSays = "";

  /** What the bar says now; "" for no bar. Drawn again only when that changes. */
  function drawBar(view: ScreenView, now: number): void {
    const planned = view.show === "nothing" && (seat === "staff" || seat === "field") ? plannedLine(view.status, line.get(), now) : null;
    const startsAt = view.status?.startsAt ? Date.parse(view.status.startsAt) : now;
    const minutes = `${Math.max(1, Math.ceil((startsAt - now) / 60_000))} min`;
    const kind = !options.bars ? "" : planned ? planned.kind : view.show === "soon" || view.show === "testing" ? view.show : view.show === "reopened" && seat ? "reopened" : "";
    const says = [kind, planned?.key, kind === "soon" && view.status?.startsAt].join("|");
    if (says === barSays) {
      const left = bar?.querySelector(".hzu-left");
      if (left && left.textContent !== minutes) left.textContent = minutes;
      return;
    }
    barSays = says;
    bar?.remove();
    bar = null;
    if (planned) {
      const ok = el("button", { type: "button" }, NOTICE.ok);
      ok.addEventListener("click", () => {
        line.set(planned.key);
        draw();
      });
      bar = el("div", { class: "hzu-bar", "data-kind": kind },
        el("p", { role: "status" },
          el("strong", {}, planned.kind === "planned" ? NOTICE.planned(noticeSpan(planned.dates)) : NOTICE.cancelled(noticeDay(Date.parse(planned.dates.startsAt)))),
          planned.kind === "planned" ? NOTICE.plannedText : NOTICE.cancelledText),
        ok);
    } else if (kind === "soon") {
      // The minutes are not read out: the time is in the words beside them.
      bar = el("div", { class: "hzu-bar", "data-kind": kind },
        el("p", { role: "alert" }, el("strong", {}, NOTICE.soon), NOTICE.soonText(noticeTime(startsAt, now))),
        el("span", { class: "hzu-left", "aria-hidden": "true" }, minutes));
    } else if (kind === "testing") {
      const leave = el("button", { type: "button" }, NOTICE.leaveTesting);
      leave.addEventListener("click", () => {
        keepPass("");
        void screen.ask();
      });
      bar = el("div", { class: "hzu-bar", "data-kind": kind }, el("p", { role: "status" }, el("strong", {}, NOTICE.testing)), leave);
    } else if (kind) bar = el("div", { class: "hzu-bar", "data-kind": kind }, el("p", { role: "status" }, NOTICE.reopened));
    if (bar) document.body.insertBefore(bar, document.body.firstChild);
    fit();
  }
  /** The bar takes its own row; a screen as high as the window gives that row up (words.ts). */
  function fit(): void {
    const root = document.documentElement;
    root.toggleAttribute("data-upgrade-strip", bar !== null);
    root.style.setProperty("--upgrade-strip", `${bar?.offsetHeight ?? 0}px`);
  }

  function draw(): void {
    const view = screen.view();
    const now = screen.serverNow();
    if (view.show === "cover") cover.show(view, seat, now);
    else cover.hide();
    drawBar(view, now);
  }

  screen.subscribe(() => {
    draw();
    options.onChange?.();
  });
  for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, screen.noteInput, { capture: true, passive: true });
  document.addEventListener("visibilitychange", screen.tick);
  window.addEventListener("online", screen.tick);
  window.addEventListener("resize", fit);
  window.setInterval(screen.tick, ASK_MS);
  // The clock on a notice, without waiting for the next answer.
  window.setInterval(draw, 5_000);
  screen.tick();

  return {
    through: screen.through,
    told: screen.told,
    /** The code to hand to the supply chain frame. */
    pass: pass.get,
    setSeat: (next: Seat) => {
      seat = next;
      draw();
    },
    takePass: (value: string) => {
      if (value === pass.get()) return;
      keepPass(value);
      void screen.ask();
    },
  };
}
