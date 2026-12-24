export const sizeLine = (size?: string | null, layout?: string | null) =>
  [size, layout && !(size ?? '').toLowerCase().includes(layout.toLowerCase()) ? layout : null].filter(Boolean).join(' · ');
