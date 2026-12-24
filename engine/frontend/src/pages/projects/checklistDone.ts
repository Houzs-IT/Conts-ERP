export function itemComplete(i: { status?: string | null; review_status?: string | null }): boolean {
  return i.status === "done" || i.status === "na" || i.review_status === "approved";
}
