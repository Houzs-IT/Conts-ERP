import type { ReactNode } from "react";
import { useAuth } from "../auth/AuthContext";

export function Gate({
  perm,
  anyPerm,
  allPerm,
  fallback = null,
  children,
}: {
  perm?: string;
  anyPerm?: readonly string[];
  allPerm?: readonly string[];
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { can, canAny, canAll } = useAuth();
  if (perm && !can(perm)) return <>{fallback}</>;
  if (anyPerm && !canAny(anyPerm)) return <>{fallback}</>;
  if (allPerm && !canAll(allPerm)) return <>{fallback}</>;
  return <>{children}</>;
}
