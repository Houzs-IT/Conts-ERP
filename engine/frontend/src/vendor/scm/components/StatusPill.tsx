import { resolveStatusPill, simplifiedAmendmentPill, STATUS_TONES, type StatusDocType } from '../lib/status-pill';
import styles from './StatusPill.module.css';

export type StatusPillProps = {
  docType: StatusDocType;
  status: string | null | undefined;
  className?: string;
};

export function StatusPill({ docType, status, className }: StatusPillProps) {
  const { label, tone } = resolveStatusPill(docType, status);
  const { bg, fg } = STATUS_TONES[tone];
  return (
    <span className={`${styles.pill} ${className ?? ''}`} style={{ background: bg, color: fg }}>
      {label}
    </span>
  );
}

export function AmendmentStatusPill({ status, className }: { status: string | null | undefined; className?: string }) {
  const { label, tone } = simplifiedAmendmentPill(status);
  const { bg, fg } = STATUS_TONES[tone];
  return (
    <span className={`${styles.pill} ${className ?? ''}`} style={{ background: bg, color: fg }}>
      {label}
    </span>
  );
}

export function TonedPill({ label, tone, className }: { label: string; tone: keyof typeof STATUS_TONES; className?: string }) {
  const { bg, fg } = STATUS_TONES[tone];
  return (
    <span className={`${styles.pill} ${className ?? ''}`} style={{ background: bg, color: fg }}>
      {label}
    </span>
  );
}
