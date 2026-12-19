import { sessionHeaders } from '@codeware/app-cms/data-access';
import { t } from '@codeware/shared/util/i18n';
import { resolveReturnPath } from '@codeware/shared/util/site-gate';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { payloadRuntime } from '../../../../security/payload-runtime';
import {
  MEMBER_LOGIN_CODE_STEP,
  MEMBER_LOGIN_SUBMIT_PATH,
  type MemberLoginError,
  TOTP_VERIFY_PATH,
  loginPageStep
} from '../../../../utils/member-login';

import { MemberCodeForm } from './MemberCodeForm.client';

/** A sign-in form has nothing to offer a search engine */
export const metadata: Metadata = {
  robots: { index: false, follow: false }
};

type Props = {
  // A repeated query key arrives as an array, which `resolveReturnPath` takes
  searchParams: Promise<{
    error?: string | Array<string>;
    from?: string | Array<string>;
    step?: string | Array<string>;
  }>;
};

/**
 * Asks a visitor to sign in so members-only content becomes readable.
 *
 * Lives in `(site)` rather than beside the platform's own pages, so it renders
 * in the tenant's theme and reads as part of their site. A static segment beats
 * the `[...slug]` catch-all, so a tenant page slugged `login` would be
 * shadowed by this route — worth knowing before naming one that.
 */
export default async function MemberLoginPage({ searchParams }: Props) {
  const { error, from, step } = await searchParams;
  const { payload } = await payloadRuntime();
  // The language comes from the visitor's runtime, the one that reads the
  // page's language prefix; the layout has built it already
  const locale =
    (await payloadRuntime({ asVisitor: true })).tenantConfig?.locale ?? 'en';
  const returnTo = resolveReturnPath(
    Array.isArray(from) ? (from[0] ?? '/') : (from ?? '/')
  );

  const reason = (Array.isArray(error) ? error[0] : error) as
    MemberLoginError | undefined;

  // Coarse on purpose: a wrong password and an unknown address read the same,
  // so the form cannot be used to discover who belongs to this workspace
  const message =
    reason === 'throttled'
      ? t(locale, 'memberLogin.tooManyAttempts')
      : reason === 'setup'
        ? t(locale, 'memberLogin.setupRequired')
        : reason
          ? t(locale, 'memberLogin.failed')
          : null;

  // The code step only for a session that actually owes one; anyone else,
  // including a visitor who typed the address, gets the password form. A
  // session that owes nothing, such as a trusted device, is sent on.
  const stepName = Array.isArray(step) ? step[0] : step;
  const next = loginPageStep(
    stepName,
    stepName === MEMBER_LOGIN_CODE_STEP
      ? (await payload.auth({ headers: sessionHeaders(await headers()) })).user
      : null
  );
  if (next === 'continue') {
    redirect(returnTo);
  }

  if (next === 'code') {
    return (
      <main className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-16">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">
            {t(locale, 'memberLogin.heading')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t(locale, 'memberLogin.codeIntro')}
          </p>
        </div>
        <MemberCodeForm
          returnTo={returnTo}
          verifyPath={TOTP_VERIFY_PATH}
          labels={{
            code: t(locale, 'memberLogin.code'),
            submit: t(locale, 'memberLogin.codeSubmit'),
            failed: t(locale, 'memberLogin.codeFailed'),
            trust: t(locale, 'memberLogin.trustDevice')
          }}
        />
      </main>
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">
          {t(locale, 'memberLogin.heading')}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t(locale, 'memberLogin.intro')}
        </p>
      </div>

      <form
        action={MEMBER_LOGIN_SUBMIT_PATH}
        method="post"
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="from" value={returnTo} />

        <label className="flex flex-col gap-1 text-sm">
          {t(locale, 'memberLogin.email')}
          <input
            type="email"
            name="email"
            autoComplete="email"
            required
            className="rounded-md border border-input bg-background px-3 py-2"
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          {t(locale, 'memberLogin.password')}
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
            className="rounded-md border border-input bg-background px-3 py-2"
          />
        </label>

        <button
          type="submit"
          className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground"
        >
          {t(locale, 'memberLogin.submit')}
        </button>

        {/* Below the action, where the eye already is after pressing it */}
        {message ? (
          <p role="alert" className="text-sm text-destructive">
            {message}
          </p>
        ) : null}
      </form>
    </main>
  );
}
