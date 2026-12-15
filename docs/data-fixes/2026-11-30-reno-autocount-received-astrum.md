# APPLIED 30 Nov 2026 — AutoCount collection on the ASTRUM contracts opened 27 Nov

chew, 30 Nov 2026: "我说了我不理contract 多少钱，收款要对". ASTRUM R-16-22 (TC-SO-2611-044) read RM 1,024.95 paid, while
AutoCount holds three earlier receipts on it. The contracts opened from Jin Ni's quotations on 27 Nov came after the
25 Nov round (2026-11-25-reno-autocount-received.md), so their AutoCount money was never set.

Source: the same AutoCount `Ar Collection.xlsx`, ORs per unit, all dated before go-live (16/11/2026). None of the
payments recorded in the ERP on these orders is in that list, so nothing counts twice. #1382 (migration 0402) made the
SO list and the payment cards count a collection on a contract AutoCount never invoiced. Set through
`POST /accounting/renovation-opening/autocount-received`: dry run clean, 7 rows applied.

| SO | Unit | AutoCount ORs | AutoCount collected | Paid now (with ERP payments) |
|---|---|---|---|---|
| TC-SO-2611-043 | ASTRUM R-13-03 | OR-003706, OR-004604 | 10,249.50 | 10,249.50 |
| TC-SO-2611-044 | ASTRUM R-16-22 | OR-003868, OR-004374, OR-004375, OR-004595 | 19,474.05 | 20,499.00 |
| TC-SO-2611-045 | ASTRUM R-21-18 | OR-003854, OR-004592, OR-004594, OR-004597 | 12,299.40 | 12,299.40 |
| TC-SO-2611-047 | ASTRUM S-25-20 | OR-003919, OR-003920, OR-004383, OR-004601 | 19,474.05 | 20,499.00 |
| TC-SO-2611-049 | ASTRUM R-29-27 | OR-003684, OR-004411, OR-004606 | 19,474.05 | 19,474.05 |
| TC-SO-2611-050 | ASTRUM R-52-29 | OR-003836, OR-004412, OR-004605 | 20,774.05 | 20,774.05 |
| TC-SO-2611-051 | ASTRUM A-17-20 | OR-003820 | 2,600.00 | 15,600.00 |

Checked after: the billing view and the SO list read the "Paid now" column; TC-SO-2611-044's page shows the 1st to 3rd
payments paid and RM 1,000.00 to collect. R-29-27, R-52-29 and A-17-20 have no contract price yet (RM 0), so they read
a negative balance until the price is set.

To undo a row, send it again with `receivedSen: null`.

Not changed:
- QUAVER A-27-16 (TC-SO-2611-042): OR-004369 RM 1,000 (drawing) belongs to the older TC-SO-2610-004.
- R-16-22: OR-004595 is RM 7,174.65, but the bank received RM 4,174.65 on 6/11 (bank recon, both unmatched). For chew.
- No renovation contract record yet, so the endpoint refuses them: TC-SO-2611-052 R-52-28 (2,049.90), -053 R-22-13
  (2,049.90), -054 SKYLINE EMBASSY A-53-01 (1,000), -055 B-13A-07 (21,100), -057 M ASTRA A-26-05 (38,000), -059
  R-33A-12 (1,980), -060 R-35-25 (2,049.90), -061 R-12-27 (2,049.90); and -040 A-17-01 / -041 A-20-01 (7,429.60 each,
  ORs dated 19/11, after go-live).

## Second round, same day: the standard orders (no renovation contract)

chew: "那8张补". #1393 (migration 0403, `scm.so_autocount_received`) lets the same endpoint set AutoCount's collection on an
order with no renovation contract; the SO list counts it and the SO page shows it as paid before go-live. Dry run clean,
8 rows applied. Source: the same `Ar Collection.xlsx`, ORs before go-live; none of the ERP payments on these orders is
in it.

| SO | Unit | AutoCount ORs | AutoCount collected | Paid now (with ERP payments) |
|---|---|---|---|---|
| TC-SO-2611-052 | ASTRUM R-52-28 | OR-003835 | 2,049.90 | 2,049.90 |
| TC-SO-2611-053 | ASTRUM R-22-13 | OR-003591 | 2,049.90 | 2,049.90 |
| TC-SO-2611-054 | SKYLINE EMBASSY A-53-01 | OR-004607 | 1,000.00 | 1,000.00 |
| TC-SO-2611-055 | SKYLINE EMBASSY B-13A-07 | OR-004398 | 21,100.00 | 21,100.00 |
| TC-SO-2611-057 | M ASTRA A-26-05 | OR-003875, OR-004256, OR-004257, OR-004473 | 38,000.00 | 40,158.00 (RM 158 over its RM 40,000) |
| TC-SO-2611-059 | ASTRUM R-33A-12 | OR-004281 | 1,980.00 | 11,880.00 |
| TC-SO-2611-060 | ASTRUM R-35-25 | OR-004384 | 2,049.90 | 2,049.90 |
| TC-SO-2611-061 | ASTRUM R-12-27 | OR-004289 | 2,049.90 | 2,049.90 |

Checked after: the SO list view reads the "Paid now" column; TC-SO-2611-057's page shows "Paid before go-live
38,000.00" and RM 40,158.00 paid. To undo a row, send it again with `receivedSen: null`.

Still open: SKYLINE EMBASSY A-17-01 (TC-SO-2611-040) and A-20-01 (-041), OR-004615 / OR-004616 of RM 7,429.60 each,
dated 19/11 — after go-live. For chew.
