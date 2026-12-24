export const ADD_LINE_HASH = '#add-line';

export const ADD_LINE_LABEL = 'Add line';

export const addLineHref = (base: string): string => {
  const [path, query = ''] = base.split('#')[0].split('?');
  const params = new URLSearchParams(query);
  params.set('edit', '1');
  return `${path}?${params.toString()}${ADD_LINE_HASH}`;
};

export const wantsAddLine = (location: string | null | undefined): boolean => {
  const s = String(location ?? '');
  const at = s.indexOf('#');
  const hash = at === -1 ? (s.startsWith('#') ? s : '') : s.slice(at);
  return hash === ADD_LINE_HASH;
};

export const consumedAddLine = (location: string): string => location.split('#')[0];
