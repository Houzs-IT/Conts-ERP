// Conts only: inside the Conts phone app these screens sit in a frame from another site, where the app's own
// download, new window and print support does not reach (nothing opened on iPhone; Android said the file could not
// be opened). So each file is handed to the Property OS page holding the frame, which saves it the app's own way.
// Nothing here runs until that page says it is the phone app: a browser behaves as before.
import { correlatedFetch } from "../lib/requestCorrelation";

export type PhoneFileMessage =
  | { type: "conts:file"; file: Blob; name: string }
  | { type: "conts:file"; problem: "open" | "print" };

let post: ((m: PhoneFileMessage) => void) | null = null;
const made = new Map<string, Blob>();

export const inPhoneAppFrame = (): boolean => post !== null;

export function handFileToPhone(file: Blob, name: string): void {
  post?.({ type: "conts:file", file, name });
}

const isFileUrl = (url: string): boolean => /^(blob|data):/i.test(url);

function handUrl(url: string, name: string): void {
  const kept = made.get(url);
  if (kept) return handFileToPhone(kept, name);
  const tail = isFileUrl(url) ? "" : new URL(url, window.location.href).pathname.split("/").pop() ?? "";
  void correlatedFetch(url)
    .then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      handFileToPhone(await r.blob(), name || tail);
    })
    .catch(() => post?.({ type: "conts:file", problem: "open" }));
}

/** A link that saves a file, or points at one made on this page. */
const isFileLink = (a: HTMLAnchorElement): boolean => !!a.getAttribute("href") && (a.hasAttribute("download") || isFileUrl(a.href));
const handLink = (a: HTMLAnchorElement) => handUrl(a.href, a.getAttribute("download") ?? "");

export function startPhoneFiles(send: (m: PhoneFileMessage) => void): void {
  const started = post !== null;
  post = send;
  if (started) return;
  // A file made on this page is kept by its address: the page may free the address straight after the tap.
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (o: Blob | MediaSource) => {
    const url = create(o);
    if (o instanceof Blob) made.set(url, o);
    return url;
  };
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (url: string) => { made.delete(url); revoke(url); };
  // Save buttons press a link from code (click), jsPDF sends it a click event, and a person taps one.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (isFileLink(this)) handLink(this);
    else click.call(this);
  };
  HTMLAnchorElement.prototype.dispatchEvent = function (this: HTMLAnchorElement, e: Event) {
    if (e.type === "click" && isFileLink(this)) { handLink(this); return true; }
    return EventTarget.prototype.dispatchEvent.call(this, e);
  };
  document.addEventListener("click", (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(a instanceof HTMLAnchorElement) || !isFileLink(a)) return;
    e.preventDefault();
    handLink(a);
  }, true);
  const open = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const to = url == null ? "" : String(url);
    if (!isFileUrl(to)) return open(url, target, features);
    handUrl(to, "");
    return { closed: false, close() {}, focus() {} } as Window;
  };
  window.print = () => post?.({ type: "conts:file", problem: "print" });
}
