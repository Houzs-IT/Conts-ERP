import { useNavigate } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { screenClosed } from '../lib/navigation';
import { useSession } from '../lib/session';

const IT_SUPPORT = 'https://support.houzscentury.com/health';

/** The old System health address, kept because old notices, emails and bookmarks open it. */
export default function SystemHealthMovedPage() {
  const navigate = useNavigate();
  const { user } = useSession();
  const stayed = [{ label: 'History: who changed what', path: '/system/audit' }, { label: 'Messages not sent', path: '/system/messages-not-sent' }]
    .filter(page => !screenClosed(page.path, user?.access));
  return (
    <>
      <PageHeader title="System health moved" />
      <Card>
        <div className="flex flex-col gap-4 p-5 max-md:p-4">
          <p className="m-0 text-copy leading-relaxed text-ink">
            System health is now in IT Support, together with every other system. It opens for the IT team.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={() => window.open(IT_SUPPORT, '_blank', 'noopener')}>Open System health in IT Support</Button>
            <Button size="sm" variant="secondary" onClick={() => navigate('/system/it-support')}>Report a problem</Button>
          </div>
          {stayed.length > 0 && (
            <div className="flex flex-col gap-2 pt-4 [border-top:1px_solid_var(--color-line-soft)]">
              <span className="text-meta text-muted-ink">These stayed here:</span>
              <div className="flex flex-wrap gap-2">
                {stayed.map(page => <Button key={page.path} size="sm" variant="secondary" onClick={() => navigate(page.path)}>{page.label}</Button>)}
              </div>
            </div>
          )}
        </div>
      </Card>
    </>
  );
}
