import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SignedTermsEditor } from "./renovationSignedTerms";
import type { BillingView } from "./renovationSoInstalments";

const payment = (seq: number) => ({ id: `p${seq}`, seq, label: `Payment ${seq}`, pctBp: 5000, amountSen: 50_000, bill: null });
const view: BillingView = { receivedSen: 0, revisedContractSen: 100_000, instalments: [payment(1), payment(2)] };

describe("payment terms on a signed order", () => {
  it("keeps Save off while the amounts do not equal the order total", () => {
    render(<QueryClientProvider client={new QueryClient()}><SignedTermsEditor docNo="SO-1" view={view} onClose={() => {}} onError={() => {}} /></QueryClientProvider>);
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    expect(save.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Amount in RM, Payment 1"), { target: { value: "400" } });
    expect(save.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("RM 100.00 still to place");
  });
});
