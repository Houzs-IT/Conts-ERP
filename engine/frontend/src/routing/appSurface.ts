import { useLocation } from "react-router-dom";

export type AppSurface =
  | "survey"
  | "portal"
  | "doscan"
  | "doscanbasket"
  | "reset"
  | "invite"
  | "privacy"
  | "contractor"
  | "brand"
  | "clientpo"
  | "staff";

export function appSurfaceForPath(pathname: string): AppSurface {
  if (pathname.startsWith("/survey/")) return "survey";
  if (
    pathname === "/track" ||
    pathname.startsWith("/track/") ||
    pathname === "/portal" ||
    pathname.startsWith("/portal/")
  ) return "portal";
  // The printed delivery-order QR. NO LOGIN — the driver opens it with a phone
  // camera and the 64-hex token in the path is the only credential (owner:
  // 「就跟hookka一样」). It must land OUTSIDE AuthGate for the same reason the
  // survey does: a staff sign-in screen in front of it makes the paper useless.
  if (pathname === "/d/scan" || pathname === "/d/scan/") return "doscanbasket";
  if (pathname.startsWith("/d/")) return "doscan";
  // The per-contractor calendar share link. NO LOGIN — a booth contractor opens
  // it and sees only their confirmed events; the token in the path is the only
  // credential. Outside AuthGate for the same reason /d/ is.
  if (pathname.startsWith("/c/")) return "contractor";
  // The per-brand calendar share link — the same no-login token rule, a brand's
  // own events with display floorplan, size and total sales.
  if (pathname.startsWith("/b/")) return "brand";
  if (pathname.startsWith("/cpo/")) return "clientpo";
  if (pathname.startsWith("/reset/")) return "reset";
  if (pathname.startsWith("/invite/")) return "invite";
  if (pathname === "/privacy" || pathname.startsWith("/privacy/")) return "privacy";
  return "staff";
}

export function useAppSurface(): AppSurface {
  return appSurfaceForPath(useLocation().pathname);
}
