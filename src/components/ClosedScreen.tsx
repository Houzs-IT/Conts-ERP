import { Link } from 'react-router-dom';
import { findNav, homeFor } from '../lib/navigation';
import { useSession } from '../lib/session';

function EngineNotConnected() {
  return (
    <div className="p-10 text-center">
      <h1 className="m-0 text-[18px] font-semibold">Supply chain is not connected here</h1>
      <p className="mt-2 text-[13px] text-muted-ink">This screen opens from the supply chain system, which is not set up for this account or environment.</p>
    </div>
  );
}

function NoAccess({ path }: { path: string }) {
  const { user } = useSession();
  const at = findNav(path);
  const name = at ? at.page ?? at.label : null;
  return (
    <div className="p-10 text-center">
      <h1 className="m-0 text-[18px] font-semibold">{name ? `You cannot open ${name}` : 'You cannot open this screen'}</h1>
      <p className="mt-2 text-[13px] text-muted-ink">Ask your manager for access. Management sets who can open what, under Users and roles.</p>
      <Link to={user ? homeFor(user) : '/'} className="inline-block mt-3 text-[13px] underline">Go to my home screen</Link>
    </div>
  );
}

/** A screen that is not opened: with a path, one this person has no access to; without, the supply chain that is not set up here. */
export default function ClosedScreen({ path }: { path?: string }) {
  return path ? <NoAccess path={path} /> : <EngineNotConnected />;
}
