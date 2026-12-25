import { useState, type ReactNode } from 'react';
import Icon from '../Icon';
import { Button } from '../Button';

/** On a phone, a list's extra filters wait behind one button that says how many are on; search stays outside it.
 *  On a wider screen the filters stand in the page as before. */
export function PhoneFilters({ label, on, children }: { label: string; on: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="touch" variant="secondary" className="md:!hidden self-start" live aria-expanded={open}
        icon={<Icon name="ListFilter" size="sm" />} onClick={() => setOpen(v => !v)}>
        {on ? `${label} (${on})` : label}
      </Button>
      <div className={open ? 'contents' : 'contents max-md:hidden'}>{children}</div>
    </>
  );
}
