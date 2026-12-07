/* A claim from a float keeper (finance, 7 Dec 2026: CLM-2611-008 claimed what TC-HPV-2611-195 had already paid). */
import { describe, expect, test } from "vitest";
import { floatWarningText } from "./PaymentRequests";

describe("the float keeper's warning", () => {
  test("names the float and its last top-up", () => {
    expect(floatWarningText({ department: "Renovation", lastTopUp: { pvNumber: "TC-HPV-2611-195", amountSen: 1026265, date: "2026-11-30", status: "POSTED" } }))
      .toBe("Keeps a petty cash float (Renovation). Last topped up RM 10,262.65 by TC-HPV-2611-195 on 30 Nov 2026. Check this claim is not the same spending.");
  });
  test("a top-up not posted yet says so; no top-up yet still warns", () => {
    expect(floatWarningText({ department: null, lastTopUp: { pvNumber: "HCDraft-2612-001", amountSen: 500, date: null, status: "DRAFT" } }))
      .toBe("Keeps a petty cash float. Last topped up RM 5.00 by HCDraft-2612-001 (not posted yet). Check this claim is not the same spending.");
    expect(floatWarningText({ department: "Maintenance", lastTopUp: null }))
      .toBe("Keeps a petty cash float (Maintenance). Check this claim is not spending handed in to the float.");
  });
});
