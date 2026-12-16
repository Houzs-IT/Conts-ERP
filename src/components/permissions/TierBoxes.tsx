import { cx } from '../../lib/design-tokens';
import { TIER_LEVELS, type TierLevel, type TierState } from '../../lib/roleGrid';
import { LEVEL_COLOR } from './shared';

export const TIER_LABEL: Record<TierLevel, string> = { view: 'View', edit: 'Edit', full: 'Full' };
export const TIER_HINT: Record<TierLevel, string> = { view: 'Read only', edit: 'Create and change', full: 'Delete and approve' };

export interface TierBoxesProps {
  states: Record<TierLevel, TierState>;
  label: string;
  hasEdit: boolean;
  onlyTier?: TierLevel;
  accentColor?: string;
  isDisabled: boolean;
  isChanged: boolean;
  onRaise: (tier: TierLevel) => void;
  onLower: (tier: TierLevel) => void;
}

export function TierBoxes({ states, label, hasEdit, onlyTier, accentColor, isDisabled, isChanged, onRaise, onLower }: TierBoxesProps) {
  return (
    <>
      {TIER_LEVELS.map(tier => onlyTier && tier !== onlyTier ? (
        <span key={tier} title="Not used here: this is on or off" className="flex justify-center items-center self-stretch text-muted-ink max-md:min-h-11">
          <span aria-hidden="true">-</span>
          <span className="sr-only">{label}: {TIER_LABEL[tier]} is not used here, it is on or off</span>
        </span>
      ) : tier === 'edit' && !hasEdit ? (
        <span key={tier} title="Not used here: changes need Full" className="flex justify-center items-center self-stretch text-muted-ink max-md:min-h-11">
          <span aria-hidden="true">-</span>
          <span className="sr-only">{label}: Edit is not used here, changes need Full</span>
        </span>
      ) : (
        <label key={tier} className={cx('flex justify-center items-center self-stretch max-md:min-h-11', isDisabled ? 'cursor-default' : 'cursor-pointer')}>
          <input
            type="checkbox"
            aria-label={onlyTier ? label : `${label}: ${TIER_LABEL[tier]}`}
            checked={states[tier] === 'on'}
            disabled={isDisabled}
            ref={input => { if (input) input.indeterminate = states[tier] === 'mixed'; }}
            onChange={event => (event.target.checked ? onRaise(tier) : onLower(tier))}
            className="h-[18px] w-[18px] m-0 cursor-pointer disabled:cursor-default max-md:h-[22px] max-md:w-[22px]"
            style={{ accentColor: accentColor ?? LEVEL_COLOR[tier], boxShadow: isChanged ? '0 0 0 2px var(--color-gold)' : undefined, borderRadius: 3 }}
          />
        </label>
      ))}
    </>
  );
}
