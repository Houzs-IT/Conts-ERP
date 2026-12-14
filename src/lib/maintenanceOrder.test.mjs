import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onOpenTab, onOfficeTab, waitingFor, openOrder, isOffDayPassKey, isContractorJob } from './maintenanceOrder.ts';

const TOMORROW = '2026-11-13';
const job = (facts) => ({
  state: 'open', urgency: 'normal', jobType: 'normal', dueOn: null, reportedAt: '2026-11-01T02:00:00Z',
  ownerApprovalRequired: false, ownerApprovedAt: null, chargeTo: 'owner', endedAt: null, supportRequestedAt: null, ...facts,
});

test('keepsFinishedJobsAndJobsWaitingForTheirOwnerOffTheOpenTab', () => {
  assert.equal(onOpenTab(job({ state: 'resolved' }), TOMORROW), false);
  assert.equal(onOpenTab(job({ ownerApprovalRequired: true }), TOMORROW), false);
  assert.equal(onOpenTab(job({ ownerApprovalRequired: true, chargeTo: 'the_conts' }), TOMORROW), true);
});

test('holdsBackAPassKeyForADayAfterTomorrowUnlessItIsUrgent', () => {
  assert.equal(isOffDayPassKey(job({ jobType: 'pass_key', dueOn: '2026-11-14' }), TOMORROW), true);
  assert.equal(isOffDayPassKey(job({ jobType: 'pass_key', dueOn: TOMORROW }), TOMORROW), false);
  assert.equal(isOffDayPassKey(job({ jobType: 'pass_key', dueOn: '2026-11-14', urgency: 'urgent' }), TOMORROW), false);
});

test('ordersUrgentThenPassKeyThenNormalByDueDayThenReported', () => {
  const rows = [
    job({ id: 'n-late', dueOn: '2026-11-20' }),
    job({ id: 'n-early', reportedAt: '2026-11-05T01:00:00Z' }),
    job({ id: 'pk', jobType: 'pass_key', dueOn: TOMORROW }),
    job({ id: 'u', jobType: 'urgent', urgency: 'urgent' }),
    job({ id: 'n-first', reportedAt: '2026-11-05T00:00:00Z' }),
  ];
  assert.deepEqual(rows.sort(openOrder).map(r => r.id), ['u', 'pk', 'n-first', 'n-early', 'n-late']);
});

test('aDamageReportAndAContractorOnlyJobWithNobodyWaitForTheOfficeNotUnderOpen', () => {
  const report = job({ officeReason: 'damage_report' });
  assert.equal(waitingFor(report), 'damage_report');
  assert.equal(onOpenTab(report, TOMORROW), false);
  assert.equal(onOfficeTab(report), true);
  const pest = job({ contractorOnly: true, vendorName: null });
  assert.equal(waitingFor(pest), 'contractor');
  assert.equal(onOpenTab(pest, TOMORROW), false);
  // A contractor named: it is his, under Open.
  const named = job({ contractorOnly: true, vendorName: 'Klang Valley Pest Co' });
  assert.equal(waitingFor(named), null);
  assert.equal(onOpenTab(named, TOMORROW), true);
  assert.equal(onOfficeTab(named), false);
});

test('aClosedReportNoLongerWaitsAndSupportShowsUnderBothTabs', () => {
  assert.equal(waitingFor(job({ state: 'resolved', officeReason: 'damage_report' })), null);
  assert.equal(onOfficeTab(job({ state: 'resolved', officeReason: 'damage_report' })), false);
  const support = job({ state: 'in_progress', vendorName: 'Hafiz', supportRequestedAt: '2026-12-09T03:00:00Z' });
  assert.equal(onOfficeTab(support), true);
  assert.equal(onOpenTab(support, TOMORROW), true);
  assert.equal(onOfficeTab(job({ state: 'in_progress', vendorName: 'Hafiz', supportRequestedAt: '2026-12-09T03:00:00Z', endedAt: '2026-12-09T05:00:00Z' })), false);
});

test('aContractorJobIsOneWithAContractorNamedOrWaitingForOne', () => {
  // Named: the kind of the person decides.
  assert.equal(isContractorJob(job({ vendorName: 'Klang Valley Pest Co', assigneeKind: 'contractor' })), true);
  assert.equal(isContractorJob(job({ vendorName: 'Hafiz', assigneeKind: 'in_house' })), false);
  // Nobody named: a kind only a contractor does, or a technician's Need outsource.
  assert.equal(isContractorJob(job({ contractorOnly: true, vendorName: null })), true);
  assert.equal(isContractorJob(job({ officeReason: 'need_outsource' })), true);
  assert.equal(isContractorJob(job({ officeReason: 'damage_report' })), false);
  assert.equal(isContractorJob(job({})), false);
  // A contractor-only kind with a technician named cannot happen; the name still decides.
  assert.equal(isContractorJob(job({ contractorOnly: true, vendorName: 'Hafiz', assigneeKind: 'in_house' })), false);
});
