export type DpJobType =
  | 'DELIVERY' | 'PICKUP' | 'SERVICE' | 'SETUP' | 'DISMANTLE' | 'SUPPLIER_PICKUP'
  | 'INSPECTION' | 'TRANSFER' | 'LORRY_SERVICE';
export type DpPartyType = 'CUSTOMER' | 'SUPPLIER' | 'VENUE' | 'WAREHOUSE' | 'WORKSHOP';

export interface DpPartySnapshot {
  party_type: DpPartyType;
  party_name: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  city: string | null;
  postcode: string | null;
  state: string | null;
}

export function partyTypeFor(jobType: DpJobType): DpPartyType {
  switch (jobType) {
    case 'SUPPLIER_PICKUP': return 'SUPPLIER';
    case 'SETUP':
    case 'DISMANTLE': return 'VENUE';
    case 'TRANSFER': return 'WAREHOUSE';
    case 'LORRY_SERVICE': return 'WORKSHOP';
    default: return 'CUSTOMER';
  }
}

const s = (v: unknown): string | null => {
  const t = (v == null ? '' : String(v)).trim();
  return t === '' ? null : t;
};

export function snapshotFromSo(row: Record<string, unknown>): DpPartySnapshot {
  return {
    party_type: 'CUSTOMER',
    party_name: s(row.debtor_name),
    contact_name: null,
    contact_phone: s(row.phone),
    address1: s(row.address1), address2: s(row.address2), address3: s(row.address3), address4: s(row.address4),
    city: s(row.city), postcode: s(row.postcode),
    state: s(row.customer_state),
  };
}

export function snapshotFromSupplier(row: Record<string, unknown>): DpPartySnapshot {
  const structured = [row.address1, row.address2, row.address3, row.address4].some((v) => s(v) != null);
  return {
    party_type: 'SUPPLIER',
    party_name: s(row.name),
    contact_name: s(row.contact_person) ?? s(row.attention),
    contact_phone: s(row.phone) ?? s(row.mobile),
    address1: structured ? s(row.address1) : s(row.address),
    address2: structured ? s(row.address2) : null,
    address3: structured ? s(row.address3) : null,
    address4: structured ? s(row.address4) : null,
    city: s(row.city),
    postcode: s(row.postcode),
    state: s(row.state),
  };
}

export function snapshotFromProject(
  proj: Record<string, unknown>,
  picUser: Record<string, unknown> | null,
): DpPartySnapshot {
  return {
    party_type: 'VENUE',
    party_name: s(proj.venue) ?? s(proj.organizer),
    contact_name: picUser ? s(picUser.name) : null,
    contact_phone: picUser ? s(picUser.phone) : null,
    address1: s(proj.venue_address), address2: null, address3: null, address4: null,
    city: null, postcode: null,
    state: s(proj.state),
  };
}

export function snapshotFromAssr(row: Record<string, unknown>): DpPartySnapshot {
  return {
    party_type: 'CUSTOMER',
    party_name: s(row.customer_name),
    contact_name: null,
    contact_phone: s(row.phone),
    address1: s(row.addr1), address2: s(row.addr2), address3: s(row.addr3), address4: s(row.addr4),
    city: null, postcode: null,
    state: s(row.location),
  };
}

export function snapshotFromWarehouse(row: Record<string, unknown>): DpPartySnapshot {
  return {
    party_type: 'WAREHOUSE',
    party_name: s(row.name) ?? s(row.code),
    contact_name: null,
    contact_phone: null,
    address1: s(row.location), address2: null, address3: null, address4: null,
    city: s(row.city), postcode: s(row.postcode),
    state: s(row.state),
  };
}

export function snapshotFromWorkshop(row: Record<string, unknown>): DpPartySnapshot {
  return {
    party_type: 'WORKSHOP',
    party_name: s(row.name) ?? s(row.code),
    contact_name: s(row.contact_name),
    contact_phone: s(row.contact_phone) ?? s(row.office_phone),
    address1: s(row.address), address2: null, address3: null, address4: null,
    city: null, postcode: null, state: null,
  };
}

export function snapshotFromWorkshopName(name: unknown): DpPartySnapshot {
  return { ...emptySnapshot('LORRY_SERVICE'), party_name: s(name) };
}

export function emptySnapshot(jobType: DpJobType): DpPartySnapshot {
  return {
    party_type: partyTypeFor(jobType),
    party_name: null, contact_name: null, contact_phone: null,
    address1: null, address2: null, address3: null, address4: null,
    city: null, postcode: null, state: null,
  };
}
