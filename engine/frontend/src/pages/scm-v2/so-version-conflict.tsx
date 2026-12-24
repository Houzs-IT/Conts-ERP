import { AlertTriangle, History, Save } from 'lucide-react';

const ICON = { size: 15, strokeWidth: 1.75 } as const;

export type SoVersionConflict = { serverVersion: number | null };

const VERSION_CONFLICT_CODES = new Set([
  'so_version_conflict',
  'so_version_required',
  'so_version_invalid',
]);

export function readVersionConflict(
  body: string | undefined | null,
): SoVersionConflict | null {
  if (!body) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const j = parsed as { error?: unknown; currentVersion?: unknown };
  if (typeof j.error !== 'string' || !VERSION_CONFLICT_CODES.has(j.error)) return null;
  const v = j.currentVersion;
  const serverVersion = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  return { serverVersion };
}

export function SoVersionConflictBanner({
  conflict, className, saving, onReview, onProceed,
}: {
  conflict: SoVersionConflict;
  className: string;
  saving: boolean;
  onReview: () => void;
  onProceed: () => void;
}) {
  return (
    <div className={className} role="alert">
      <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <AlertTriangle {...ICON} />
        This order changed while you were editing it.
      </strong>
      <span>
        Someone else saved it, or the system&apos;s own scheduling sweep moved it on.
        Nothing you typed has been lost — it is all still on this screen. Look at
        what changed first; if your version is still the one you want, save it on top.
      </span>
      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 4 }}>
        <button type="button" onClick={onReview} disabled={saving}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 8, border: '1px solid currentColor', background: 'transparent', color: 'inherit', font: 'inherit', cursor: saving ? 'default' : 'pointer' }}>
          <History {...ICON} />
          See what changed
        </button>
        {conflict.serverVersion != null && (
          <button type="button" onClick={onProceed} disabled={saving}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 10px', borderRadius: 8, border: '1px solid currentColor', background: 'transparent', color: 'inherit', font: 'inherit', cursor: saving ? 'default' : 'pointer' }}>
            <Save {...ICON} />
            Save my changes on top
          </button>
        )}
      </div>
    </div>
  );
}
