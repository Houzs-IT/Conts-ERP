import { describe, expect, it } from "vitest";
import { gridOfText, parseAutocountGrid, parseJournalGrid, parsePayablesGrid, parseReceiptsGrid, parseReceivablesGrid, toDay, toSen, toSignedSen } from "./opening";

// Reading AutoCount's three opening lists (finance phase 1, spec 3.8).
describe("opening balance sheets", () => {
  it("parses the opening journal sheet into sen", () => {
    const sheet = parseJournalGrid([
      ["Trial balance as at 30/11/2026"],
      ["Account", "Debit", "Credit"],
      ["310-0001", "1,234.56", ""],
      ["150-0000", "", 1234.56],
      ["500-0000", "", ""],
    ]);
    expect(sheet.error).toBeNull();
    expect(sheet.rows).toEqual([
      { line: 3, value: { accountCode: "310-0001", debitSen: 123456, creditSen: 0 }, error: null },
      { line: 4, value: { accountCode: "150-0000", debitSen: 0, creditSen: 123456 }, error: null },
    ]);
  });

  it("flags a row with both debit and credit", () => {
    const sheet = parseJournalGrid([["Account", "Debit", "Credit"], ["310-0001", "10.00", "5.00"]]);
    expect(sheet.rows[0].error).toMatch(/Both a debit and a credit/);
  });

  it("refuses a sheet without the template's columns", () => {
    expect(parseJournalGrid([["Code", "Dr", "Cr"]]).error).toMatch(/Account, Debit, Credit/);
  });

  it("reads money and dates the way AutoCount prints them", () => {
    expect(toSen("(10.00)")).toBeNull();
    expect(toSen("-5")).toBeNull();
    expect(toSen("12.345")).toBeNull();
    expect(toDay("05/10/2026")).toBe("2026-10-05");
    expect(toDay("2026-02-30")).toBeNull();
    expect(toDay(new Date(2026, 9, 5))).toBe("2026-10-05");
  });

  it("reads the receivables and payables lists, a row without an amount marked", () => {
    const ar = parseReceivablesGrid([
      ["Invoice no", "Customer code", "Customer", "Invoice date", "Due date", "Outstanding"],
      ["IV-1", "300-A001", "Ah Meng", "05/10/2026", "04/11/2026", "500.00"],
      ["IV-2", "300-A002", "Ah Seng", "05/10/2026", "04/11/2026", ""],
    ]);
    expect(ar.rows[0]).toEqual({ line: 2, value: { docNo: "IV-1", debtorCode: "300-A001", debtorName: "Ah Meng", invoiceDate: "2026-10-05", dueDate: "2026-11-04", outstandingSen: 50000 }, error: null });
    expect(ar.rows[1].error).toMatch(/outstanding/);
    const ap = parsePayablesGrid([["Bill no", "Supplier code", "Bill date", "Due date", "Outstanding"], ["PI-1", "400-T001", "2026-10-01", "2026-10-31", 300]]);
    expect(ap.rows[0]).toMatchObject({ value: { supplierCode: "400-T001", outstandingSen: 30000 }, error: null });
  });
});

describe("the receipts behind what customers had paid before go-live", () => {
  it("reads each receipt, its method only when the sheet has the column, and marks what is missing", () => {
    const g = parseReceiptsGrid([
      ["Order", "Receipt no", "Date", "Amount", "Method"],
      ["TC-SO-2608-901", "OR-009001", "20/08/2026", "2,000.00", ""],
      ["TC-SO-2608-901", "OR-009002", "2026-10-05", 1000, "Bank"],
      ["", "OR-009003", "05/10/2026", "1.00", ""],
      ["TC-SO-2608-901", "", "05/10/2026", "1.00", ""],
      ["TC-SO-2608-901", "OR-009004", "10/31/2026", "1.00", ""],
      ["TC-SO-2608-901", "OR-009005", "05/10/2026", "-5.00", ""],
    ]);
    expect(g.rows[0]).toEqual({ line: 2, value: { soDocNo: "TC-SO-2608-901", receiptNo: "OR-009001", receivedOn: "2026-08-20", method: "", amountSen: 200000 }, error: null });
    expect(g.rows[1].value).toMatchObject({ receivedOn: "2026-10-05", method: "Bank", amountSen: 100000 });
    expect(g.rows.slice(2).map((r) => r.error)).toEqual(["No order.", "No receipt number.", "The date is not a date.", "The amount must be a plain RM figure, not zero."]);
    expect(parseReceiptsGrid([["Order", "Receipt no", "Date", "Amount"], ["TC-SO-2608-901", "OR-009001", "20/08/2026", "2,000.00"]]).rows[0]).toMatchObject({ value: { method: "" }, error: null });
  });
});

describe("a minus on the ageing lists (money paid ahead)", () => {
  it("reads a minus, brackets and a negative number; still refuses text and zero", () => {
    expect(toSignedSen("-1,234.56")).toBe(-123456);
    expect(toSignedSen("(1,234.56)")).toBe(-123456);
    expect(toSignedSen(-582)).toBe(-58200);
    expect(toSignedSen("230")).toBe(23000);
    expect(toSignedSen("abc")).toBeNull();
    const g = parsePayablesGrid([
      ["Bill no", "Supplier code", "Bill date", "Due date", "Outstanding"],
      ["HPV-2507-149", "400-0002", "2025-07-29", "2025-07-29", -4136],
      ["Z", "400-0002", "2025-07-29", "2025-07-29", 0],
    ]);
    expect(g.rows.map((r) => [r.value.outstandingSen, r.error])).toEqual([[-413600, null], [0, expect.stringContaining("not zero")]]);
  });
});

describe("AutoCount's ledger after the start", () => {
  const H = ["Doc no", "Date", "Kind", "Account", "Debit", "Credit", "Description", "Department", "Unit", "Project"];
  it("groups rows into documents by Doc no, with each line's department, unit and project", () => {
    const s = parseAutocountGrid([H,
      ["OR-004352", "2026-10-06", "BANK", "310-0010", 15000, 0, "MR WAYNE", "", "", ""],
      ["OR-004352", "2026-10-06", "BANK", "301-M144", 0, 15000, "HONG LEONG BANK", "supply", "", 86],
      ["PI-002800", "2026-11-02", "PURCHASE", "601-0010", 616, 0, "BEDFRAME", "rental", "U1", ""],
      ["PI-002800", "2026-11-02", "PURCHASE", "400-H006", 0, 616, "", "", "", ""],
    ]);
    expect(s.problems).toEqual([]);
    expect(s.docs.map((d) => [d.docNo, d.date, d.lines.length, d.narration])).toEqual([["OR-004352", "2026-10-06", 2, "MR WAYNE"], ["PI-002800", "2026-11-02", 2, "BEDFRAME"]]);
    expect(s.docs[0]!.lines[1]).toMatchObject({ accountCode: "301-M144", creditSen: 1500000, department: "supply", projectId: 86 });
    expect(s.docs[1]!.lines[0]).toMatchObject({ unitId: "U1", department: "rental" });
    expect([s.debitSen, s.creditSen]).toEqual([1561600, 1561600]);
  });
  it("reads a line's team when the sheet has the column", () => {
    const s = parseAutocountGrid([["Doc no", "Date", "Account", "Debit", "Credit", "Department", "Team"],
      ["I-2601-901", "31/10/2026", "300-C002", 250, 0, "rental", ""],
      ["I-2601-901", "31/10/2026", "570-0000", 0, 250, "rental", " Cleaning "],
    ]);
    expect(s.problems).toEqual([]);
    expect(s.docs[0]!.lines.map((l) => l.team)).toEqual([undefined, "Cleaning"]);
  });
  it("names an unbalanced document, a bad department and a document with two dates", () => {
    const s = parseAutocountGrid([H,
      ["X1", "2026-10-01", "", "601-0010", 100, 0, "", "", "", ""], ["X1", "2026-10-01", "", "310-0010", 0, 90, "", "", "", ""],
      ["X2", "2026-10-01", "", "601-0010", 100, 0, "", "office", "", ""],
      ["X3", "2026-10-01", "", "601-0010", 100, 0, "", "", "", ""], ["X3", "2026-10-02", "", "310-0010", 0, 100, "", "", "", ""],
    ]);
    expect(s.problems.join(" | ")).toMatch(/office is not rental/);
    expect(s.problems.join(" | ")).toMatch(/X3 has two dates/);
    expect(s.problems.join(" | ")).toMatch(/X1: debit and credit differ by 10.00/);
  });
});

describe("rows pasted from Excel", () => {
  it("reads a tab between cells and a line per row, as Excel copies them", () => {
    const sheet = parseReceivablesGrid(gridOfText(
      "Invoice no\tCustomer code\tCustomer\tInvoice date\tDue date\tOutstanding\r\nI-0001\t300-T001\tTEST CUSTOMER\t31/10/2026\t30/11/2026\t1,250.50\r\n"));
    expect(sheet.error).toBeNull();
    expect(sheet.rows).toEqual([{ line: 2, error: null, value: {
      docNo: "I-0001", debtorCode: "300-T001", debtorName: "TEST CUSTOMER", invoiceDate: "2026-10-31", dueDate: "2026-11-30", outstandingSen: 125050,
    } }]);
  });

  it("keeps the tabs, line breaks and quotes of a cell Excel put in quotes", () => {
    expect(gridOfText('a\t"two\nlines"\t"a ""quoted"" word"\tb\n1\t2\t\t4')).toEqual([["a", "two\nlines", 'a "quoted" word', "b"], ["1", "2", "", "4"]]);
  });

  it("reads the ledger's lines, the blank side of a line as nothing", () => {
    const sheet = parseAutocountGrid(gridOfText(
      "Doc no\tDate\tAccount\tDebit\tCredit\tTeam\nI-0001\t31/10/2026\t300-T001\t100.00\t\tCleaning\nI-0001\t31/10/2026\t500-0000\t\t100.00\tCleaning"));
    expect(sheet.problems).toEqual([]);
    expect(sheet.docs).toEqual([{ docNo: "I-0001", date: "2026-10-31", kind: undefined, lines: [
      { accountCode: "300-T001", debitSen: 10000, creditSen: 0, team: "Cleaning" }, { accountCode: "500-0000", debitSen: 0, creditSen: 10000, team: "Cleaning" },
    ] }]);
  });
});
