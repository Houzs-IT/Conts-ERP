export interface CarrierLinkInput {
  threeplCompanyId?: string | null;
  ownFlag?: boolean;
  currentCarrierId?: string | null;
}

export interface CarrierLinkPatch {
  carrierId?: string | null;
  ownFlag?: boolean;
  conflict?: 'own_flag_while_linked';
}

export function resolveCarrierLink(input: CarrierLinkInput): CarrierLinkPatch {
  const { threeplCompanyId, ownFlag, currentCarrierId } = input;

  if (threeplCompanyId === undefined) {
    if (ownFlag === undefined) return {};
    if (ownFlag === true && currentCarrierId) return { conflict: 'own_flag_while_linked' };
    return { ownFlag };
  }
  if (threeplCompanyId === null || threeplCompanyId === '') {
    return ownFlag === undefined ? { carrierId: null } : { carrierId: null, ownFlag };
  }
  return { carrierId: threeplCompanyId, ownFlag: false };
}

export function carrierLinkForInsert(
  input: CarrierLinkInput,
  defaultOwn = true,
): { carrierId: string | null; ownFlag: boolean } {
  const patch = resolveCarrierLink(input);
  return {
    carrierId: patch.carrierId ?? (typeof input.threeplCompanyId === 'string' && input.threeplCompanyId !== ''
      ? input.threeplCompanyId
      : null),
    ownFlag: patch.ownFlag ?? input.ownFlag ?? defaultOwn,
  };
}
