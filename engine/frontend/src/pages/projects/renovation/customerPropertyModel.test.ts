import { describe, expect, test } from "vitest";
import {
  BLOCK_STRING_KEYS,
  EMPTY_CUSTOMER_PROPERTY,
  projectGaps,
  toProjectBody,
  applyLayout,
  cleanBedroomsTyped,
  fromProject,
  layoutFor,
  mergeProjectIntoSo,
  missingFields,
  quoteBrandFor,
  showDate,
  projectDatesText,
  toRenovationBlock,
  type LayoutOption,
  type ProjectShared,
} from "./customerPropertyModel";

const LAYOUTS: LayoutOption[] = [
  { id: 1, label: "Studio", bedrooms: 0, bathrooms: 1, sort_order: 10, active: true },
  { id: 2, label: "3 bed 2 bath", bedrooms: 3, bathrooms: 2, sort_order: 40, active: true },
  { id: 3, label: "Old 2+1", bedrooms: 2, bathrooms: 1, sort_order: 50, active: false },
];

const PROJECT: ProjectShared = {
  id: 7, code: "RN-2610-001", name: "Skyline A-12-3", customerName: "Tan Ah Kow", customerPhone: "+60123456789", customerEmail: "",
  salespersonId: "00000000-0000-4000-8000-000000000001", salespersonName: "Aisyah", address1: "A-12-3 Skyline", address2: "Jalan Ampang",
  state: "Selangor", city: "Ampang", postcode: "68000", country: "Malaysia", salesLocation: "TESTWH",
  siteAddress: "A-12-3 Skyline\nJalan Ampang", building: "Skyline Residence", unitNo: "A-12-3", propertyType: "Condo",
  layoutLabel: "3 bed 2 bath", bedrooms: 3, bathrooms: 2, builtUpSqft: 1100, landAreaSqft: null, landSize: "", startDate: "2026-10-20", endDate: null,
};

describe("prefill from a project", () => {
  test("every shared field, numbers as text", () => {
    const v = fromProject(PROJECT);
    expect(v.projectId).toBe(7);
    expect(v.bedrooms).toBe("3");
    expect(v.builtUpSqft).toBe("1100");
    expect(v.customerEmail).toBe("");
  });

  test("picking a project on an SO keeps what the SO typed where the project is blank", () => {
    const typed = { ...EMPTY_CUSTOMER_PROPERTY, customerEmail: "tan@example.com", building: "Typed building" };
    const v = mergeProjectIntoSo(typed, PROJECT);
    expect(v.customerEmail).toBe("tan@example.com");
    expect(v.building).toBe("Skyline Residence");
    expect(v.projectId).toBe(7);
  });
});

describe("layout and counts", () => {
  test("a layout sets its label and both counts; none clears them", () => {
    const v = applyLayout(EMPTY_CUSTOMER_PROPERTY, LAYOUTS[1]);
    expect([v.layoutLabel, v.bedrooms, v.bathrooms]).toEqual(["3 bed 2 bath", "3", "2"]);
    expect(applyLayout(v, null).layoutLabel).toBe("");
  });

  test("the select shows the row the stored values stand for", () => {
    expect(layoutFor({ layoutLabel: "3 bed 2 bath", bedrooms: "3", bathrooms: "2" }, LAYOUTS)?.id).toBe(2);
    expect(layoutFor({ layoutLabel: "", bedrooms: "0", bathrooms: "1" }, LAYOUTS)?.id).toBe(1);
    expect(layoutFor({ layoutLabel: "4 bed 4 bath", bedrooms: "4", bathrooms: "4" }, LAYOUTS)).toBeNull();
  });
});

describe("what is sent and what is missing", () => {
  test("the SO renovation block", () => {
    expect(toRenovationBlock({ ...fromProject(PROJECT), building: " Skyline " })).toEqual({
      projectId: 7, building: "Skyline", unitNo: "A-12-3", propertyType: "Condo", layoutLabel: "3 bed 2 bath",
      bedrooms: "3", bathrooms: "2", builtUpSqft: "1100", landAreaSqft: "", landSize: "",
    });
  });

  test("missing and invalid fields ring, same list as the server", () => {
    const m = missingFields({ ...EMPTY_CUSTOMER_PROPERTY, customerName: "Tan", propertyType: "Condo" }, false);
    expect([...m].sort()).toEqual(["Address line 1", "Layout", "Phone number", "Unit"]);
    expect(missingFields(fromProject(PROJECT), false).size).toBe(0);
  });

  test("a blank unit is missing, a blank built-up size is not, an invalid size is", () => {
    const filled = fromProject(PROJECT);
    expect([...missingFields({ ...filled, unitNo: " " }, false)]).toEqual(["Unit"]);
    expect(missingFields({ ...filled, builtUpSqft: "" }, true).size).toBe(0);
    expect([...missingFields({ ...filled, builtUpSqft: "1.2.3" }, false)]).toEqual(["Built-up sq ft"]);
    expect(projectGaps({ ...PROJECT, builtUpSqft: null })).toEqual([]);
  });

  test("dates read as the numeric year-first rule", () => {
    expect(showDate("2026-10-20")).toBe("20/10/2026");
    expect(showDate(null)).toBe("Not set");
  });
});

describe("the same fields both ways (owner, 14 Oct 2026)", () => {
  test("a project brings every shared field: customer, salesperson, the whole address, building, unit, property", () => {
    const v = mergeProjectIntoSo(EMPTY_CUSTOMER_PROPERTY, PROJECT);
    expect(v).toMatchObject({
      customerName: "Tan Ah Kow", customerPhone: "+60123456789", salespersonId: PROJECT.salespersonId,
      address1: "A-12-3 Skyline", address2: "Jalan Ampang", state: "Selangor", city: "Ampang", postcode: "68000",
      country: "Malaysia", salesLocation: "TESTWH", building: "Skyline Residence", unitNo: "A-12-3",
      propertyType: "Condo", layoutLabel: "3 bed 2 bath", bedrooms: "3", bathrooms: "2", builtUpSqft: "1100",
    });
  });
  test("a field the project has empty keeps what the SO typed", () => {
    const typed = { ...EMPTY_CUSTOMER_PROPERTY, customerEmail: "typed@example.com", address1: "Typed street" };
    const v = mergeProjectIntoSo(typed, { ...PROJECT, customerEmail: "", address1: "", address2: "" });
    expect(v.customerEmail).toBe("typed@example.com");
    expect(v.address1).toBe("Typed street");
  });
  test("the note under Project names what the picked project has nothing in", () => {
    expect(projectGaps(PROJECT)).toEqual([]);
    expect(projectGaps({ ...PROJECT, customerName: "", customerPhone: "", address1: "", building: "", unitNo: "", propertyType: "", layoutLabel: "", builtUpSqft: null }))
      .toEqual(["customer", "phone", "address", "building and unit", "property"]);
  });
  test("the project body carries every shared field, trimmed", () => {
    const b = toProjectBody({ ...fromProject(PROJECT), city: " Ampang " });
    expect(Object.keys(b)).toEqual([...BLOCK_STRING_KEYS]);
    expect(b.city).toBe("Ampang");
  });
});

describe("Start date / End date are read-only and come from the project (owner, 15 Oct 2026)", () => {
  test("an SO with no project shows a dash for both", () => {
    expect(projectDatesText(null, "so")).toEqual({ start: "—", end: "—", startSet: false, endSet: false });
  });
  test("a project not saved yet says when the dates come", () => {
    expect(projectDatesText(null, "project")).toMatchObject({ start: "Set when saved", end: "Set when Closed" });
  });
  test("a linked project: its created day, and its Closed day once it has one", () => {
    expect(projectDatesText({ startDate: "2026-10-01", endDate: null }, "so")).toEqual({ start: "01/10/2026", end: "Set when Closed", startSet: true, endSet: false });
    expect(projectDatesText({ startDate: "2026-10-01", endDate: "2026-10-15" }, "project")).toEqual({ start: "01/10/2026", end: "15/10/2026", startSet: true, endSet: true });
  });
});

/* chew, 10 Nov 2026: a new quotation opened for a project starts on the project's brand (its letterhead). */
describe("the brand a new quotation for a project starts on", () => {
  const BRANDS = [
    { brandId: 1, name: "Dream Crafter", active: true },
    { brandId: 2, name: "The Conts", active: true },
    { brandId: 3, name: "Old Brand", active: false },
  ];
  test("the brand in use named like the project's, in any case", () => {
    expect(quoteBrandFor({ brand: "The Conts" }, BRANDS)).toBe(2);
    expect(quoteBrandFor({ brand: " dream crafter " }, BRANDS)).toBe(1);
  });
  test("none when the project has no brand, or names one no longer in use", () => {
    expect(quoteBrandFor({ brand: null }, BRANDS)).toBeNull();
    expect(quoteBrandFor({}, BRANDS)).toBeNull();
    expect(quoteBrandFor(null, BRANDS)).toBeNull();
    expect(quoteBrandFor({ brand: "Old Brand" }, BRANDS)).toBeNull();
    expect(quoteBrandFor({ brand: "Somebody else" }, BRANDS)).toBeNull();
  });
});

describe("bedrooms typed as 1+1", () => {
  test("the box keeps the digits and the plus, so 1+1 is not 11", () => {
    expect(cleanBedroomsTyped("1+1")).toBe("1+1");
    expect(cleanBedroomsTyped("1a+1")).toBe("1+1");
    expect(cleanBedroomsTyped("2")).toBe("2");
  });

  test("a project with 1+1 opens with 1+1, sends 1+1, and is not missing its bedrooms", () => {
    const v = fromProject({ ...PROJECT, bedrooms: 1, bedroomsText: "1+1" });
    expect(v.bedrooms).toBe("1+1");
    expect(toRenovationBlock(v).bedrooms).toBe("1+1");
    expect(missingFields(v, true).has("Bedrooms")).toBe(false);
  });

  test("a plain 2 stays 2 and a project with no text shows its count", () => {
    expect(fromProject({ ...PROJECT, bedrooms: 2, bedroomsText: "2" }).bedrooms).toBe("2");
    expect(fromProject({ ...PROJECT, bedrooms: 2, bedroomsText: null }).bedrooms).toBe("2");
  });
});
