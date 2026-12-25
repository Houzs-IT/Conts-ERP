import { describe, expect, test } from "vitest";
import { publicUrl } from "../src/services/email";
import type { Env } from "../src/types";

/* Invitation and password reset pages are on the supply chain screens' own site; every other link in a mail
 * stays on PUBLIC_APP_URL. */
describe("publicUrl", () => {
  const env = { PUBLIC_APP_URL: "https://office.test", SIGN_IN_SITE_URL: "https://screens.test/" } as Env;

  test("sign-in links open the screens site", () => {
    expect(publicUrl(env, "/invite/abc")).toBe("https://screens.test/invite/abc");
    expect(publicUrl(env, "/reset/abc", "HOUZS")).toBe("https://screens.test/reset/abc");
  });

  test("other links stay on the app address, and so do sign-in links with no screens site set", () => {
    expect(publicUrl(env, "/scm/sales-orders")).toBe("https://office.test/scm/sales-orders");
    expect(publicUrl({ PUBLIC_APP_URL: "https://office.test" } as Env, "/reset/abc")).toBe("https://office.test/reset/abc");
  });
});
