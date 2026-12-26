import type { CSSProperties } from 'react';

export const TOP_CENTRE: CSSProperties = { top: 16, left: '50%' };

/** Where the toasts stand (components/Toast.tsx). Over an open side drawer, top centre hid the drawer's own header, its
 *  guest and reference (walk W7-19): with room beside the drawer they centre in that room; on a phone, where the drawer
 *  fills the screen, they sit just under its header. */
export function toastPlace(drawer: { left: number; headerBottom: number | null } | null): CSSProperties {
  if (!drawer) return TOP_CENTRE;
  // A toast is 290 to 390 px wide: room for one beside the drawer, with 16 px either side.
  if (drawer.left >= 322) return { top: 16, left: drawer.left / 2, maxWidth: drawer.left - 32 };
  return { top: drawer.headerBottom != null ? Math.round(drawer.headerBottom) + 8 : 16, left: '50%' };
}
