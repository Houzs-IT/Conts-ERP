import { expect, it, vi } from "vitest";

// Inside Property OS the page to open is known from the hand-over, before the sign-in check answers. Its files were
// asked for only after that answer and after the shell's own files, so New PO sat on grey boxes (24 Dec 2026).
const asked = vi.hoisted(() => new Set<string>());
vi.mock("../pages/scm-v2/PurchaseOrderNew", () => { asked.add("page"); return {}; });
vi.mock("../pages/scm-v2/Scm2990Shell", () => { asked.add("shell"); return {}; });

it("asks for the opened page's files as soon as the hand-over is read", async () => {
  const handOver = btoa(JSON.stringify({ t: "zz-test", p: "/scm/purchase-orders/new?copyFrom=PO1" })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  window.history.replaceState(null, "", `/#conts=${handOver}`);
  const { consumeContsSignIn } = await import("./embed");
  expect(asked.size).toBe(0);
  consumeContsSignIn();
  expect(window.location.pathname).toBe("/scm/purchase-orders/new");
  await vi.waitFor(() => expect([...asked].sort()).toEqual(["page", "shell"]), { timeout: 5000 });
});
