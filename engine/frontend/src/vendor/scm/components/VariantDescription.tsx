import { buildVariantSummary } from '@2990s/shared';
import { AC_DESC2_MAX } from '../../../lib/acColumnWidths';

export const DESCRIPTION_2_LABEL = 'Description 2';

/* AutoCount stores this string as nvarchar(100) and refuses the WHOLE document
   when a line is over — not the field, the document. Three sales orders sat
   outside the account book on 2026-09-09 for four characters each, and nobody
   could see why from any screen: the refusal was a line in a workflow log.

   THE WARNING LIVES HERE for the reason the label does — twelve screens render
   this component, and the thirteenth gains it without remembering to. It is a
   warning and NOT a block: the owner's standing rule is to loosen restrictions
   rather than wall the workflow, and the ERP has to stay usable on a line the
   accounts cannot yet take. Nothing is ever truncated — Desc2 is what the
   factory builds from. */
const OVERRUN_STYLE = {
  fontSize: 10,
  fontWeight: 600,
  color: '#a1442e',
  background: '#fbeae6',
  border: '1px solid #efc9c0',
  borderRadius: 6,
  padding: '1px 5px',
  marginLeft: 6,
  whiteSpace: 'nowrap',
} as const;

const LABEL_STYLE = {
  fontSize: 10,
  fontWeight: 600,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  opacity: 0.75,
  marginRight: 5,
} as const;

export const VariantDescription = ({
  itemCode, itemGroup, variants, description,
  mutedClassName,
}: {
  itemCode: string;
  itemGroup: string | null;
  variants: unknown;
  description: string | null | undefined;
  mutedClassName?: string;
}) => {
  const summary = buildVariantSummary(
    itemGroup ?? '',
    (variants as Record<string, unknown> | null | undefined) ?? null,
  );
  const desc = (description ?? '').trim();
  const showDesc = Boolean(desc) && desc !== itemCode && !desc.includes(' / ');
  return (
    <div>
      {showDesc && <div>{desc}</div>}
      <div className={mutedClassName} style={{ fontSize: 'var(--fs-11)' }}>
        <span style={LABEL_STYLE}>{DESCRIPTION_2_LABEL}</span>
        <span>{summary || 'Standard'}</span>
        {summary.length > AC_DESC2_MAX && (
          <span style={OVERRUN_STYLE} title={`AutoCount stores Description 2 as ${AC_DESC2_MAX} characters and refuses the whole document when a line is over. Shorten the special order or the colour text on this line.`}>
            {summary.length}/{AC_DESC2_MAX} — too long for AutoCount
          </span>
        )}
      </div>
    </div>
  );
};
