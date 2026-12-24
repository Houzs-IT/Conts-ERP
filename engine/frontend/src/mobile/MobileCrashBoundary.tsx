import { type ReactNode } from "react";
import { LazySlot } from "../components/LazySlot";

export function MobileCrashBoundary({
  resetKey,
  fallback,
  children,
}: {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  return (
    <LazySlot resetKey={resetKey} fallback={fallback}>
      {children}
    </LazySlot>
  );
}
