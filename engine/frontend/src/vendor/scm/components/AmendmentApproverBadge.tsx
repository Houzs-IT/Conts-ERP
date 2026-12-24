import { AMENDMENT_APPROVER_LABEL, AMENDMENT_APPROVER_TONE, type AmendmentApprover } from '../lib/amendment-approver';
import styles from './StatusPill.module.css';

export function AmendmentApproverBadge({ approver }: { approver: AmendmentApprover }) {
  return (
    <QueueApproverBadge approverKey={approver} label={AMENDMENT_APPROVER_LABEL[approver]} tone={AMENDMENT_APPROVER_TONE[approver]} />
  );
}

export function QueueApproverBadge({ approverKey, label, tone }: { approverKey: string; label: string; tone: { bg: string; fg: string } }) {
  return (
    <span className={styles.pill} style={{ background: tone.bg, color: tone.fg }} data-approver={approverKey}>
      {label}
    </span>
  );
}
