import { describe, expect, test } from "vitest";
import { mayReadSignInLinks } from "../src/routes/lib/sign-in-links";
import { auditRowForReader, metaWithoutSecrets } from "../src/services/audit";

// Who may read a live sign-in link, and what the change history may say about a password.
// The handlers themselves need Postgres (see adminResetLink.test.ts), so their use of these is pinned in the source.

const sources = import.meta.glob("../src/routes/{users,auth,mail-center,audit}.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const source = (name: string): string => {
  const s = sources[`../src/routes/${name}.ts`] ?? "";
  expect(s.length, `${name}.ts not found`).toBeGreaterThan(1000);
  return s;
};

describe("a sign-in link is read only by someone who manages accounts", () => {
  test("running the Mail Center or reading members is not enough", () => {
    expect(mayReadSignInLinks({ permissions: ["mail_center.read", "mail_center.manage", "users.read"] })).toBe(false);
    expect(mayReadSignInLinks({ permissions: ["users.manage"] })).toBe(true);
    expect(mayReadSignInLinks({ permissions: ["*"] })).toBe(true);
    expect(mayReadSignInLinks(undefined)).toBe(false);
  });

  test("the invitation list carries no link, and the sent mail log asks it", () => {
    const list = source("users");
    const handler = list.slice(list.indexOf('app.get("/invitations"'), list.indexOf('app.delete("/invitations/:id"'));
    expect(handler).toContain("invitations: rows");
    expect(handler).not.toMatch(/token|invite_url/);
    expect(source("mail-center").match(/mayReadSignInLinks\(c\.get\("user"\)\)/g)?.length).toBe(3);
  });
});

describe("the change history never holds a password's stored form", () => {
  test("it says that it changed, at any depth, and keeps the rest", () => {
    expect(metaWithoutSecrets({ changed: { password_hash: "zz", name: "A" }, list: [{ pin_hash: "zz" }], n: null })).toEqual({
      changed: { password_hash: "(changed)", name: "A" },
      list: [{ pin_hash: "(changed)" }],
      n: null,
    });
  });

  test("an entry written before is cleaned as it is read; text that is not JSON is left", () => {
    const old = { id: 1, meta: JSON.stringify({ changed: { password_hash: "zz" } }) };
    expect(auditRowForReader(old)).toEqual({ id: 1, meta: '{"changed":{"password_hash":"(changed)"}}' });
    expect(auditRowForReader({ meta: "plain" })).toEqual({ meta: "plain" });
    expect(auditRowForReader({ meta: null })).toEqual({ meta: null });
    expect(source("users")).toContain("map(auditRowForReader)");
    expect(source("audit")).toContain("map(auditRowForReader)");
  });
});

test("a reset link is claimed before the password changes", () => {
  const s = source("auth");
  const handler = s.slice(s.indexOf('app.post("/reset/:token"'));
  expect(handler.indexOf("AND consumed_at IS NULL")).toBeGreaterThan(-1);
  expect(handler.indexOf("AND consumed_at IS NULL")).toBeLessThan(handler.indexOf("SET password_hash"));
});
