import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NotificationItem } from "../hooks/useNotifications";

const { notificationFeed } = vi.hoisted(() => ({
  notificationFeed: { current: [] as NotificationItem[] },
}));

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ user: { id: 7 } }),
}));

vi.mock("../hooks/useNotifications", () => ({
  useNotifications: () => ({
    feed: notificationFeed.current,
    totalUnread: 0,
    unreadByProject: {},
    loadFailed: false,
    reload: () => {},
    markAllRead: async () => ({ ok: 0, failed: 0 }),
  }),
}));

import { MobileInbox } from "./MobileInbox";

afterEach(cleanup);

function projectNotification(id: number, projectId: number, projectName: string): NotificationItem {
  return {
    id,
    project_id: projectId,
    project_code: null,
    project_name: projectName,
    brand: null,
    action: "created",
    from_value: null,
    to_value: null,
    note: null,
    user_id: null,
    user_name: null,
    user_email: null,
    user_profile_pic_r2_key: null,
    created_at: "2026-08-14T02:00:00Z",
    project_start_date: null,
    project_end_date: null,
  };
}

function rowButton(projectName: string): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>("button", { name: new RegExp(projectName) });
}

describe("MobileInbox rows open their record", () => {
  it.each([
    ["Alpha Residence", 101],
    ["Beta Tower", 202],
  ])("calls onOpen once with project_id of the tapped row (%s)", (projectName, projectId) => {
    notificationFeed.current = [
      projectNotification(1, 101, "Alpha Residence"),
      projectNotification(2, 202, "Beta Tower"),
    ];
    const onOpen = vi.fn<(notification: NotificationItem) => void>();
    render(<MobileInbox onOpen={onOpen} />);

    rowButton(projectName).click();

    expect(onOpen).toHaveBeenCalledOnce();
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ project_id: projectId }));
  });

  it("renders the row as a disabled button when no onOpen is passed", () => {
    notificationFeed.current = [projectNotification(1, 101, "Alpha Residence")];
    render(<MobileInbox />);

    expect(rowButton("Alpha Residence").disabled).toBe(true);
  });
});

describe("MobileInbox feed", () => {
  it("is loaded by the phone shell, which never renders the desktop App", () => {
    const phoneShell = readFileSync(join(process.cwd(), "src/mobile/MobileApp.tsx"), "utf8");
    expect(phoneShell).toMatch(/<NotificationsProvider>\s*<MobileAppInner \/>\s*<\/NotificationsProvider>/);
  });
});
