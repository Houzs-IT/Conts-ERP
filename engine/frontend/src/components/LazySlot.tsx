import { Suspense, type ReactNode } from "react";
import { ChunkReloadBoundary } from "./RouteFallback";

export function LazySlot({
  resetKey,
  fallback,
  children,
}: {
  resetKey: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  return (
    <ChunkReloadBoundary resetKey={resetKey}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ChunkReloadBoundary>
  );
}
