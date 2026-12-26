// What the State and City pickers say when the place typed is not on the list (walk W1-1, W2-6, 26 Dec 2026: they said
// "No states seeded" and "No match for "Kuala"", and nothing about what to do). Addresses are picked from the list,
// never typed (owner, 24 Jul 2026); a missing state or city is added in Sales order > SO Maintenance > Places by someone
// who may change that list, and they get a link there (a new browser tab, so the form being filled is kept).
import { useAuth } from '../lib/auth';
import { SO_MAINTENANCE_PLACES, notOnListText, type PlaceKind } from '../lib/address-cascade';

/** Whether this person may add places. Outside the signed-in app (a test, a bare render) nobody may. */
function useCanAddPlaces(): boolean {
  try {
    return useAuth().canWriteScmConfig;
  } catch {
    return false;
  }
}

export function NotOnList({ kind, typed }: { kind: PlaceKind; typed: string }) {
  const canAdd = useCanAddPlaces();
  const { said, next } = notOnListText(kind, typed, canAdd);
  return (
    <span style={{ whiteSpace: 'normal' }}>
      {said}{' '}
      {canAdd
        ? <a href={SO_MAINTENANCE_PLACES} target="_blank" rel="noopener noreferrer" onMouseDown={(e) => e.preventDefault()}>{next}</a>
        : next}
    </span>
  );
}
