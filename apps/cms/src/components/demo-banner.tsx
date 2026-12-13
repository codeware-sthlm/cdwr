import { CopyText } from '@codeware/shared/ui/copy-button';
import {
  Alert,
  AlertDescription
} from '@codeware/shared/ui/shadcn/components/alert';
import { cva } from 'class-variance-authority';

import { demoBannerCopy } from './demo-banner-copy';

const banner = cva('justify-items-center py-4 text-center', {
  variants: {
    place: {
      // A bar across the top of the site
      site: 'rounded-none border-x-0 border-t-0',
      // A card above the admin's login form, in the admin's scoped Tailwind
      login: 'codeware-admin twp'
    }
  }
});

/**
 * The note on a showcase saying it is a demo, and how to get into its admin:
 * a bar on top of the site, and a card on the admin's login page. Click the
 * email or the password to copy it. Server-rendered and not dismissible: the
 * site resets every night, so a visitor should always know.
 */
export function DemoBanner({
  locale,
  email,
  password,
  place = 'site'
}: {
  locale: string;
  email: string | null;
  password: string | null;
  place?: 'site' | 'login';
}) {
  const { notice, login, adminLink, copy } = demoBannerCopy(
    locale,
    email,
    password
  );

  return (
    <Alert role="note" className={banner({ place })}>
      <AlertDescription>
        <p className="leading-8">
          {notice}
          {login?.kind === 'pending' && ` ${login.text}`}
          {login?.kind === 'ready' && email && password && (
            <>
              {' '}
              {login.before}
              <CopyText
                text={email}
                label={copy.email}
                copiedLabel={copy.copied}
              />
              {login.between}
              <CopyText
                text={password}
                label={copy.password}
                copiedLabel={copy.copied}
              />
              {login.after}
              {place === 'site' && (
                <>
                  {' '}
                  {/* The admin is another root layout, so it needs a full load */}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a href="/admin" className="underline underline-offset-4">
                    {adminLink}
                  </a>
                </>
              )}
            </>
          )}
        </p>
      </AlertDescription>
    </Alert>
  );
}
