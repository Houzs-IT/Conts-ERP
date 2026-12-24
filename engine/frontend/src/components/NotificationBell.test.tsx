import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationBell } from "./NotificationBell";

const { apiGet, apiPost } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

vi.mock("../api/client", () => ({
  api: { get: apiGet, post: apiPost },
}));

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: 505 } }),
}));

vi.mock("../lib/storageIdentity", () => ({ identityStorageKey: () => null }));

const SYSTEM_PAYLOAD = {
  success: true,
  data: [
    {
      id: "ann-case",
      title: "New service case ASSR/HC/2608/001",
      body: "A new service case has been created and assigned to your team.",
      createdAt: new Date().toISOString(),
      remindedAt: null,
      source: "service_case",
    },
    {
      id: "ann-acked",
      title: "Sales order saved",
      body: "Already read on the phone.",
      createdAt: new Date().toISOString(),
      remindedAt: null,
      source: "scan",
    },
  ],
  ackedIds: ["ann-acked"],
};

vi.mock("../hooks/useNotifications", () => ({
  useNotifications: () => ({
    feed: [],
    unreadByProject: {},
    totalUnread: 3,
    loadFailed: false,
    reload: vi.fn(),
    markAllRead: vi.fn(async () => ({ ok: 0, failed: 0 })),
    pointsBalance: 0,
    giftingBalance: 0,
    currentStreak: 0,
  }),
}));

vi.mock("react-router-dom", () => ({
  Link: ({ children, ...props }: { children?: unknown } & Record<string, unknown>) => (
    <a {...(props as Record<string, never>)}>{children as never}</a>
  ),
}));

vi.mock("./Avatar", () => ({ Avatar: () => null }));

async function openBell() {
  fireEvent.click(screen.getByRole("button", { name: /Notifications/ }));
  await screen.findByRole("tab", { name: /System/ });
}

function renderBell() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <NotificationBell collapsed={false} />
    </QueryClientProvider>,
  );
}

describe("NotificationBell — system notices section", () => {
  beforeEach(() => {
    apiGet.mockReset();
    apiPost.mockReset();
    apiGet.mockImplementation((url: string) =>
      url.includes("scope=system")
        ? Promise.resolve(SYSTEM_PAYLOAD)
        : Promise.resolve({ success: true, data: [], ackedIds: [] }),
    );
    apiPost.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    cleanup();
  });

  it("asks for the BELL slice, lists un-acked system notices, and counts them into the badge", async () => {
    renderBell();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Notifications · 4 unread" }),
      ).toBeTruthy(),
    );
    expect(apiGet).toHaveBeenCalledWith("/api/announcements/banner?scope=system");

    await openBell();
    expect(screen.getByRole("tab", { name: /System/ })).toBeTruthy();
    expect(screen.getByText("Service case")).toBeTruthy();
    expect(screen.getByText("New service case ASSR/HC/2608/001")).toBeTruthy();
    expect(screen.queryByText("Sales order saved")).toBeNull();
  });

  it("Mark read acks the notice server-side and settles the row + badge immediately", async () => {
    renderBell();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Notifications · 4 unread" }),
      ).toBeTruthy(),
    );

    await openBell();
    fireEvent.click(screen.getByRole("button", { name: /Mark read/ }));

    await waitFor(() =>
      expect(apiPost).toHaveBeenCalledWith("/api/announcements/ann-case/ack"),
    );
    expect(screen.queryByText("New service case ASSR/HC/2608/001")).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Notifications · 3 unread" }),
      ).toBeTruthy(),
    );
  });
});
