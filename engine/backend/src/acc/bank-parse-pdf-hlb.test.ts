// What this file pins: Hong Leong's transaction statement and its monthly statement, as PDFs, read into the same
// movements; a word cut by the narrow columns is put back; every row must reach the balance it prints; and the monthly
// file's movements are recognised as the ones the transaction statement already brought in (finance, 31 Dec 2026).
// The layout is the bank's own; the names, numbers and figures are made up.

import { describe, expect, it } from 'vitest';
import { PDF_TEXT_KIND, parsePdfStatement, type PdfPage, type PdfStatement } from './bank-parse-pdf';
import { joinWrapped, otherHongLeongKind } from './bank-parse-pdf-hlb';
import { parseBankStatement } from './bank-parse';
import { pairRepeats } from './bank-repeats';

type Cells = Array<[number, string]>;
const line = (y: number, ...cells: Cells) => ({ y, cells: cells.map(([x, t]) => ({ x, t })) });
const pdf = (...pages: PdfPage[]): PdfStatement => ({ kind: PDF_TEXT_KIND, pages });
const read = (p: PdfStatement) => parsePdfStatement({ bankCode: 'HLB', pdf: p, statementMonth: null });

const TX_HEAD = [
  line(733, [247, 'Transaction Details']),
  line(696, [45, 'Account Number /Currency : 11122233344 MYR']),
  line(683, [45, 'Statement Period : 01/12/2026-30/12/2026']),
  line(657, [45, 'Prior Day Balance : 1,000.00 MYR']),
  line(632, [39, 'Transaction'], [253, 'Recipient'], [359, 'Payment'], [417, 'Credit'], [519, 'Branch']),
  line(624, [53, 'Date'], [252, 'Reference'], [361, 'Amount'], [413, 'Amount'], [523, 'Code']),
  line(611, [208, 'Name'], [311, 'Details']),
];
const FOOT = [line(35, [40, 'Disclaimer : The items shown above will be considered correct']), line(11, [524, 'Page 1 of'], [556, '2'])];
/** A bill paid: the account and the biller's number each cut by the column. */
const bill = (balance: string) => [
  line(596, [89, 'JomPAY Bill']),
  line(588, [89, 'Payment']),
  line(580, [89, '11030706080']),
  line(572, [89, '8']),
  line(564, [37, '01/12/2026'], [89, 'DC14XJME2'], [194, 'TENAGA'], [246, '11030706080'], [299, 'DC14XJME2']),
  line(560, [142, 'NA'], [376, '47.90'], [465, balance], [523, '00889']),
  line(556, [37, '09:00:01'], [89, '2612020108'], [194, 'NASIONAL'], [246, '8'], [299, '2612020108']),
  line(548, [89, 'Y'], [194, 'BERHAD'], [299, 'Y']),
  line(540, [89, 'TENAGA']),
  line(532, [89, 'NASIONAL']),
  line(524, [89, 'BERHAD']),
];
const PAGE1: PdfPage = { lines: [...TX_HEAD, ...bill('952.10'), ...FOOT] };
const PAGE2: PdfPage = { lines: [
  line(796, [89, 'Instant']),
  line(788, [89, 'Transfer']),
  line(780, [89, 'Deposit']),
  line(772, [37, '30/12/2026'], [89, 'TAN MEI'], [194, 'TAN MEI'], [246, 'Deposit']),
  line(768, [142, 'NA'], [421, '1,500.00'], [465, '2,452.10 00001']),
  line(764, [37, '10:00:01'], [89, 'LING'], [194, 'LING']),
  line(756, [89, '20261230MB']),
  line(748, [89, 'BEMYKL010']),
  line(740, [89, 'ORM208948']),
  line(732, [89, '96']),
  /* A row of one line: its date stands above its words. */
  line(714, [37, '30/12/2026']),
  line(710, [89, 'CDM Deposit NA'], [421, '100.00'], [465, '2,552.10 00071']),
  line(706, [37, '11:00:01']),
  ...FOOT,
] };

const MONTHLY: PdfPage = { lines: [
  line(683, [340, 'A/C No /'], [429, ':'], [437, '11122233344']),
  line(673, [340, 'Statement Period /'], [429, ':'], [437, '01/12/26 - 31/12/26']),
  line(591, [67, 'Date'], [111, 'Transaction Description'], [351, 'Deposit'], [423, 'Withdrawal'], [509, 'Balance']),
  line(582, [64, 'Tarikh'], [111, 'Deskripsi Transaksi'], [346, 'Simpanan'], [421, 'Pengeluaran'], [515, 'Baki']),
  line(565, [102, 'Balance from previous statement'], [526, '1,000.00']),
  line(555, [58, '01-12-2026'], [102, 'JomPAY Bill Payment at DIO'], [463, '47.90'], [526, '952.10']),
  line(547, [102, '110307060808']),
  line(539, [102, 'DC14XJME22612020108Y']),
  line(531, [102, 'TENAGA NASIONAL BERHAD']),
  line(520, [58, '30-12-2026'], [102, 'Instant Transfer at KLM'], [371, '1,500.00']),
  line(512, [102, 'Deposit']),
  line(504, [102, 'TAN MEI LING']),
  line(496, [102, '20261230MBBEMYKL010ORM20894896']),
  line(485, [58, '30-12-2026'], [102, 'CDM Deposit at SHA'], [380, '100.00'], [526, '2,552.10']),
  line(474, [58, '31-12-2026'], [102, 'Service Charge'], [463, '2.00'], [526, '2,550.10']),
] };

describe('Hong Leong transaction statement PDF', () => {
  it('reads every row, its words whole, and the period and balances it prints', () => {
    const r = read(pdf(PAGE1, PAGE2));
    if (!r.ok) throw new Error(r.reason);
    expect(r).toMatchObject({ periodFrom: '2026-12-01', periodTo: '2026-12-30', openingBalanceSen: 100000, closingBalanceSen: 255210, inSen: 160000, outSen: 4790 });
    expect(r.lines.map((l) => [l.bookedOn, l.amountSen, l.description])).toEqual([
      ['2026-12-01', -4790, 'JomPAY Bill Payment 110307060808 DC14XJME22612020108Y TENAGA NASIONAL BERHAD'],
      ['2026-12-30', 150000, 'Instant Transfer Deposit TAN MEI LING 20261230MBBEMYKL010ORM20894896'],
      ['2026-12-30', 10000, 'CDM Deposit'],
    ]);
    expect(r.lines[0]?.reference).toBe('TENAGA NASIONAL BERHAD 110307060808 DC14XJME22612020108Y');
  });

  it('refuses a file whose row does not reach the balance printed beside it', () => {
    const r = read(pdf({ lines: [...TX_HEAD, ...bill('950.00'), ...FOOT] }));
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.reason).toContain('should leave RM 952.10');
  });

  it('refuses a file with a page missing', () => {
    const later: PdfPage = { lines: PAGE2.lines.slice(10) };
    expect(read(pdf(PAGE1, later))).toMatchObject({ ok: false });
  });

  it('refuses a PDF that is neither of the two', () => {
    expect(read(pdf({ lines: [line(700, [40, 'Payment advice'])] }))).toMatchObject({ ok: false });
  });
});

describe('Hong Leong monthly statement PDF', () => {
  it('reads its rows, the lines under each as its reference', () => {
    const r = read(pdf(MONTHLY));
    if (!r.ok) throw new Error(r.reason);
    expect(r).toMatchObject({ periodFrom: '2026-12-01', periodTo: '2026-12-31', openingBalanceSen: 100000, closingBalanceSen: 255010 });
    expect(r.lines).toHaveLength(4);
    expect(r.lines[1]).toMatchObject({ description: 'Instant Transfer at KLM', reference: 'Deposit TAN MEI LING 20261230MBBEMYKL010ORM20894896', amountSen: 150000 });
  });

  it('refuses rows that do not come to the day\'s printed balance', () => {
    const wrong: PdfPage = { lines: MONTHLY.lines.filter((l) => l.y !== 520) };
    expect(read(pdf(wrong))).toMatchObject({ ok: false });
  });
});

describe('the two together', () => {
  it('the monthly statement adds only what the transaction statement did not have', () => {
    const early = read(pdf(PAGE1, PAGE2));
    const monthly = read(pdf(MONTHLY));
    if (!early.ok || !monthly.ok) throw new Error('unread');
    const seen = pairRepeats(early.lines.map((l) => ({ ...l, where: 'the transaction statement' })), monthly.lines);
    expect(monthly.lines.filter((_, i) => seen[i] == null).map((l) => l.description)).toEqual(['Service Charge']);
  });

  it('a print spelt differently with no number on it is still the same money, unless one side has more of them', () => {
    const at = (description: string) => ({ bookedOn: '2026-12-01', amountSen: 55000, description, reference: null });
    const earlier = [{ ...at('Fund transfer lee jian xingR6'), where: 'before' }];
    expect(pairRepeats(earlier, [at('Fund transfer lee jian xing R6')], { sameDays: true })).toEqual(['before']);
    expect(pairRepeats(earlier, [at('Fund transfer lee jian xing R6')])).toEqual([null]);
    expect(pairRepeats(earlier, [at('Fund transfer lee jian xing R6'), at('Cash deposit')], { sameDays: true })).toEqual([null, null]);
  });

  it('the transaction statement CSV, whose dates carry the time, reads too', () => {
    const r = parseBankStatement({ code: 'HLB', columnMap: { date: 'Transaction Date', description: 'Remarks' } }, [
      '"Prior Day Balance : 1,000.00 MYR"', '',
      'Transaction Date,Remarks,Cheque No.,Sender / Receiver Name,Payment Amount,Credit Amount,Balance',
      '01/12/2026 08:31:56,Instant Transfer Deposit,NA,TAN MEI LING,,350.00,"1,350.00"',
    ].join('\n'));
    if (!r.ok) throw new Error(r.reason);
    expect(r.lines[0]).toMatchObject({ bookedOn: '2026-12-01', amountSen: 35000 });
  });
});

describe('the statement the person chose', () => {
  const tx = { pdf: pdf(PAGE1), content: '' };
  const novemberCsv = { pdf: null, content: 'HLB PRIMEBIZ CURRENT ACCOUNT-i - 11122233344,\nDate,Transaction Description,Cheque No.,Ref. No.,Deposit,Withdrawal,Balance\n="",="Balance from previous statement",="",="",="",="",="1000.00"' };
  const txCsv = { pdf: null, content: 'Transaction Date,Remarks,Cheque No.,Sender / Receiver Name\n' };

  it('is let through when the file is that one', () => {
    expect(otherHongLeongKind('TRANSACTION', tx)).toBeNull();
    expect(otherHongLeongKind('TRANSACTION', txCsv)).toBeNull();
    expect(otherHongLeongKind('MONTHLY', novemberCsv)).toBeNull();
    expect(otherHongLeongKind('MONTHLY', { pdf: pdf(MONTHLY), content: '' })).toBeNull();
  });

  it('is refused by name when the file is the other, and never when nothing was chosen', () => {
    expect(otherHongLeongKind('MONTHLY', tx)).toContain('Choose "Transaction statement" above');
    expect(otherHongLeongKind('TRANSACTION', novemberCsv)).toContain('Choose "Monthly statement" above');
    expect(otherHongLeongKind(undefined, tx)).toBeNull();
  });
});

describe('a word cut by the column', () => {
  it('is put back; two words stay two', () => {
    expect(joinWrapped(['11030706080', '8'])).toBe('110307060808');
    expect(joinWrapped(['TC-HPV-', '2611-199'])).toBe('TC-HPV-2611-199');
    expect(joinWrapped(['NIUM SDN.', 'BHD.'])).toBe('NIUM SDN. BHD.');
    expect(joinWrapped(['JomPAY Bill', 'Payment'])).toBe('JomPAY Bill Payment');
  });
});
