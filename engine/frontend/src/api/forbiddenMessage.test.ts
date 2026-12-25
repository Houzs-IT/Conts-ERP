import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AUTH_TOKEN_KEY } from "../lib/authToken";
import { api, onForbidden } from "./client";

let seen: string[] = [];
let stop: () => void;

beforeEach(() => {
  localStorage.setItem(AUTH_TOKEN_KEY, "test-token");
  seen = [];
  stop = onForbidden((m) => seen.push(m));
});
afterEach(() => {
  stop();
  localStorage.clear();
  vi.restoreAllMocks();
});

const answer = (body: string) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(body, { status: 403 }));

test("a refused action says the server's sentence, not its code", async () => {
  answer(JSON.stringify({ error: "not_in_your_companies", message: "That account belongs to a company you are not assigned to." }));
  await expect(api.post("/api/users/7/totp/disable")).rejects.toThrow("That account belongs to a company you are not assigned to.");
  expect(seen).toEqual(["That account belongs to a company you are not assigned to."]);
});

test("a code with no sentence becomes a plain one", async () => {
  answer(JSON.stringify({ error: "area_closed" }));
  await expect(api.post("/api/x")).rejects.toThrow();
  expect(seen).toEqual(["You don't have permission to do that."]);
});

test("a sentence is shown as it is", async () => {
  answer(JSON.stringify({ error: "Only management can do this." }));
  await expect(api.post("/api/x")).rejects.toThrow();
  expect(seen).toEqual(["Only management can do this."]);
});
