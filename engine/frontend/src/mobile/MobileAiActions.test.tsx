import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";

const { get, post, success } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), success: vi.fn() }));
vi.mock("../api/client", () => ({ api: { get, post } }));
vi.mock("../hooks/useToast", () => ({ useToast: () => ({ success, error: vi.fn() }) }));

import { MobileAiActions } from "./MobileAiActions";

const waiting = { id: "a1", action: "Cancel sales order", actionId: "x", route: "POST /x", target: ["SO-1"], changes: [{ field: "status", before: "open", after: "cancelled" }], proposedVia: "Claude", proposedAt: "2026-12-25T01:00:00Z", expiresAt: "2099-12-26T01:00:00Z", expired: false };

beforeEach(() => {
  [get, post, success].forEach((f) => f.mockReset());
  post.mockResolvedValue({ ok: true });
  get.mockImplementation(async (path: string) =>
    path === "/api/ai-actions/apps" ? { items: [{ id: "t1", app: "Claude", connectedAt: "2026-12-01T00:00:00Z" }] } : { items: [waiting] });
});

const show = (onBack = vi.fn()) => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MobileAiActions onBack={onBack} />
    </QueryClientProvider>,
  );
  return onBack;
};

test("the phone lists what waits for Approve and approves it", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Approve" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/api/ai-actions/a1/approve"));
});

test("the phone lists the person's AI apps and disconnects one", async () => {
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/api/ai-actions/apps/t1/disconnect"));
  expect(success).toHaveBeenCalledWith("Claude is disconnected.");
});

test("Back leaves the page", () => {
  const back = show();
  fireEvent.click(screen.getByRole("button", { name: /Back/ }));
  expect(back).toHaveBeenCalled();
});
