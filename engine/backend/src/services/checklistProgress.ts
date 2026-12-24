export function checklistRowDone(r: { status?: string | null; review_status?: string | null }): boolean {
  return r.status === "done" || r.review_status === "approved";
}
