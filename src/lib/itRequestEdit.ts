export function canEditRequest(status: string, assigneeName: string | null): boolean {
  return status === 'open' && assigneeName === null;
}

export function editRequestCall(code: string, title: string, details: string): { path: string; body: { title: string; description: string } } {
  return { path: `/it-support/tickets/${encodeURIComponent(code)}`, body: { title: title.trim(), description: details.trim() } };
}
