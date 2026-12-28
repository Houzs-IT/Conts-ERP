// @vitest-environment jsdom
// Inside the Conts phone app the frame cannot save or print a file, so each way out hands it to Property OS. ZZTEST only.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inPhoneAppFrame, type PhoneFileMessage } from "./phoneFiles";
import { listenForContsNavigation } from "./embed";
import { deliverPdfBlob } from "../vendor/scm/lib/pdf-common";
import { openLoadedTab } from "../lib/openLoadedTab";

vi.mock("../lib/printedPdfArchive", () => ({ archivePrintedPdf: vi.fn() }));
vi.mock("./embed", async (actual) => {
  Object.defineProperty(window, "top", { value: {}, configurable: true });
  return await actual();
});

const PARENT = "https://erp.theconts.com";
const sent: PhoneFileMessage[] = [];
const pdf = () => new Blob(["ZZTEST"], { type: "application/pdf" });
const tellTheme = (app: boolean, origin = PARENT) =>
  window.dispatchEvent(new MessageEvent("message", { origin, data: { type: "conts:theme", theme: "light", side: "conts", app } }));
const files = () => sent.filter((m): m is Extract<PhoneFileMessage, { file: Blob }> => "file" in m);

beforeAll(() => {
  let n = 0;
  URL.createObjectURL = () => `blob:zztest/${++n}`;
  URL.revokeObjectURL = () => {};
  window.open = vi.fn(() => null);
  vi.spyOn(window.parent, "postMessage").mockImplementation((m: unknown) => {
    const message = m as { type: string };
    if (message.type === "conts:file") sent.push(message as PhoneFileMessage);
  });
  listenForContsNavigation();
});
beforeEach(() => { sent.length = 0; });

describe("files inside the Conts phone app", () => {
  it("changes nothing in a browser, or when another site claims to be the app", () => {
    tellTheme(false);
    tellTheme(true, "https://zztest.invalid");
    expect(inPhoneAppFrame()).toBe(false);
  });

  it("hands every way of saving, opening or printing a file to Property OS", async () => {
    tellTheme(true);
    expect(inPhoneAppFrame()).toBe(true);
    const link = (name: string) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(pdf());
      a.download = name;
      return a;
    };
    // A save button (CSV, Excel), jsPDF's save, and a tapped link.
    link("ZZTEST.csv").click();
    link("ZZTEST-jspdf.pdf").dispatchEvent(new MouseEvent("click"));
    const tapped = link("ZZTEST-tapped.pdf");
    document.body.appendChild(tapped);
    tapped.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    tapped.remove();
    // Print and View of a document, and an attachment fetched first.
    deliverPdfBlob(pdf(), "ZZTEST-PO.pdf", "print");
    await openLoadedTab(async () => URL.createObjectURL(pdf()), null);
    window.open(URL.createObjectURL(pdf()), "_blank");
    expect(files().map((f) => f.name)).toEqual(["ZZTEST.csv", "ZZTEST-jspdf.pdf", "ZZTEST-tapped.pdf", "ZZTEST-PO.pdf", "", ""]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    sent.length = 0;
    window.print();
    expect(sent).toEqual([{ type: "conts:file", problem: "print" }]);
  });
});
