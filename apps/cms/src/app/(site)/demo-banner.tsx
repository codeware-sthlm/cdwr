import {
  Alert,
  AlertDescription
} from '@codeware/shared/ui/shadcn/components/alert';

import { demoBannerCopy } from './demo-banner-copy';

const code = 'rounded bg-muted px-1 py-0.5 font-mono text-foreground';

/**
 * The bar at the top of a showcase site saying it is a demo, and how to get
 * into its admin. Server-rendered and not dismissible: the site resets every
 * night, so a visitor should always know.
 */
export function DemoBanner({
  locale,
  email,
  password
}: {
  locale: string;
  email: string | null;
  password: string | null;
}) {
  const { notice, login, adminLink } = demoBannerCopy(locale, email, password);

  return (
    <Alert role="note" className="rounded-none border-x-0 border-t-0">
      <AlertDescription>
        <p>
          {notice}
          {login?.kind === 'pending' && ` ${login.text}`}
          {login?.kind === 'ready' && (
            <>
              {' '}
              {login.before}
              <code className={code}>{email}</code>
              {login.between}
              <code className={code}>{password}</code>
              {login.after}{' '}
              {/* The admin is another root layout, so it needs a full load */}
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
              <a href="/admin" className="underline underline-offset-4">
                {adminLink}
              </a>
            </>
          )}
        </p>
      </AlertDescription>
    </Alert>
  );
}
