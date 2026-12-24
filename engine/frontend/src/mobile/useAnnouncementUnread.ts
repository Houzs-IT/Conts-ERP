import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import {
  announcementFeedKey,
  type BannerResponse,
  type BannerScope,
} from "../components/useAnnouncementBanner";

function useScopeUnread(scope: BannerScope): number {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: announcementFeedKey(scope),
    queryFn: () =>
      api.get<BannerResponse>(`/api/announcements/banner?scope=${scope}`),
    staleTime: 180_000,
    refetchInterval: 180_000,
    enabled: !!user?.id,
  });
  const acked = new Set(data?.ackedIds ?? []);
  return (data?.data ?? []).filter((a) => !acked.has(a.id)).length;
}

export function useAnnouncementUnread(): number {
  const human = useScopeUnread("human");
  const system = useScopeUnread("system");
  return human + system;
}
