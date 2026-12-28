export const closePrompt = (docNumber: string) => ({
  title: `Stop chasing the rest of ${docNumber}?`,
  body:
    "The order stays, and everything already delivered and invoiced still counts. "
    + "What has not shipped will no longer be chased, and no new delivery order or "
    + "purchase order can be raised from it. This is not a cancellation.",
  confirmLabel: "Close remaining",
});

export function makeCloseAction(deps: {
  askConfirm: (o: { title: string; body: string; confirmLabel: string }) => Promise<boolean>;
  notify: (o: { title: string; body: string; tone: "error" }) => void;
  mutate: (
    /* `expectedStatus` is REQUIRED, matching the mutation's own signature. It is
       the optimistic-CAS term, so an omittable one would mean a caller that
       forgot it silently overwrote whatever the row had moved to — the repo's
       standing rule about a parameter that DECIDES something. */
    vars: { docNo: string; status: string; expectedStatus: string | null },
    opts: { onError: (e: unknown) => void },
  ) => void;
}) {
  return async (row: { doc_no: string; status?: string | null }): Promise<void> => {
    if (!(await deps.askConfirm(closePrompt(row.doc_no)))) return;
    deps.mutate({ docNo: row.doc_no, status: "CLOSED", expectedStatus: row.status ?? null }, {
      onError: (e) => deps.notify({
        title: "Not closed",
        body: e instanceof Error ? e.message : "Something went wrong.",
        tone: "error",
      }),
    });
  };
}
