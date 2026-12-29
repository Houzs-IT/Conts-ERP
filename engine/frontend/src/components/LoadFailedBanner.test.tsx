import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { LoadFailedBanner } from "./LoadFailedBanner";

const LINE = /Some information could not be loaded/;

function Page({ name, read }: { name: string; read: () => Promise<string> }) {
  const q = useQuery({ queryKey: [name], queryFn: read });
  return <p>{q.data ?? ""}</p>;
}

const show = (name: string, read: () => Promise<string>) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Page name={name} read={read} />
      <LoadFailedBanner />
    </QueryClientProvider>,
  );

describe("LoadFailedBanner", () => {
  it("says so when a read of the open page fails, and goes once it loads", async () => {
    let fail = true;
    show("orders", async () => {
      if (fail) throw new Error("down");
      return "loaded";
    });
    await screen.findByText(LINE);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("loaded");
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("stays quiet about a part the person may not see", async () => {
    let asked = false;
    show("production-order-links", async () => {
      asked = true;
      throw Object.assign(new Error("Your role cannot open this."), { status: 403 });
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(true);
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("stays quiet about a background read", async () => {
    let asked = false;
    show("notifications", async () => {
      asked = true;
      throw new Error("down");
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(asked).toBe(true);
    expect(screen.queryByText(LINE)).toBeNull();
  });
});
