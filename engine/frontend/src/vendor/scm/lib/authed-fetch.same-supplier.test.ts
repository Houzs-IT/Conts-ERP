import { beforeEach, describe, expect, test, vi } from "vitest";
import { AUTH_TOKEN_KEY } from "../../../lib/authToken";
import { authedFetch } from "./authed-fetch";
import { registerDialogService, type ConfirmOpts } from "./dialog-service";

/* chew, 21 Dec 2026: a supplier added twice splits what is owed to it, and one bill can be booked on both. */
const onTheList = () => new Response(JSON.stringify({
  error: "same_supplier_name", supplier: { code: "400-K001", name: "KAYU MAJU SDN BHD" },
  message: "400-K001 KAYU MAJU SDN BHD is on the list already.",
}), { status: 409 });
const asked: ConfirmOpts[] = [];
let answer = true;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(AUTH_TOKEN_KEY, "test-token");
  vi.restoreAllMocks();
  asked.length = 0;
  registerDialogService({
    confirm: (o) => { asked.push(o); return Promise.resolve(answer); },
    notify: () => Promise.resolve(),
  });
});
const add = () => authedFetch<{ supplier: { id: string } }>("/suppliers", { method: "POST", body: JSON.stringify({ name: "Kayu Maju", code: "400-K002" }) });

describe("same_supplier_name", () => {
  test("Add a second one sends the same body again with confirmSameName", async () => {
    answer = true;
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(onTheList())
      .mockResolvedValueOnce(new Response(JSON.stringify({ supplier: { id: "s-9" } }), { status: 201 }));
    expect((await add()).supplier.id).toBe("s-9");
    expect(asked[0]).toMatchObject({ title: "Is this supplier on the list already?", body: "400-K001 KAYU MAJU SDN BHD is on the list already." });
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ name: "Kayu Maju", code: "400-K002", confirmSameName: true });
  });

  test("Go back adds nothing and names the one to use", async () => {
    answer = false;
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(onTheList());
    await expect(add()).rejects.toThrow("No second supplier was added. Use 400-K001 KAYU MAJU SDN BHD.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
