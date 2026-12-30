import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { apiPost } = vi.hoisted(() => ({ apiPost: vi.fn(async () => ({ ok: true })) }));
vi.mock("../api/client", () => ({ api: { post: apiPost } }));

import { ReportMessage } from "./ReportMessage";
import { agreedToPostingRules } from "../lib/postingRules";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ReportMessage", () => {
  it("sends the chosen reason and says it went to the management", async () => {
    render(<ReportMessage projectId={3} activityId={9} />);
    fireEvent.click(screen.getByRole("button", { name: "Report this person" }));
    fireEvent.click(screen.getByLabelText("Sexual"));
    fireEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect((await screen.findByRole("status")).textContent).toBe("Thank you. Your report was sent to the management.");
    expect(apiPost).toHaveBeenCalledWith("/api/projects/3/activity/9/report", { about: "person", reason: "sexual", note: "" });
  });

  it("asks for the rules once per person", async () => {
    const confirm = vi.fn(async () => true);
    expect(await agreedToPostingRules(7, confirm)).toBe(true);
    expect(await agreedToPostingRules(7, confirm)).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});
