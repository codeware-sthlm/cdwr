'use client';

import { t } from '@codeware/shared/util/i18n';
import { LockKeyhole } from 'lucide-react';

import { usePayload } from '../providers/PayloadProvider';

type DocsSignInProps = {
  /**
   * `signed-out` asks the visitor to sign in, `code` to enter the second factor
   * their session still owes
   */
  state: 'signed-out' | 'code';
  /** Page that asks for credentials */
  loginPath: string;
  /** Its `step` that asks for the code */
  codeStep: string;
};

/**
 * Asks a visitor who can read none of the docs to sign in, in place of a 404.
 *
 * Shown only where signing in would help, so it says no more than the site's
 * own sign-in link: that the site has a member area. A plain link, since the
 * sign-in page does the work and brings the visitor back to this page, in its
 * own language, as `MemberSession` does.
 *
 * **Usage:**
 * The app is responsible for:
 * - Deciding the state from the visitor's session and the tenant's docs
 * - Providing PayloadProvider context
 */
export function DocsSignIn({ state, loginPath, codeStep }: DocsSignInProps) {
  const { getCurrentPath, locale, localizePath } = usePayload();
  const from = localizePath(getCurrentPath());
  const query = new URLSearchParams(
    state === 'code' ? { step: codeStep, from } : { from }
  );
  const href = localizePath(`${loginPath}?${query}`);

  return (
    <div className="px-4 py-8 sm:px-8 lg:px-12">
      <div className="flex max-w-xl flex-col items-start gap-4">
        <LockKeyhole aria-hidden="true" className="size-8 text-core-headline" />
        <h1 className="text-3xl font-bold tracking-tight text-core-headline lg:text-4xl">
          {t(locale, 'docs.membersOnly')}
        </h1>
        <p className="text-lg text-muted-foreground">
          {t(
            locale,
            state === 'code' ? 'docs.membersOnlyCode' : 'docs.membersOnlyIntro'
          )}
        </p>
        <a
          href={href}
          className="mt-2 rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground hover:bg-primary/90"
        >
          {t(
            locale,
            state === 'code'
              ? 'docs.membersOnlyCodeAction'
              : 'memberLogin.heading'
          )}
        </a>
      </div>
    </div>
  );
}
