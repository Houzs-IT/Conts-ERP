// The proxy passes the person's address to the server with an HMAC it checks, and drops address headers sent in.
// Synthetic values only.
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { upstreamHeaders } from "./api/[[path]]";

const SECRET = "zztest-client-ip-proof-secret-0123456789";
const request = (headers: Record<string, string>) => new Request("https://app.zztest.invalid/api/auth/login", { method: "POST", headers });

describe("the API proxy and the caller's address", () => {
  it("drops address headers the caller wrote, with or without the secret", async () => {
    const forged = { "X-Client-Ip": "203.0.113.9", "X-Client-Ip-Proof": "1.forged", "CF-Connecting-IP": "198.51.100.7" };
    const none = await upstreamHeaders(request(forged), undefined, 1_800_000_000);
    expect(none.get("X-Client-Ip")).toBeNull();
    expect(none.get("X-Client-Ip-Proof")).toBeNull();
    const signed = await upstreamHeaders(request(forged), SECRET, 1_800_000_000);
    expect(signed.get("X-Client-Ip")).toBe("198.51.100.7");
  });

  it("signs the edge address and the time with the shared secret", async () => {
    const now = 1_800_000_000;
    const h = await upstreamHeaders(request({ "CF-Connecting-IP": "198.51.100.7" }), SECRET, now);
    const sig = createHmac("sha256", SECRET).update(`${now}.198.51.100.7`).digest("base64url");
    expect(h.get("X-Client-Ip-Proof")).toBe(`${now}.${sig}`);
  });
});
