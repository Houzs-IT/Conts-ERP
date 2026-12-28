import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { identityStorageKey } from "../lib/storageIdentity";
import { booleanPreference, useIdentityPreference } from "./useIdentityPreference";
import { buildDigest, localToday, seenKey, type PendingDigest, type PendingRow } from "./pendingDigest";

const PAGE = 100;

export type PendingReminder = {
  digest: PendingDigest | null;
  open: boolean;
  acknowledge: () => void;
  postpone: () => void;
  armMyPendingFilter: () => void;
};

export function usePendingReminder(): PendingReminder {
  const { user } = useAuth();
  const today = localToday();
  const base = identityStorageKey("pending-reminder");
  const key = seenKey(base, today);

  const [acked, setAcked] = useState<boolean>(() => {
    try {
      return !!key && localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const [postponed, setPostponed] = useState(false);

  const q = useQuery<{ data: PendingRow[]; total: number }>({
    queryKey: ["pending-reminder", user?.id ?? 0, today],
    queryFn: () => api.get(`/api/projects?my_pending=1&per_page=${PAGE}&page=1`),
    enabled: !!user?.id && !acked,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const digest = useMemo(
    () => (q.data?.data ? buildDigest(q.data.data, today) : null),
    [q.data, today],
  );

  const acknowledge = useCallback(() => {
    setAcked(true);
    try {
      if (key) localStorage.setItem(key, "1");
    } catch {
      // Storage unavailable (private window): the reminder simply returns on
      // the next load rather than being lost — the safer direction.
    }
  }, [key]);

  const postpone = useCallback(() => setPostponed(true), []);

  const [, setMyPending] = useIdentityPreference("projects:myPending", false, booleanPreference);
  const armMyPendingFilter = useCallback(() => setMyPending(true), [setMyPending]);

  return {
    digest,
    open: !acked && !postponed && !!digest && digest.total > 0,
    acknowledge,
    postpone,
    armMyPendingFilter,
  };
}
