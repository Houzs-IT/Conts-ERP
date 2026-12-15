import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useDocByRef, useDocNumberInAddress, type DocRefSpec } from "./docRef";

type FakeDoc = { id: string; number: string; title: string };
const RECORD_ID = "48d6b106-6bbf-4127-805e-f98dd965d31a";
const DOC_NUMBER = "TC-PO-2612-087";

const specWith = (fetchDetail: (ref: string) => Promise<FakeDoc>): DocRefSpec<FakeDoc> => ({
  detailKey: (recordId) => ["fake-detail", recordId],
  refKey: (docNumber) => ["fake-ref", docNumber],
  fetchDetail,
  recordIdOf: (detail) => detail.id,
  docNumberOf: (detail) => detail.number,
  pagePath: (ref) => `/scm/fake/${encodeURIComponent(ref)}`,
});

const harness = (initialPath: string, gcTimeMs = 5 * 60_000) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: gcTimeMs } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
};

describe("a document opened by its number", () => {
  it("loads once by number, then follows the record id, so a save that refreshes by id refreshes the page", async () => {
    let title = "first";
    const fetchDetail = vi.fn(async () => ({ id: RECORD_ID, number: DOC_NUMBER, title }));
    const spec = specWith(fetchDetail);
    const { queryClient, wrapper } = harness("/");
    const { result } = renderHook(() => useDocByRef(spec, DOC_NUMBER), { wrapper });

    await waitFor(() => expect(result.current.data?.title).toBe("first"));
    expect(fetchDetail).toHaveBeenCalledWith(DOC_NUMBER);

    title = "after save";
    await act(() => queryClient.invalidateQueries({ queryKey: spec.detailKey(RECORD_ID) }));
    await waitFor(() => expect(result.current.data?.title).toBe("after save"));
    expect(fetchDetail).toHaveBeenLastCalledWith(RECORD_ID);
  });

  it("stays loaded after the cache would have dropped an unwatched number lookup", async () => {
    const SHORT_GC_TIME_MS = 20;
    const spec = specWith(async () => ({ id: RECORD_ID, number: DOC_NUMBER, title: "po" }));
    const { wrapper } = harness("/", SHORT_GC_TIME_MS);
    const { result, rerender } = renderHook(() => useDocByRef(spec, DOC_NUMBER), { wrapper });
    await waitFor(() => expect(result.current.data?.id).toBe(RECORD_ID));
    await new Promise((resolve) => setTimeout(resolve, SHORT_GC_TIME_MS * 5));
    rerender();
    expect(result.current.data?.id).toBe(RECORD_ID);
  });

  it("an unknown number shows the load error instead of loading forever", async () => {
    const spec = specWith(async () => { throw new Error("Purchase order TC-PO-2612-999 was not found."); });
    const { wrapper } = harness("/");
    const { result } = renderHook(() => useDocByRef(spec, "TC-PO-2612-999"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toContain("not found");
  });
});

describe("the address of an opened document", () => {
  const useAddressAfterOpening = (spec: DocRefSpec<FakeDoc>, ref: string) => {
    const detail = useDocByRef(spec, ref);
    useDocNumberInAddress(spec, ref, detail.data);
    return { pathname: useLocation().pathname, isLoaded: !!detail.data };
  };

  it("an id link moves to the number, keeps ?edit=1, and does not load the document again", async () => {
    const fetchDetail = vi.fn(async () => ({ id: RECORD_ID, number: DOC_NUMBER, title: "po" }));
    const spec = specWith(fetchDetail);
    const { wrapper } = harness(`/scm/fake/${RECORD_ID}?edit=1`);
    const { result } = renderHook(() => useAddressAfterOpening(spec, RECORD_ID), { wrapper });
    await waitFor(() => expect(result.current.pathname).toBe(`/scm/fake/${DOC_NUMBER}`));
    expect(fetchDetail).toHaveBeenCalledTimes(1);
  });

  it("keeps the id address when the number would not survive in an address", async () => {
    const spec = specWith(async () => ({ id: RECORD_ID, number: "OB-PV 12/3", title: "voucher" }));
    const { wrapper } = harness(`/scm/fake/${RECORD_ID}`);
    const { result } = renderHook(() => useAddressAfterOpening(spec, RECORD_ID), { wrapper });
    await waitFor(() => expect(result.current.isLoaded).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(result.current.pathname).toBe(`/scm/fake/${RECORD_ID}`);
  });

  it("a number link stays as it is", async () => {
    const spec = specWith(async () => ({ id: RECORD_ID, number: DOC_NUMBER, title: "po" }));
    const { wrapper } = harness(`/scm/fake/${DOC_NUMBER}`);
    const { result } = renderHook(() => useAddressAfterOpening(spec, DOC_NUMBER), { wrapper });
    await waitFor(() => expect(result.current.pathname).toBe(`/scm/fake/${DOC_NUMBER}`));
  });
});
