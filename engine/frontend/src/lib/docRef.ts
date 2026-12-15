import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient, type QueryKey, type UseQueryResult } from "@tanstack/react-query";
import { UUID_RE } from "../hooks/useStaffLookup";
import { retryUnlessClientError } from "./retryPolicy";

export type DocRefSpec<Detail> = {
  detailKey: (recordId: string) => QueryKey;
  refKey: (docNumber: string) => QueryKey;
  fetchDetail: (ref: string) => Promise<Detail>;
  recordIdOf: (detail: Detail) => string;
  docNumberOf: (detail: Detail) => string | null | undefined;
  pagePath: (ref: string) => string;
};

export const isRecordId = (ref: string): boolean => UUID_RE.test(ref);

export function useDocByRef<Detail>(spec: DocRefSpec<Detail>, ref: string | null): UseQueryResult<Detail> {
  const queryClient = useQueryClient();
  const knownRecordId = ref && !isRecordId(ref) ? queryClient.getQueryData<string>(spec.refKey(ref)) ?? null : ref;
  const lookupRef = knownRecordId ?? ref ?? "";
  return useQuery({
    queryKey: spec.detailKey(lookupRef),
    queryFn: async () => {
      const detail = await spec.fetchDetail(lookupRef);
      if (ref && !knownRecordId) {
        const recordId = spec.recordIdOf(detail);
        queryClient.setQueryData(spec.refKey(ref), recordId);
        queryClient.setQueryData(spec.detailKey(recordId), detail);
      }
      return detail;
    },
    enabled: !!ref,
    staleTime: 30_000,
    retry: retryUnlessClientError,
    retryDelay: 800,
  });
}

export function useDocNumberInAddress<Detail>(spec: DocRefSpec<Detail>, ref: string | undefined, detail: Detail | undefined): void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const docNumber = detail ? spec.docNumberOf(detail) : null;
  const recordId = detail ? spec.recordIdOf(detail) : null;
  useEffect(() => {
    if (!ref || !docNumber || !recordId || ref === docNumber) return;
    queryClient.setQueryData(spec.refKey(docNumber), recordId);
    navigate(`${spec.pagePath(docNumber)}${window.location.search}`, { replace: true });
  }, [ref, docNumber, recordId, spec, queryClient, navigate]);
}
