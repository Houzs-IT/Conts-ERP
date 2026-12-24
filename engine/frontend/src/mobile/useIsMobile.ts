import { useEffect, useState } from "react";

export function useIsMobile(breakpoint = 1024): boolean {
  const forced = readForcedOverride();
  const touchDevice = typeof window !== "undefined" && isTouchDevice();
  const [mobile, setMobile] = useState(
    () => forced ?? (touchDevice && typeof window !== "undefined" && window.innerWidth < breakpoint),
  );
  useEffect(() => {
    if (forced != null) {
      setMobile(forced);
      return;
    }
    if (!touchDevice) {
      setMobile(false);
      return;
    }
    const onResize = () => setMobile(window.innerWidth < breakpoint);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [breakpoint, forced, touchDevice]);
  return mobile;
}

function isTouchDevice(): boolean {
  try {
    return (
      window.matchMedia("(pointer: coarse)").matches ||
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    );
  } catch {
    return false;
  }
}

function readForcedOverride(): boolean | null {
  if (typeof window === "undefined") return null;
  try {
    const q = new URLSearchParams(window.location.search).get("mobile");
    localStorage.removeItem("hz_force_mobile");
    if (q === "1") sessionStorage.setItem("hz_force_mobile", "1");
    else if (q === "0") sessionStorage.removeItem("hz_force_mobile");
    if (sessionStorage.getItem("hz_force_mobile") === "1") return true;
    if (q === "0") return false;
    return null;
  } catch {
    return null;
  }
}
