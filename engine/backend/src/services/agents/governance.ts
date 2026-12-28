export type SpecAgentId =
  | 'HZS-OF-001'
  | 'HZS-DLV-002'
  | 'HZS-COM-003'
  | 'HZS-REP-004'
  | 'HZS-AR-005'
  | 'HZS-SI-006'
  | 'GROUP-GCOA-001';

export type AgentFamily =
  | 'DELIVERY' | 'DOCUMENT' | 'CS' | 'COLLECTION' | 'PROCUREMENT' | 'PMS' | 'OF' | 'SI';

export const FAMILY_TO_SPEC: Partial<Record<AgentFamily, SpecAgentId>> = {
  OF: 'HZS-OF-001',
  SI: 'HZS-SI-006',
  DELIVERY: 'HZS-DLV-002',
  COLLECTION: 'HZS-AR-005',
  PROCUREMENT: 'HZS-REP-004',
};

export interface SpecAgentStatus {
  status: 'FULL' | 'PARTIAL' | 'NONE';
  implemented: readonly string[];
  missing: readonly string[];
}

export const SPEC_AGENT_STATUS: Record<SpecAgentId, SpecAgentStatus> = {
  'HZS-OF-001':  { status: 'FULL',    implemented: ['order-fulfilment.ts + of-agent.ts patrol'], missing: [] },
  'HZS-DLV-002': { status: 'FULL',    implemented: ['delivery family + delivery-planning'], missing: [] },
  'HZS-REP-004': { status: 'FULL',    implemented: ['procurement family + procurement-execute'], missing: [] },
  'HZS-AR-005':  { status: 'PARTIAL', implemented: ['release-gate.ts (§7.10 delivery-release)'],
                   missing: ['receipt→invoice matching (§7.4) — needs a bank feed, which does not exist yet'] },
  'HZS-SI-006':  { status: 'FULL',    implemented: ['si-agent.ts patrol over SO + PMS'], missing: [] },
  'HZS-COM-003': { status: 'PARTIAL', implemented: ['assistant.ts — INTERNAL staff chat only'],
                   missing: ['customer-facing channels (WhatsApp/email inbound→reply); the owner deferred these deliberately'] },
  'GROUP-GCOA-001': {
    status: 'PARTIAL',
    implemented: ['assistant.ts — routes a question to specialists, gathers their own briefs, words ONE answer (§9.1 routing + single management view)'],
    missing: [
      'measurable operating plans with owners/milestones/thresholds (§9.1)',
      'enterprise dependency graph order→material→production→delivery→collection (§9.1)',
      'daily/weekly control-tower review (§9.1)',
      'cross-functional conflict resolution, e.g. delivery urgency vs payment risk (§9.1)',
      'execution verification + recovery tasks when an approved action did not land (§9.1)',
    ],
  },
};

export const UNIMPLEMENTED_SPEC_AGENTS: readonly SpecAgentId[] =
  (Object.keys(SPEC_AGENT_STATUS) as SpecAgentId[]).filter((a) => SPEC_AGENT_STATUS[a].status === 'NONE');

export type AutonomyStage = 1 | 2 | 3;

export interface DecisionAuthority {
  stage1: string;
  stage2: string;
  stage3: string;
  neverAutonomous: string;
}

type Matrix = Record<string, DecisionAuthority>;

const OF: Matrix = {
  READINESS_STATUS:   { stage1: 'Recommend', stage2: 'Self-certify rule-based', stage3: 'Automatic', neverAutonomous: 'Ignore blocker' },
  MISSING_DATA_TASK:  { stage1: 'Create draft', stage2: 'Auto-create', stage3: 'Automatic', neverAutonomous: 'Invent specification' },
  FULFILMENT_SOURCE:  { stage1: 'Recommend', stage2: 'Select within stock/approved source rules', stage3: 'Automatic standard sourcing', neverAutonomous: 'New supplier/contract' },
  COMMITTED_DATE_CHANGE: { stage1: 'Recommend', stage2: 'No self-approval unless customer already selected option', stage3: 'Certified reschedule workflow with customer consent', neverAutonomous: 'Silent date change' },
  DELIVERY_RELEASE:   { stage1: 'Recommend', stage2: 'Approve when all policy gates green', stage3: 'Automatic certified release', neverAutonomous: 'Override payment/quality hold' },
};

const DLV: Matrix = {
  TRIP_GROUPING:      { stage1: 'Recommend', stage2: 'Self-approve within hard constraints', stage3: 'Automatic certified optimiser', neverAutonomous: 'Break hard constraints' },
  VEHICLE_DRIVER_ASSIGNMENT: { stage1: 'Recommend', stage2: 'Within roster/capacity/safety rules', stage3: 'Automatic', neverAutonomous: 'Unsafe or unqualified assignment' },
  TIME_WINDOW_PROPOSAL: { stage1: 'Draft', stage2: 'Confirm from customer-approved options', stage3: 'Automatic consent workflow', neverAutonomous: 'Unilateral change' },
  OUTSOURCE_TRIP:     { stage1: 'Recommend', stage2: 'Within approved vendor/rate/limit', stage3: 'Automatic standard lane', neverAutonomous: 'New vendor/high spend' },
  EMERGENCY_REPLAN:   { stage1: 'Recommend', stage2: 'Auto-replan reversible sequence', stage3: 'Automatic', neverAutonomous: 'Conceal customer impact' },
};

const COM: Matrix = {
  TEMPLATE_SELECTION: { stage1: 'Recommend', stage2: 'Self-select approved template', stage3: 'Automatic', neverAutonomous: 'Use unapproved legal wording' },
  ROUTINE_REMINDER:   { stage1: 'Draft', stage2: 'Auto-send by cadence/consent', stage3: 'Automatic', neverAutonomous: 'Harassment/opt-out breach' },
  UPDATE_STRUCTURED_FIELD: { stage1: 'Propose', stage2: 'High-confidence low-risk field with audit', stage3: 'Automatic certified extraction', neverAutonomous: 'Price/refund/contract change' },
  DELIVERY_CONFIRMATION: { stage1: 'Record proposal', stage2: 'Auto-record explicit customer choice', stage3: 'Automatic', neverAutonomous: 'Infer silence as consent' },
  COMPLAINT_RESOLUTION: { stage1: 'Classify only', stage2: 'No approval', stage3: 'No approval', neverAutonomous: 'Promise remedy' },
};

const REP: Matrix = {
  NET_REPLENISHMENT:  { stage1: 'Calculate', stage2: 'Self-certify', stage3: 'Automatic', neverAutonomous: 'Ignore reservation' },
  WAREHOUSE_TRANSFER: { stage1: 'Recommend', stage2: 'Approve within policy', stage3: 'Automatic standard transfer', neverAutonomous: 'Transfer legal/tax exception' },
  HOOKKA_PRODUCTION_REQUEST: { stage1: 'Draft', stage2: 'Auto-create within capacity agreement', stage3: 'Automatic', neverAutonomous: 'Override Hookka priority' },
  EXTERNAL_PO:        { stage1: 'Approval', stage2: 'Low-value catalogue within limit', stage3: 'Automatic certified repeat', neverAutonomous: 'New/high-value supplier' },
  AGEING_ACTION:      { stage1: 'Recommend', stage2: 'No price/discount approval', stage3: 'Auto-task only', neverAutonomous: 'Write-off/markdown' },
};

const AR: Matrix = {
  BALANCE_CALCULATION: { stage1: 'Calculate', stage2: 'Self-certify', stage3: 'Automatic', neverAutonomous: 'Alter ledger' },
  RECEIPT_MATCH:      { stage1: 'Propose', stage2: 'Auto-match exact/high-confidence low-risk', stage3: 'Automatic certified rules', neverAutonomous: 'Ambiguous/high-value match' },
  ROUTINE_REMINDER:   { stage1: 'Draft', stage2: 'Auto-send approved cadence', stage3: 'Automatic', neverAutonomous: 'Disputed/opt-out contact' },
  DELIVERY_HOLD:      { stage1: 'Recommend', stage2: 'Automatic policy hold', stage3: 'Automatic', neverAutonomous: 'Use hold as punishment' },
  DELIVERY_RELEASE:   { stage1: 'Recommend', stage2: 'Self-release all gates green within policy', stage3: 'Automatic', neverAutonomous: 'Override credit exception' },
};

const SI: Matrix = {
  INSIGHT_CLASSIFICATION: { stage1: 'Recommend', stage2: 'Self-publish', stage3: 'Automatic', neverAutonomous: 'Hide adverse result' },
  FOLLOW_UP_TASK:     { stage1: 'Draft', stage2: 'Auto-create low-risk task', stage3: 'Automatic', neverAutonomous: 'Spam customer' },
  DEMAND_SIGNAL:      { stage1: 'Calculate', stage2: 'Self-certify', stage3: 'Automatic', neverAutonomous: 'Convert to firm order' },
  DISCOUNT_EXCEPTION: { stage1: 'Flag', stage2: 'No approval', stage3: 'No approval', neverAutonomous: 'Approve discount' },
  EXPERIMENT_PROPOSAL: { stage1: 'Recommend', stage2: 'Small internal test within budget policy', stage3: 'Automatic certified test', neverAutonomous: 'Material campaign spend' },
};

const GCOA: Matrix = {
  ROUTING_DECOMPOSITION: { stage1: 'Autonomous (all stages)', stage2: 'Autonomous', stage3: 'Autonomous', neverAutonomous: 'Routing that changes policy ownership' },
  PRIORITISATION:     { stage1: 'Recommend', stage2: 'Autonomous', stage3: 'Autonomous', neverAutonomous: 'Change committed dates / material spend / contract without approval' },
  LOW_RISK_SEQUENCING: { stage1: 'Recommend', stage2: 'Within policy', stage3: 'Within policy', neverAutonomous: 'Any exception outside thresholds' },
  CROSS_COMPANY_TRANSFER: { stage1: 'Prepare and simulate', stage2: 'Prepare and simulate', stage3: 'Prepare and simulate', neverAutonomous: 'Execute before legal/tax/pricing/accounting certified' },
  FINANCIAL_COMMITMENT: { stage1: 'Never directly', stage2: 'Never directly', stage3: 'Never directly', neverAutonomous: 'Commit funds outside authorised Finance/Procurement workflow' },
  EMERGENCY_STOP:     { stage1: 'Autonomous (safety/fraud/dup/corruption)', stage2: 'Autonomous', stage3: 'Autonomous', neverAutonomous: 'Skip the post-action review' },
  POLICY_THRESHOLD_CHANGE: { stage1: 'No', stage2: 'No', stage3: 'No', neverAutonomous: 'Change policy/threshold without board/management approval' },
};

export const AUTHORITY: Record<SpecAgentId, Matrix> = {
  'HZS-OF-001': OF,
  'HZS-DLV-002': DLV,
  'HZS-COM-003': COM,
  'HZS-REP-004': REP,
  'HZS-AR-005': AR,
  'HZS-SI-006': SI,
  'GROUP-GCOA-001': GCOA,
};

const SHARED: Matrix = {
  CONFIG_TUNING: {
    stage1: 'Propose',
    stage2: 'Self-approve a whitelisted operational parameter within its bounds',
    stage3: 'Automatic',
    neverAutonomous: 'Change a policy / threshold / control requiring board approval',
  },
};

export function authorityFor(agent: SpecAgentId, decisionClass: string): DecisionAuthority | null {
  return AUTHORITY[agent]?.[decisionClass] ?? SHARED[decisionClass] ?? null;
}

/** A class is never-autonomous when its stage-2 AND stage-3 cells both refuse.
 *  Two classes (COM COMPLAINT_RESOLUTION, SI DISCOUNT_EXCEPTION) say "No
 *  approval" at both stages — they never self-execute no matter the stage. */
export function isNeverAutonomous(a: DecisionAuthority): boolean {
  const blocked = (s: string) => /^no approval$/i.test(s.trim());
  return blocked(a.stage2) && blocked(a.stage3);
}

export type DataQuality = 'GREEN' | 'AMBER' | 'RED';

export interface DataQualitySignals {
  missingSource?: boolean;
  reconciliationFailed?: boolean;
  duplicate?: boolean;
  companyMismatch?: boolean;
  integrityAlert?: boolean;
  staleSnapshot?: boolean;
  minorGaps?: boolean;
}

export interface DataQualityVerdict {
  status: DataQuality;
  mustStop: boolean;
  mustDisclose: boolean;
  mayExecuteIrreversible: boolean;
  reasons: string[];
}

export function dataQualityGate(sig: DataQualitySignals): DataQualityVerdict {
  const red: string[] = [];
  if (sig.missingSource) red.push('missing source record');
  if (sig.reconciliationFailed) red.push('reconciliation failed');
  if (sig.duplicate) red.push('duplicate record');
  if (sig.companyMismatch) red.push('company dimension mismatch');
  if (sig.integrityAlert) red.push('integrity alert');
  if (red.length) {
    return { status: 'RED', mustStop: true, mustDisclose: true, mayExecuteIrreversible: false, reasons: red };
  }
  const amber: string[] = [];
  if (sig.staleSnapshot) amber.push('stale snapshot');
  if (sig.minorGaps) amber.push('minor gaps / non-critical conflict');
  if (amber.length) {
    return { status: 'AMBER', mustStop: false, mustDisclose: true, mayExecuteIrreversible: false, reasons: amber };
  }
  return { status: 'GREEN', mustStop: false, mustDisclose: false, mayExecuteIrreversible: true, reasons: [] };
}

export interface SelfApproveRequest {
  agent: SpecAgentId;
  decisionClass: string;
  stage: AutonomyStage;
  dataQuality: DataQuality;
  valueProxy?: number;
  limit?: number;
  counterpartyKnown?: boolean;
}

export interface SelfApproveVerdict {
  ok: boolean;
  reason?: string;
}

/**
 * The one function the auto-approve paths must call before executing on their
 * own. It refuses in the cases the spec says are never the agent's to take
 * alone, so turning a family's `auto_approve` on can no longer mean "approve
 * everything" (§1.2). Every refusal names itself so it lands in the run summary.
 *
 * Order matters: the hardest stops first, so the reason is the most serious one.
 */
export function canSelfApprove(req: SelfApproveRequest): SelfApproveVerdict {
  const a = authorityFor(req.agent, req.decisionClass);
  if (!a) {
    return { ok: false, reason: `${req.agent} has no decision class '${req.decisionClass}' — refusing to self-approve an unknown action` };
  }
  if (isNeverAutonomous(a)) {
    return { ok: false, reason: `'${req.decisionClass}' is never autonomous (${a.neverAutonomous}) — human decision only` };
  }
  const dq = req.dataQuality;
  if (dq === 'RED') {
    return { ok: false, reason: 'data-quality is RED — must stop and escalate, no self-approval' };
  }
  if (req.stage < 2) {
    return { ok: false, reason: 'agent is at Stage 1 for this class — approval is the human role' };
  }
  // AMBER may analyse but not execute anything irreversible (§10.2). Self-
  // approval executes, so AMBER blocks it.
  if (dq === 'AMBER') {
    return { ok: false, reason: 'data-quality is AMBER — may analyse but not self-execute an irreversible action' };
  }
  // "New/high-value supplier" and "New vendor/high spend" are the neverAutonomous
  // cells for EXTERNAL_PO / OUTSOURCE_TRIP — an unknown counterparty is exactly
  // that case, so it is never self-approved. The spec joins the words with a
  // slash ("New/high-value supplier"), so match "new" and "supplier|vendor"
  // independently rather than as an adjacent phrase.
  if (req.counterpartyKnown === false
      && /\bnew\b/i.test(a.neverAutonomous)
      && /(supplier|vendor)/i.test(a.neverAutonomous)) {
    return { ok: false, reason: `counterparty is new — '${a.neverAutonomous}' is never autonomous` };
  }
  if (req.limit != null && req.valueProxy != null && req.valueProxy > req.limit) {
    return { ok: false, reason: `size ${req.valueProxy} exceeds the Stage-2 self-approval limit ${req.limit} — human approval required` };
  }
  return { ok: true };
}

export function canSelfTuneConfig(req: { stage: AutonomyStage; dataQuality: DataQuality }): SelfApproveVerdict {
  if (req.dataQuality === 'RED') {
    return { ok: false, reason: 'data-quality is RED — no self-tuning until it clears' };
  }
  if (req.stage < 2) {
    return { ok: false, reason: 'agent is at Stage 1 — a parameter change is the human role' };
  }
  return { ok: true };
}

export interface DecisionOption {
  label: string;
  isDoNothing?: boolean;
  note?: string;
}

export interface DecisionPacket {
  agent: SpecAgentId;
  decisionClass: string;
  statement: string;
  reason: string;
  evidence: Array<{ ref: string; at?: string; freshness?: DataQuality }>;
  options: DecisionOption[];
  impact: string;
  policy: string;
  confidence: number;
  assumptions: string[];
  reversible: boolean;
  rollback: string;
  verification: string;
  executor: SpecAgentId | 'HUMAN';
  approver?: 'HUMAN' | 'AGENT_AUTO';
  approvalRequired: boolean;
  outcome?: string;
}

export const RUNTIME_STATES = [
  'IDLE', 'OBSERVING', 'ANALYSING', 'WAITING_FOR_DATA', 'WAITING_FOR_APPROVAL',
  'APPROVED', 'EXECUTING', 'VERIFYING', 'COMPLETED', 'FAILED_RECOVERABLE',
  'ESCALATED', 'SUSPENDED',
] as const;
export type RuntimeState = typeof RUNTIME_STATES[number];

export type KillScope = 'ALL' | 'AGENT' | 'CLASS' | 'TOOL' | 'COMPANY' | 'BRANCH';

export interface PromotionGate {
  minAcceptanceOrAccuracy: number;
  minCases: number;
  controls: string;
  exceptions: string;
  businessOutcome: string;
  signOff: string;
}

export const PROMOTION_GATES: { s1ToS2: PromotionGate; s2ToS3: PromotionGate } = {
  s1ToS2: {
    minAcceptanceOrAccuracy: 0.95,
    minCases: 100,
    controls: 'permission, approval, idempotency, rollback and audit tested',
    exceptions: 'known exception taxonomy and escalation owners',
    businessOutcome: 'measured improvement without material adverse impact',
    signOff: 'process owner + Risk/Finance/IT as applicable',
  },
  s2ToS3: {
    minAcceptanceOrAccuracy: 0.99,
    minCases: 500,
    controls: 'automated monitoring, recovery and kill switch tested',
    exceptions: 'exception rate stable and within risk appetite',
    businessOutcome: 'sustained SLA, cost, cash or quality benefit',
    signOff: 'executive owner + control owners + production readiness review',
  },
};
