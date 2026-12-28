import test from "node:test";
import assert from "node:assert/strict";
import {
  resolvePcb,
  residentPcbSen,
  residentTaxSen,
  residentRebateSen,
  projectedChargeableIncomeSen,
  nonResidentPcbSen,
  roundUpTo5Sen,
  childReliefSenFor,
  scheduleCoversYear,
  RESIDENT_TAX_BANDS,
  REBATE_CEILING_SEN,
  REBATE_SEN,
  EPF_RELIEF_CAP_SEN,
  RESIDENT_SCHEDULE_FIRST_YA,
  RESIDENT_SCHEDULE_LAST_YA,
  NON_RESIDENT_FLAT_RATE_PCT,
} from "../../functions/_lib/pcb.ts";


const RM = (ringgit) => Math.round(ringgit * 100);
const YEAR = RESIDENT_SCHEDULE_FIRST_YA;

function january(over = {}) {
  return {
    pcbEnabled: true,
    year: YEAR,
    monthIndex: 1,
    profile: { residency: "RESIDENT", category: "SINGLE", childReliefSen: 0 },
    currentRemunerationSen: 0,
    currentEpfSen: 0,
    ytdRemunerationSen: 0,
    ytdEpfSen: 0,
    ytdPcbSen: 0,
    ...over,
  };
}

test("the schedule is progressive, starts at zero, and is strictly ordered", () => {
  assert.equal(RESIDENT_TAX_BANDS[0].fromSen, 0);
  assert.equal(RESIDENT_TAX_BANDS[0].ratePct, 0);
  for (let i = 1; i < RESIDENT_TAX_BANDS.length; i++) {
    assert.ok(
      RESIDENT_TAX_BANDS[i].fromSen > RESIDENT_TAX_BANDS[i - 1].fromSen,
      `band ${i} floor must exceed band ${i - 1}`,
    );
    assert.ok(
      RESIDENT_TAX_BANDS[i].ratePct > RESIDENT_TAX_BANDS[i - 1].ratePct,
      `band ${i} rate must exceed band ${i - 1}`,
    );
  }
  assert.ok(
    RESIDENT_TAX_BANDS.some((b) => b.fromSen === REBATE_CEILING_SEN),
    "RM 35,000 must be a band boundary",
  );
});

test("the B column derived from the schedule matches LHDN's published Category 1 & 3 figures", () => {
  const expectedB = [-400, -400, -250, 600, 1500, 3700, 9400, 84400, 136400, 528400];
  assert.equal(RESIDENT_TAX_BANDS.length, expectedB.length);
  RESIDENT_TAX_BANDS.forEach((band, i) => {
    const rebateInsideBand = band.fromSen < REBATE_CEILING_SEN ? REBATE_SEN : 0;
    const bSen = residentTaxSen(band.fromSen) - rebateInsideBand;
    assert.equal(bSen, RM(expectedB[i]), `B for band floor ${band.fromSen} sen`);
  });
});

test("((P − M) × R + B) reproduces tax(P) − rebate(P) at every point in every band", () => {
  for (const category of ["SINGLE", "MARRIED_SPOUSE_NOT_WORKING", "MARRIED_SPOUSE_WORKING"]) {
    RESIDENT_TAX_BANDS.forEach((band, i) => {
      const next = RESIDENT_TAX_BANDS[i + 1];
      const M = band.fromSen;
      const rebateInsideBand =
        M < REBATE_CEILING_SEN ? residentRebateSen(M, category) : 0;
      const B = residentTaxSen(M) - rebateInsideBand;
      const top = next ? next.fromSen : M + RM(500_000);
      const samples = [M + 100, Math.floor((M + top) / 2 / 100) * 100, top];
      for (const p of samples) {
        if (p <= M) continue;
        const viaFormula = Math.round(((p - M) * band.ratePct) / 100) + B;
        const direct = residentTaxSen(p) - residentRebateSen(p, category);
        assert.equal(
          viaFormula,
          direct,
          `category ${category}, band floor ${M}, P ${p}`,
        );
      }
    });
  }
});

test("Category 2 claims a second rebate, and only at or below the ceiling", () => {
  assert.equal(residentRebateSen(REBATE_CEILING_SEN, "SINGLE"), REBATE_SEN);
  assert.equal(
    residentRebateSen(REBATE_CEILING_SEN, "MARRIED_SPOUSE_NOT_WORKING"),
    REBATE_SEN * 2,
  );
  assert.equal(
    residentRebateSen(REBATE_CEILING_SEN, "MARRIED_SPOUSE_WORKING"),
    REBATE_SEN,
    "a working spouse is Category 3 — no spouse rebate",
  );
  assert.equal(residentRebateSen(REBATE_CEILING_SEN + 100, "MARRIED_SPOUSE_NOT_WORKING"), 0);
});

test("RM 5,000/month, single, EPF at 11% → RM 110.00 withheld each month", () => {
  const p = projectedChargeableIncomeSen({
    monthIndex: 1,
    currentRemunerationSen: RM(5000),
    currentEpfSen: RM(550),
    ytdRemunerationSen: 0,
    ytdEpfSen: 0,
    category: "SINGLE",
    childReliefSen: 0,
  });
  assert.equal(p, RM(47_000));
  assert.equal(residentTaxSen(p), RM(1320));
  assert.equal(residentRebateSen(p, "SINGLE"), 0);

  const out = resolvePcb(
    january({
      currentRemunerationSen: RM(5000),
      currentEpfSen: RM(550),
    }),
  );
  assert.equal(out.status, "COMPUTED");
  assert.equal(out.pcbSen, RM(110));
});

test("RM 3,000/month, single, no EPF → nothing is due (the rebate absorbs the tax)", () => {
  const out = resolvePcb(january({ currentRemunerationSen: RM(3000) }));
  assert.equal(out.status, "COMPUTED");
  assert.equal(out.pcbSen, 0);
});

test("the first ringgit of PCB appears just above the rebate-absorbed band", () => {
  const at = (monthlyRM) =>
    residentPcbSen({
      monthIndex: 1,
      currentRemunerationSen: RM(monthlyRM),
      currentEpfSen: 0,
      ytdRemunerationSen: 0,
      ytdEpfSen: 0,
      ytdPcbSen: 0,
      category: "SINGLE",
      childReliefSen: 0,
    });
  assert.equal(at(3111), 0);
  assert.ok(at(3112) > 0, "RM 3,112/month must produce a withholding");
  assert.ok(at(3112) < RM(1), "and it must be a few sen, not a few ringgit");
});

test("a married sole earner with children pays less than a single earner on the same salary", () => {
  const input = {
    monthIndex: 1,
    currentRemunerationSen: RM(6000),
    currentEpfSen: RM(660),
    ytdRemunerationSen: 0,
    ytdEpfSen: 0,
    ytdPcbSen: 0,
  };
  const single = residentPcbSen({ ...input, category: "SINGLE", childReliefSen: 0 });
  const marriedWorkingSpouse = residentPcbSen({
    ...input,
    category: "MARRIED_SPOUSE_WORKING",
    childReliefSen: 0,
  });
  const soleEarner = residentPcbSen({
    ...input,
    category: "MARRIED_SPOUSE_NOT_WORKING",
    childReliefSen: 0,
  });
  const soleEarnerTwoKids = residentPcbSen({
    ...input,
    category: "MARRIED_SPOUSE_NOT_WORKING",
    childReliefSen: childReliefSenFor({ ordinary: 2 }),
  });
  assert.equal(
    single,
    marriedWorkingSpouse,
    "Categories 1 and 3 are arithmetically identical — that is why LHDN gives them one B column",
  );
  assert.ok(soleEarner < single, "spouse relief must reduce the withholding");
  assert.ok(soleEarnerTwoKids < soleEarner, "child relief must reduce it further");
});

test("child relief follows the LHDN rate for the CHILD, not a flat per-head figure", () => {
  assert.equal(childReliefSenFor({ ordinary: 3 }), RM(6000));
  assert.equal(childReliefSenFor({ tertiary: 1 }), RM(8000));
  assert.equal(childReliefSenFor({ disabled: 1 }), RM(6000));
  assert.equal(childReliefSenFor({ disabledTertiary: 1 }), RM(14_000));
  assert.equal(
    childReliefSenFor({ ordinary: 2, tertiary: 1 }),
    RM(12_000),
    "a headcount × RM 2,000 would say RM 6,000 and over-withhold from this employee",
  );
  assert.equal(childReliefSenFor({}), 0);
  assert.equal(childReliefSenFor({ ordinary: -4 }), 0);
});

test("the EPF relief is capped at RM 4,000 for the year, however much was contributed", () => {
  const p = projectedChargeableIncomeSen({
    monthIndex: 1,
    currentRemunerationSen: RM(10_000),
    currentEpfSen: RM(1100),
    ytdRemunerationSen: 0,
    ytdEpfSen: 0,
    category: "SINGLE",
    childReliefSen: 0,
  });
  assert.equal(p, RM(120_000) - EPF_RELIEF_CAP_SEN - RM(9000));
});

test("a mid-year month projects the remaining months and spreads over them", () => {
  const monthly = RM(5000);
  const epf = RM(550);
  const june = residentPcbSen({
    monthIndex: 6,
    currentRemunerationSen: monthly,
    currentEpfSen: epf,
    ytdRemunerationSen: monthly * 5,
    ytdEpfSen: epf * 5,
    ytdPcbSen: 0,
    category: "SINGLE",
    childReliefSen: 0,
  });
  assert.equal(june, roundUpTo5Sen(RM(1320) / 7));
});

test("PCB already withheld this year (X) reduces what is still to come", () => {
  const base = {
    monthIndex: 6,
    currentRemunerationSen: RM(5000),
    currentEpfSen: RM(550),
    ytdRemunerationSen: RM(25_000),
    ytdEpfSen: RM(2750),
    category: "SINGLE",
    childReliefSen: 0,
  };
  const withNothingWithheld = residentPcbSen({ ...base, ytdPcbSen: 0 });
  const withHalfWithheld = residentPcbSen({ ...base, ytdPcbSen: RM(660) });
  assert.ok(withHalfWithheld < withNothingWithheld);
  assert.equal(residentPcbSen({ ...base, ytdPcbSen: RM(99_999) }), 0);
});

test("December has no months left to spread over", () => {
  const dec = residentPcbSen({
    monthIndex: 12,
    currentRemunerationSen: RM(5000),
    currentEpfSen: RM(550),
    ytdRemunerationSen: RM(55_000),
    ytdEpfSen: RM(6050),
    ytdPcbSen: RM(1210),
    category: "SINGLE",
    childReliefSen: 0,
  });
  assert.equal(dec, RM(110));
});

test("every result is an integer number of sen, rounded up to the next 5", () => {
  assert.equal(roundUpTo5Sen(0), 0);
  assert.equal(roundUpTo5Sen(1), 5);
  assert.equal(roundUpTo5Sen(5), 5);
  assert.equal(roundUpTo5Sen(6), 10);
  assert.equal(roundUpTo5Sen(1000.4), 1005);
  for (let rm = 2500; rm <= 12_000; rm += 137) {
    const sen = residentPcbSen({
      monthIndex: 1,
      currentRemunerationSen: RM(rm),
      currentEpfSen: Math.round(RM(rm) * 0.11),
      ytdRemunerationSen: 0,
      ytdEpfSen: 0,
      ytdPcbSen: 0,
      category: "SINGLE",
      childReliefSen: 0,
    });
    assert.ok(Number.isInteger(sen), `RM ${rm} produced non-integer sen ${sen}`);
    assert.equal(sen % 5, 0, `RM ${rm} produced ${sen} sen, not a multiple of 5`);
    assert.ok(sen >= 0);
  }
});

test("a non-resident is withheld a flat rate on gross, with no reliefs at all", () => {
  assert.equal(nonResidentPcbSen(RM(3000)), RM(3000 * (NON_RESIDENT_FLAT_RATE_PCT / 100)));
  const out = resolvePcb(
    january({
      profile: { residency: "NON_RESIDENT", category: null, childReliefSen: null },
      currentRemunerationSen: RM(3000),
    }),
  );
  assert.equal(out.status, "COMPUTED");
  assert.equal(out.pcbSen, RM(900));
  assert.deepEqual(out.missing, [], "a non-resident needs no category or child relief");
  const asResident = resolvePcb(january({ currentRemunerationSen: RM(3000) }));
  assert.equal(asResident.pcbSen, 0);
});

test("the per-worker toggle is honoured, and OFF is an answer rather than a gap", () => {
  const out = resolvePcb(january({ pcbEnabled: false, currentRemunerationSen: RM(20_000) }));
  assert.equal(out.status, "DISABLED");
  assert.equal(out.pcbSen, 0);
  assert.deepEqual(out.missing, []);
  for (const flag of [null, undefined, true]) {
    assert.notEqual(
      resolvePcb(january({ pcbEnabled: flag, currentRemunerationSen: RM(20_000) })).status,
      "DISABLED",
      `pcbEnabled=${String(flag)} must not read as OFF`,
    );
  }
});

test("an unrecorded residency refuses outright — it cannot be inferred from pay", () => {
  const out = resolvePcb(
    january({
      profile: { residency: null, category: "SINGLE", childReliefSen: 0 },
      currentRemunerationSen: RM(20_000),
    }),
  );
  assert.equal(out.status, "UNKNOWN");
  assert.equal(out.pcbSen, 0);
  assert.deepEqual(out.missing, ["taxResidency"]);
  assert.match(out.note, /not computed/i);
  assert.match(out.note, /residency/i);
});

test("an incomplete declaration on a high salary refuses, naming what is missing", () => {
  const out = resolvePcb(
    january({
      profile: { residency: "RESIDENT", category: null, childReliefSen: null },
      currentRemunerationSen: RM(20_000),
    }),
  );
  assert.equal(out.status, "UNKNOWN");
  assert.equal(out.pcbSen, 0);
  assert.deepEqual(out.missing, ["taxCategory", "taxChildRelief"]);
});

test("an incomplete declaration on a low salary still resolves — zero is PROVEN there", () => {
  const out = resolvePcb(
    january({
      profile: { residency: "RESIDENT", category: null, childReliefSen: null },
      currentRemunerationSen: RM(2000),
    }),
  );
  assert.equal(out.status, "ZERO_PROVEN");
  assert.equal(out.pcbSen, 0);
  assert.deepEqual(out.missing, []);
});

test("ZERO_PROVEN is not reached when a GENEROUS profile would zero it but the least-relief one would not", () => {
  const out = resolvePcb(
    january({
      profile: { residency: "RESIDENT", category: null, childReliefSen: null },
      currentRemunerationSen: RM(3500),
    }),
  );
  assert.equal(out.status, "UNKNOWN");
  assert.equal(out.pcbSen, 0);

  const shared = {
    monthIndex: 1,
    currentRemunerationSen: RM(3500),
    currentEpfSen: 0,
    ytdRemunerationSen: 0,
    ytdEpfSen: 0,
    ytdPcbSen: 0,
  };
  assert.ok(residentPcbSen({ ...shared, category: "SINGLE", childReliefSen: 0 }) > 0);
  assert.equal(
    residentPcbSen({
      ...shared,
      category: "MARRIED_SPOUSE_NOT_WORKING",
      childReliefSen: childReliefSenFor({ ordinary: 2 }),
    }),
    0,
  );
});

test("the ZERO_PROVEN proof holds: no resident profile ever pays more than Category 1 with no children", () => {
  const categories = ["SINGLE", "MARRIED_SPOUSE_NOT_WORKING", "MARRIED_SPOUSE_WORKING"];
  const reliefs = [
    0,
    childReliefSenFor({ ordinary: 1 }),
    childReliefSenFor({ ordinary: 5 }),
    childReliefSenFor({ tertiary: 2 }),
    childReliefSenFor({ disabledTertiary: 3 }),
  ];
  for (let rm = 1000; rm <= 30_000; rm += 431) {
    for (let month = 1; month <= 12; month++) {
      const shared = {
        monthIndex: month,
        currentRemunerationSen: RM(rm),
        currentEpfSen: Math.round(RM(rm) * 0.11),
        ytdRemunerationSen: RM(rm) * (month - 1),
        ytdEpfSen: Math.round(RM(rm) * 0.11) * (month - 1),
        ytdPcbSen: 0,
      };
      const ceiling = residentPcbSen({ ...shared, category: "SINGLE", childReliefSen: 0 });
      for (const category of categories) {
        for (const childReliefSen of reliefs) {
          assert.ok(
            residentPcbSen({ ...shared, category, childReliefSen }) <= ceiling,
            `RM ${rm}, month ${month}, ${category}, relief ${childReliefSen} exceeded the ceiling`,
          );
        }
      }
    }
  }
});

test("a year of assessment with no schedule loaded refuses instead of reusing an old one", () => {
  assert.ok(scheduleCoversYear(RESIDENT_SCHEDULE_FIRST_YA));
  assert.ok(scheduleCoversYear(RESIDENT_SCHEDULE_LAST_YA));
  assert.equal(scheduleCoversYear(RESIDENT_SCHEDULE_FIRST_YA - 1), false);
  assert.equal(scheduleCoversYear(RESIDENT_SCHEDULE_LAST_YA + 1), false);
  const out = resolvePcb(
    january({ year: RESIDENT_SCHEDULE_LAST_YA + 1, currentRemunerationSen: RM(20_000) }),
  );
  assert.equal(out.status, "UNKNOWN");
  assert.deepEqual(out.missing, ["taxSchedule"]);
  assert.equal(out.pcbSen, 0);
});

test("a non-COMPUTED outcome never carries a withholding", () => {
  const cases = [
    january({ pcbEnabled: false, currentRemunerationSen: RM(50_000) }),
    january({
      profile: { residency: null, category: null, childReliefSen: null },
      currentRemunerationSen: RM(50_000),
    }),
    january({
      profile: { residency: "RESIDENT", category: null, childReliefSen: null },
      currentRemunerationSen: RM(50_000),
    }),
    january({ year: 1999, currentRemunerationSen: RM(50_000) }),
  ];
  for (const input of cases) {
    const out = resolvePcb(input);
    assert.notEqual(out.status, "COMPUTED");
    assert.equal(out.pcbSen, 0, `${out.status} must not carry a figure`);
  }
});
