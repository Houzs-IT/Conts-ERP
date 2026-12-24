export interface PoLineShape {
  id: string;
  so_item_id: string | null;
  allocationCount: number;
  sourceAcDtlKey: number | null;
  sourceSoDocNo: string | null;
  sourceSoInBook: boolean;
  itemCode?: string | null;
  sourceItemCode?: string | null;
}

export type PoTransferShape =
  | { kind: 'transfer'; dtlKeys: number[]; fromSoDocNo: string }
  /**
   * The sales order is not in the account book YET, so its line keys do not
   * exist yet either. This is a transfer that cannot be addressed at this
   * instant — NOT a document that can never be one.
   *
   * The distinction is the whole point. `create` used to swallow this case, and
   * a purchase order raised in the same minute as its sales order silently
   * became a create with no link to it in the book. Measured on production
   * 2026-08-25: HC-PO-2608-007 from HC-SO-2608-008. The five before it
   * transferred correctly — they were raised long enough afterwards. A race,
   * not a rule, and a create is the one answer that cannot be taken back.
   */
  | { kind: 'wait'; fromSoDocNo: string; reason: string }
  | { kind: 'create'; reason: string };

export function poTransferShape(lines: readonly PoLineShape[]): PoTransferShape {
  if (!lines.length) return { kind: 'create', reason: 'the purchase order has no lines' };

  const consolidated = lines.filter((l) => l.allocationCount > 0).length;
  if (consolidated) {
    return {
      kind: 'create',
      reason:
        `${consolidated} line(s) are consolidated across several sales orders or carry stock `
        + 'quantity, which AutoCount\'s SO-to-PO transfer cannot represent — the source SO '
        + 'numbers go in Ref instead',
    };
  }

  const forStock = lines.filter((l) => l.so_item_id == null).length;
  if (forStock) {
    return {
      kind: 'create',
      reason:
        `${forStock} line(s) are for stock and belong to no sales order, so there is nothing `
        + 'to transfer them from',
    };
  }

  const keylessLines = lines.filter((l) => l.sourceAcDtlKey == null);
  if (keylessLines.length) {
    const waitingOn = [...new Set(keylessLines
      .filter((l) => l.so_item_id != null && !l.sourceSoInBook)
      .map((l) => String(l.sourceSoDocNo ?? '').trim())
      .filter((v) => v !== ''))];
    if (waitingOn.length === 1 && keylessLines.every((l) => l.so_item_id != null && !l.sourceSoInBook)) {
      return {
        kind: 'wait',
        fromSoDocNo: waitingOn[0],
        reason:
          `${keylessLines.length} line(s) come from ${waitingOn[0]}, which is not in the account `
          + 'book yet, so its line keys do not exist yet either. The transfer waits for it rather '
          + 'than becoming a create that could never be linked back.',
      };
    }
    return {
      kind: 'create',
      reason:
        `${keylessLines.length} line(s) name a sales-order line the account book has no key for, so the `
        + 'transfer cannot address them',
    };
  }

  /* DISTINCT keys, because two PO lines pointing at one SO line is the
     consolidated case wearing different clothes — the allocations table is the
     supported way to say that, and a duplicate here means the data disagrees
     with itself. Transferring the same source line twice would double the
     quantity in the account book. */
  const keys = lines.map((l) => l.sourceAcDtlKey as number);
  if (new Set(keys).size !== keys.length) {
    return {
      kind: 'create',
      reason:
        'two purchase lines name the same sales-order line, which a transfer would count twice',
    };
  }

  /* THE SAME PRODUCT ON BOTH SIDES — docs/bugs/0672 site 13.
     Every refusal above is about CARDINALITY or PRESENCE: how many lines, how
     many keys, how many source documents, whether the book has seen them. None
     asked whether the purchase-order line and the sales-order line it names are
     the same thing.

     The transfer is executed as `doc.DocTransfer(dtlKeys)`, and the key is the
     ONLY handle — `composeEdit` even strips ItemCode off a keyed line, so
     nothing in flight could reveal the mistake. A purchase line for a TRION
     naming a REGAL sales line would transfer the REGAL's book line into a
     purchase order for TRIONs, in a licensed account book, silently.

     A BLANK on either side is not agreement; it is the absence of anything to
     agree about, and it falls back too. This file's header states the rule the
     whole module is built on — "every case that is not certainly 1:1 is
     asserted to fall back" — and identity is part of 1:1. The fallback costs a
     link and writes nothing wrong. */
  const norm = (v: string | null | undefined) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  const crossed = lines.filter((l) => {
    const mine = norm(l.itemCode);
    const theirs = norm(l.sourceItemCode);
    return !mine || !theirs || mine !== theirs;
  });
  if (crossed.length) {
    return {
      kind: 'create',
      reason:
        `${crossed.length} line(s) name a sales-order line for a different product, so a transfer `
        + 'would address the wrong line in the account book',
    };
  }

  const sources = [...new Set(lines.map((l) => String(l.sourceSoDocNo ?? '').trim()))];
  if (sources.length !== 1 || sources[0] === '') {
    return {
      kind: 'create',
      reason: sources.length > 1
        ? `the lines come from ${sources.length} different sales orders, and a transfer has one source`
        : 'the source sales order cannot be named',
    };
  }

  return { kind: 'transfer', dtlKeys: keys, fromSoDocNo: sources[0] };
}

export function poSourceSoNos(soDocNos: readonly (string | null | undefined)[]): string | null {
  const seen = [...new Set(
    soDocNos.map((d) => String(d ?? '').trim()).filter((d) => d !== ''),
  )].sort();
  if (!seen.length) return null;
  return seen.join(', ');
}
