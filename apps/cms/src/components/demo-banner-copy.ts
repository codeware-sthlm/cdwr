import { demoEmail, isShowcaseSlug } from '@codeware/shared/util/pure';

/** The part of the served tenant the banner reads; structural, so a spec needs no runtime */
type ServedTenant = {
  locale?: string | null;
  tenant: {
    slug?: string | null;
    showcase?: boolean | null;
    demoPassword?: string | null;
  };
} | null;

/**
 * What the demo banner shows for the served tenant, or `null` when it is no
 * showcase: the host app and every customer's tenant show no banner, and so no
 * login, on the site or on the admin's login page
 */
export function demoBannerProps(config: ServedTenant): {
  locale: string;
  email: string | null;
  password: string | null;
} | null {
  if (config?.tenant.showcase !== true) {
    return null;
  }
  const slug = config.tenant.slug ?? '';

  return {
    locale: config.locale ?? 'en',
    email: isShowcaseSlug(slug) ? demoEmail(slug) : null,
    password: config.tenant.demoPassword ?? null
  };
}

export type DemoBannerCopy = {
  /** What the site is */
  notice: string;
  /** Text around the login; `null` when there is no demo account to name */
  login:
    | { kind: 'ready'; before: string; between: string; after: string }
    | { kind: 'pending'; text: string }
    | null;
  adminLink: string;
  /** What a click on the email or the password does, and what it then says */
  copy: { email: string; password: string; copied: string };
};

/**
 * The words of the demo banner, Swedish on a Swedish site, English otherwise.
 *
 * The login is split around the email and the password so the banner can set
 * those two in monospace without building markup from a string.
 */
export function demoBannerCopy(
  locale: string | null | undefined,
  email: string | null | undefined,
  password: string | null | undefined
): DemoBannerCopy {
  const sv = locale === 'sv';
  const login: DemoBannerCopy['login'] = !email
    ? null
    : password
      ? sv
        ? {
            kind: 'ready',
            before: 'Logga in i admin som ',
            between: ' med lösenordet ',
            after: '.'
          }
        : {
            kind: 'ready',
            before: 'Log in to the admin as ',
            between: ' with the password ',
            after: '.'
          }
      : {
          kind: 'pending',
          text: sv
            ? 'Ett demokonto för admin är på väg.'
            : 'A demo login for the admin is on its way.'
        };

  return {
    notice: sv
      ? 'Detta är en demosajt. Allt återställs varje natt.'
      : 'This is a demo site. Everything is reset every night.',
    login,
    adminLink: sv ? 'Till admin' : 'Go to admin',
    copy: sv
      ? {
          email: 'Kopiera e-postadressen',
          password: 'Kopiera lösenordet',
          copied: 'Kopierat'
        }
      : {
          email: 'Copy the email',
          password: 'Copy the password',
          copied: 'Copied'
        }
  };
}
