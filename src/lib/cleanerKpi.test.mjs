import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageText, cleanerKpi, isDamagedText, readAirbnbReviews } from './cleanerKpi.ts';

const creditsFor = (starCounts, sharedBy = 1) => starCounts.flatMap((count, index) => Array(count).fill({ rating: 5 - index, sharedBy }));
const POLICY_MONTHS = [
  [[16, 3, 2, 0, 1], 69], [[12, 1, 0, 0, 0], 109], [[12, 0, 0, 0, 0], 110], [[8, 2, 0, 1, 1], 31], [[12, 2, 0, 0, 0], 108], [[14, 0, 2, 0, 0], 66],
  [[6, 4, 1, 1, 0], 21], [[13, 2, 1, 0, 0], 61], [[11, 1, 1, 0, 0], 52], [[4, 1, 0, 0, 0], 19], [[3, 2, 0, 0, 0], 13],
];

test('every month of the KPI policy pays the amount the policy prints', () => {
  for (const [starCounts, payoutRm] of POLICY_MONTHS) assert.equal(cleanerKpi(creditsFor(starCounts)).payoutSen, payoutRm * 100);
});

test('nothing is paid without reviews, below 4.00, or when deductions pass rewards', () => {
  for (const starCounts of [[0, 0, 0, 0, 0], [3, 1, 1, 1, 2], [0, 3, 0, 0, 0]]) assert.equal(cleanerKpi(creditsFor(starCounts)).payoutSen, 0);
});

test('two cleaners on one clean split its reward and deduction, and both averages count it in full', () => {
  const alone = cleanerKpi(creditsFor([4, 1, 0, 0, 0])), shared = cleanerKpi(creditsFor([4, 1, 0, 0, 0], 2));
  assert.equal(shared.netSen, alone.netSen / 2);
  assert.equal(shared.average, alone.average);
});

test('the lines a cleaner sees add up to the net when three share a clean', () => {
  const { rewardSen, netSen } = cleanerKpi(creditsFor([1, 1, 0, 0, 0], 3));
  assert.equal(Object.values(rewardSen).reduce((total, amountSen) => total + amountSen, 0), netSen);
});

test('an average just over 4.80 is shown with enough decimals to explain the bonus', () => {
  assert.equal(averageText(4.8), '4.80');
  assert.equal(averageText(269 / 56), '4.8036');
  assert.equal(averageText(799 / 200), '3.9950');
  assert.equal(cleanerKpi(creditsFor([4, 1, 0, 0, 0])).bonusSen, 0);
});

const SAMPLE_ROW = { 'Confirmation Code': 'hmtest0001', 'Review Published': '2026-01-05', 'Cleanliness Rating': '4', 'Overall Rating': '5', 'Check-in': '2026-01-01', 'Check-out': '2026-01-04', 'Public Review': ' Nice ', 'Location Rating': '3', 'Category Comments': 'CLEANLINESS: Hair; dust: on floor; LOCATION: Too far\nCHECK-IN: Late', Tags: 'CHECKIN:GUEST_REVIEW_HOST_POSITIVE_EASY_TO_FIND; LOCATION:LOCATION_OTHER' };
const HEADER = Object.keys(SAMPLE_ROW);

test('an Airbnb file is read by its column names', () => {
  const file = readAirbnbReviews(HEADER, [SAMPLE_ROW]);
  assert.equal(file.ok, true);
  assert.deepEqual([file.reviews[0].confirmationCode, file.reviews[0].cleanliness, file.reviews[0].comment], ['HMTEST0001', 4, 'Nice']);
  assert.deepEqual(file.reviews[0].categoryRatings, [{ category: 'cleanliness', rating: 4 }, { category: 'location', rating: 3 }]);
  assert.equal(file.reviews[0].cleanlinessComment, 'Hair; dust: on floor');
  assert.deepEqual(file.reviews[0].categoryComments, [{ category: 'cleanliness', comment: 'Hair; dust: on floor' }, { category: 'location', comment: 'Too far' }, { category: 'checkin', comment: 'Late' }]);
  assert.deepEqual(file.reviews[0].tags, ['guest_review_host_positive_easy_to_find', 'location_other']);
});

test('a wrong file, a repeated code, a bad rating or a bad date is refused', () => {
  assert.equal(readAirbnbReviews(['Name'], [{ Name: 'x' }]).ok, false);
  assert.equal(readAirbnbReviews(HEADER, [SAMPLE_ROW, SAMPLE_ROW]).ok, false);
  assert.equal(readAirbnbReviews(HEADER, [{ ...SAMPLE_ROW, 'Cleanliness Rating': '' }]).ok, false);
  assert.equal(readAirbnbReviews(HEADER, [{ ...SAMPLE_ROW, 'Check-in': '2026-02-31' }]).ok, false);
});

const WINDOWS_TEXT = new TextDecoder('windows-1252');
const openedInExcel = (text) => WINDOWS_TEXT.decode(new TextEncoder().encode(text));

test('a file whose letters were broken by Excel is refused', () => {
  for (const words of ['很感谢房东达人的包容', 'ดีครับ', '🙏', 'Noiré City', 'Great Stay ❤️', 'can’t wait']) {
    assert.equal(isDamagedText(openedInExcel(words)), true, words);
    assert.equal(isDamagedText(words), false, words);
  }
  assert.equal(isDamagedText('Noir\uFFFD City'), true);
  assert.equal(isDamagedText('??????????'), true);
  assert.deepEqual(readAirbnbReviews(HEADER, [{ ...SAMPLE_ROW, 'Public Review': openedInExcel('ดีครับ') }]), { ok: false, error: 'Text is damaged. Upload the original Airbnb file.' });
});

test('real reviews in any language, with accents, or with no words are accepted', () => {
  for (const words of ['Why no towels???', 'We loved the café”…', 'Bien équipé », merci', 'NÃO GOSTEI', 'ÂGE', 'Très agréable à vivre', '👍🏼', '']) assert.equal(isDamagedText(words), false, words);
  const file = readAirbnbReviews(HEADER, [{ ...SAMPLE_ROW, 'Public Review': '' }]);
  assert.equal(file.reviews[0].comment, '');
});
