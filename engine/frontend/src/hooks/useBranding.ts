import { useEffect } from "react";
import { useQuery } from "./useQuery";
import { api } from "../api/client";
import {
  type Branding,
  HOUZS_COMPANY_CODE,
  defaultBrandingForCompany,
  ensureBrandingLogoLoaded,
  hostDefaultCompanyCode,
  normalizeBranding,
  setBrandingCache,
  shortCompanyName,
} from "../lib/branding";

interface BrandingResponse {
  branding?: unknown;
  companyCode?: string | null;
  company_code?: string | null;
}

export type BrandingWithCompany = Branding & { companyCode: string };

export function useBranding(): BrandingWithCompany {
  const q = useQuery<BrandingResponse>("/api/branding", () => api.get("/api/branding"), [], {
    staleTime: 10 * 60_000,
  });

  const companyCode = (
    (q.data?.companyCode ?? q.data?.company_code)?.trim() ||
    hostDefaultCompanyCode()
  ).toUpperCase();
  const branding = q.data
    ? normalizeBranding(q.data.branding, defaultBrandingForCompany(companyCode))
    : defaultBrandingForCompany(companyCode);

  useEffect(() => {
    if (q.data) {
      setBrandingCache(branding, companyCode);
      void ensureBrandingLogoLoaded();
    }
  }, [q.data, branding, companyCode]);

  useEffect(() => {
    document.title =
      companyCode === HOUZS_COMPANY_CODE
        ? "The Conts ERP"
        : `${shortCompanyName(branding.companyName)} ERP`;
  }, [companyCode, branding.companyName]);

  return { ...branding, companyCode };
}
