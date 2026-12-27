import { PRIVACY_URL } from '../lib/privacy';
import { isFieldRole } from '../lib/fieldRoles';
import { STRINGS, usePortalLang } from '../lib/portalI18n';
import { useSession } from '../lib/session';
import Icon from './Icon';

/** The privacy policy from a signed-in screen. A plain link to another site in a new window: inside the phone app it
 *  opens in the phone's browser. Field staff read it in their portal's language; everyone else reads English. */
export default function PrivacyRow() {
  const { user } = useSession();
  const portal = usePortalLang();
  const lang = isFieldRole(user?.role) ? portal : 'en';
  return (
    <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" lang={lang}
      className="flex items-center gap-3 min-h-14 px-5 rounded-card border border-solid border-line bg-card text-copy text-ink no-underline">
      <Icon name="ShieldCheck" size="sm" />
      <span className="flex-1">{STRINGS[lang].common.privacy}</span>
      <Icon name="ExternalLink" size="sm" />
    </a>
  );
}
