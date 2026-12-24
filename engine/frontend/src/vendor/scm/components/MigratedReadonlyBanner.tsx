import {
  migratedReadonly,
  migratedReadonlyReason,
  type SoDetailGateHeader,
} from '../lib/so-detail-gates';

const SHELL: React.CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 9,
  background: 'rgba(232, 107, 58, 0.08)',
  border: '1px solid var(--c-orange, #e86b3a)',
  padding: '10px 12px', marginBottom: 12,
  fontSize: 12, lineHeight: 1.5, color: '#8a4a24',
};

export function MigratedReadonlyBanner({
  header,
  rounded = 10,
}: {
  header: SoDetailGateHeader | null | undefined;
  rounded?: number;
}) {
  if (!migratedReadonly(header)) return null;
  return (
    <div data-testid="so-migrated-readonly-banner" role="status" style={{ ...SHELL, borderRadius: rounded }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#c66a34" strokeWidth="2" strokeLinecap="round" style={{ flexShrink: 0, marginTop: 1 }}>
        <rect x="4" y="10" width="16" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </svg>
      <div>
        <b>View only &mdash; carried over from AutoCount.</b> {migratedReadonlyReason(header)}
      </div>
    </div>
  );
}
