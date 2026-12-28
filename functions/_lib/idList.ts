/** ?ids=a,b,c: exact record ids to list, 100 at most. */
export const idList = (url: URL): string[] =>
  [...new Set((url.searchParams.get('ids') ?? '').split(',').map(x => x.trim()).filter(x => x && x.length <= 120))].slice(0, 100);
