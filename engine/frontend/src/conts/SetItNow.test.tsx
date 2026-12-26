// "Set it now" on the screen: in the message a refused Post now or Check shows, and beside an inline refusal
// (Confirm received, bank reconciliation's confirm). Each opens the page that clears the refusal.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { NotifyProvider, useNotify } from "../vendor/scm/components/NotifyDialog";
import { SetItNow } from "./SetItNow";
import { failureNotice } from "./setupPages";

const noLetter = Object.assign(
  new Error("310-0010 has no voucher letter yet, so nothing was posted. Set its letter on Bank and voucher numbering, then post again."),
  { status: 409, body: JSON.stringify({ error: "bank_letter_missing", message: "310-0010 has no voucher letter yet." }) },
);
const otherRefusal = Object.assign(new Error("Only a draft can be posted."), { status: 409, body: JSON.stringify({ error: "not_draft" }) });

function PostNow({ err }: { err: unknown }) {
  const notify = useNotify();
  return <button type="button" onClick={() => { void notify(failureNotice("Post now failed", err)); }}>Post now</button>;
}

const draw = (page: ReactNode) => render(
  <MemoryRouter initialEntries={["/scm/payment-vouchers/pv-1"]}>
    <NotifyProvider>
      <Routes>
        <Route path="/scm/payment-vouchers/:id" element={page} />
        <Route path="/scm/settlement-setup" element={<h1>Bank and voucher numbering</h1>} />
      </Routes>
    </NotifyProvider>
  </MemoryRouter>,
);

describe("Set it now", () => {
  it("the refused Post now's message opens Bank and voucher numbering and closes as it goes", async () => {
    draw(<PostNow err={noLetter} />);
    fireEvent.click(screen.getByText("Post now"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("310-0010 has no voucher letter yet");
    const link = screen.getByRole("link", { name: "Set it now" });
    expect(link.getAttribute("href")).toBe("/scm/settlement-setup");
    fireEvent.click(link);
    expect(await screen.findByRole("heading", { name: "Bank and voucher numbering" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("any other refusal's message has OK alone", async () => {
    draw(<PostNow err={otherRefusal} />);
    fireEvent.click(screen.getByText("Post now"));
    await screen.findByRole("dialog");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "OK" })).toBeTruthy();
  });

  it("beside an inline refusal it is a link to the page, and nothing for any other failure", () => {
    draw(<p>{noLetter.message} <SetItNow err={noLetter} /> <SetItNow err={otherRefusal} /> <SetItNow err={null} /></p>);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe("Set it now");
    expect(links[0]?.getAttribute("href")).toBe("/scm/settlement-setup");
    fireEvent.click(links[0]!);
    expect(screen.getByRole("heading", { name: "Bank and voucher numbering" })).toBeTruthy();
  });
});
