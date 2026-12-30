// The store review copy's screens never offer to be installed; every other site goes on offering it.
import { afterEach, describe, expect, it } from "vitest";
import { isAndroidInstallable, isIosInstallable } from "./pwa";

const agent = (ua: string) => Object.defineProperty(window.navigator, "userAgent", { configurable: true, get: () => ua });
const ANDROID = "Mozilla/5.0 (Linux; Android 14)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1";

afterEach(() => { document.head.innerHTML = ""; });

describe("the install offer", () => {
  it("is made on an ordinary site and not on the demo copy", () => {
    agent(ANDROID); expect(isAndroidInstallable()).toBe(true);
    agent(IPHONE); expect(isIosInstallable()).toBe(true);
    document.head.innerHTML = '<meta name="conts-demo-copy" content="1">';
    agent(ANDROID); expect(isAndroidInstallable()).toBe(false);
    agent(IPHONE); expect(isIosInstallable()).toBe(false);
  });
});
