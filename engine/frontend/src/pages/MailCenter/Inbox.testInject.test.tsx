/* Experience walk W8-35: the amber "Inject a test email (verify inbox)" showed to everyone on an empty inbox, on every
 * address. A mail admin's click on the live system drops a made-up customer email into the real inbox, and for anyone
 * else the click failed silently. It shows only to a mail admin on a local or test address. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/openLoadedTab', () => ({ openLoadedTab: vi.fn(async () => undefined) }));

import { ToastProvider } from '../../hooks/useToast';
import { ThreadList, testInjectAllowed } from './Inbox';

type ThreadListProps = Parameters<typeof ThreadList>[0];

const mount = (onInjectTest: ThreadListProps['onInjectTest']) =>
  render(
    <ToastProvider>
      <ThreadList
        threads={[]}
        loading={false}
        activeId={null}
        folder={'inbox' as ThreadListProps['folder']}
        density={'comfortable' as ThreadListProps['density']}
        selectedIds={new Set()}
        colorMap={new Map()}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        onInjectTest={onInjectTest}
        onRowAction={vi.fn()}
      />
    </ToastProvider>,
  );

afterEach(cleanup);

describe('the test-email button on an empty inbox', () => {
  it('is not there unless the page hands it an action', () => {
    mount(undefined);
    expect(screen.getByText('No mail yet')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Inject a test email/ })).toBeNull();
  });

  it('is there when the page allows it', () => {
    mount(vi.fn());
    expect(screen.getByRole('button', { name: /Inject a test email/ })).toBeTruthy();
  });

  it('is allowed only to a mail admin on a local or test address', () => {
    expect(testInjectAllowed(true, 'localhost')).toBe(true);
    expect(testInjectAllowed(true, '127.0.0.1')).toBe(true);
    expect(testInjectAllowed(true, 'scm.localhost')).toBe(true);
    expect(testInjectAllowed(true, 'conts.test')).toBe(true);
    expect(testInjectAllowed(false, 'localhost')).toBe(false);
    expect(testInjectAllowed(true, 'theconts-scm-live.pages.dev')).toBe(false);
    expect(testInjectAllowed(true, 'theconts-scm.pages.dev')).toBe(false);
    expect(testInjectAllowed(true, 'erp.theconts.com')).toBe(false);
    expect(testInjectAllowed(true, 'localhost.example.com')).toBe(false);
  });
});
