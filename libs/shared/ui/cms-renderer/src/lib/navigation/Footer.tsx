'use client';

import { t } from '@codeware/shared/util/i18n';
import type { FooterData } from '@codeware/shared/util/payload-api';
import { formatReleaseName } from '@codeware/shared/util/pure';
import { cn } from '@codeware/shared/util/ui';

import { ContainerInner, ContainerOuter } from '../layout/Container';
import { usePayload } from '../providers/PayloadProvider';
import { SocialLinks } from '../social/SocialLinks';
import { isActivePath } from '../utils/active-path';
import { handleAsRoute } from '../utils/internal-link';
import { siteIconStyle } from '../utils/site-icon-style';
import { TenantIcon } from '../utils/TenantIcon';

import { MemberSession, type MemberSessionData } from './MemberSession';

function NavLink({
  url,
  newTab,
  children
}: {
  url: string;
  newTab: boolean;
  children: React.ReactNode;
}) {
  const { getCurrentPath, localizePath, navigate } = usePayload();
  const href = localizePath(url);

  // The same rule the header navigation uses, so a page the visitor is already
  // on reads the same whichever navigation they look at
  const isActive = isActivePath(getCurrentPath(), url);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!handleAsRoute(e)) return;
    navigate(href, newTab);
  };

  return (
    <a
      href={href}
      onClick={handleClick}
      aria-current={isActive ? 'page' : undefined}
      // Underline gives the hover a second signal beyond the colour shift
      className={cn(
        'transition hover:underline hover:underline-offset-4',
        isActive
          ? 'text-core-nav-link-active'
          : 'hover:text-core-nav-link-hover'
      )}
    >
      {children}
    </a>
  );
}

/** Replace every `{year}` token with the current year. */
const withYear = (copyright: string): string =>
  copyright.replaceAll('{year}', String(new Date().getFullYear()));

/** Links as a wrapping row, used by the compact and standard variants. */
function LinkRow({ links }: { links: FooterData['links'] }) {
  if (!links.length) {
    return null;
  }

  return (
    <div className="flex flex-wrap justify-center gap-x-6 gap-y-1 text-sm font-medium text-core-nav-link">
      {links.map(({ key, label, newTab, url }) => (
        <NavLink key={key} url={url} newTab={newTab}>
          {label}
        </NavLink>
      ))}
    </div>
  );
}

/** Privacy, terms and the licence, beside the copyright on every variant. */
function LegalLinks({
  licence,
  links
}: {
  licence: FooterData['licence'];
  links: FooterData['legalLinks'];
}) {
  if (!links.length && !licence) {
    return null;
  }

  return (
    <span className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
      {links.map(({ key, label, newTab, url }) => (
        <NavLink key={key} url={url} newTab={newTab}>
          {label}
        </NavLink>
      ))}
      {licence &&
        (licence.url ? (
          <NavLink url={licence.url} newTab={licence.newTab}>
            {licence.label}
          </NavLink>
        ) : (
          <span>{licence.label}</span>
        ))}
    </span>
  );
}

/**
 * Copyright, legal links, release line and the link back to the top.
 *
 * Secondary to the content above it. Kept at full muted color — dimming it
 * further fails the contrast check at this size.
 */
function SecondaryLine({
  backToTop,
  className,
  copyright,
  layout = 'stack',
  legalLinks,
  licence,
  showVersion
}: {
  backToTop: boolean;
  className?: string;
  copyright: string | null;
  legalLinks: FooterData['legalLinks'];
  licence: FooterData['licence'];
  /** `row` splits the two texts across the full width from `sm` and up. */
  layout?: 'row' | 'stack';
  showVersion: boolean;
}) {
  const { appInfo, locale } = usePayload();

  if (
    !copyright &&
    !showVersion &&
    !backToTop &&
    !legalLinks.length &&
    !licence
  ) {
    return null;
  }

  const isRow = layout === 'row';

  return (
    <div
      className={cn(
        'flex flex-col items-center gap-1 text-xs text-muted-foreground',
        isRow && 'justify-between sm:flex-row',
        className
      )}
    >
      {(copyright || legalLinks.length > 0 || licence) && (
        <div
          className={cn(
            'flex flex-col items-center gap-1',
            isRow && 'sm:flex-row sm:gap-4'
          )}
        >
          {copyright && <p>{withYear(copyright)}</p>}
          <LegalLinks licence={licence} links={legalLinks} />
        </div>
      )}
      {/* Stays right when the copyright line is turned off */}
      {(showVersion || backToTop) && (
        <div className={cn('flex items-center gap-4', isRow && 'sm:ml-auto')}>
          {showVersion && <p>{formatReleaseName(appInfo)}</p>}
          {/* `#top` scrolls to the top of the page without an element of that
              id, and needs no script */}
          {backToTop && (
            <a
              href="#top"
              className="transition hover:text-core-nav-link-hover hover:underline hover:underline-offset-4"
            >
              {t(locale, 'footer.backToTop')} <span aria-hidden="true">↑</span>
            </a>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Everything on one centered stack — for sites with few pages, where a full
 * footer would outweigh the page above it.
 */
function CompactFooter({
  footer,
  session
}: {
  footer: FooterData;
  session?: MemberSessionData;
}) {
  const {
    backToTop,
    contact,
    copyright,
    legalLinks,
    licence,
    links,
    showVersion,
    tagline
  } = footer;

  return (
    <footer className="mt-12 flex-none border-t border-core-content-border bg-core-background-body">
      <ContainerOuter>
        <div className="py-10">
          <ContainerInner>
            <div className="flex flex-col items-center gap-4 text-center">
              {tagline && (
                <p className="max-w-xl text-sm whitespace-pre-line text-muted-foreground">
                  {tagline}
                </p>
              )}
              <LinkRow links={links} />
              <SocialLinks links={contact} size="compact" />
              {session && <MemberSession session={session} />}
              <SecondaryLine
                backToTop={backToTop}
                copyright={copyright}
                legalLinks={legalLinks}
                licence={licence}
                showVersion={showVersion}
              />
            </div>
          </ContainerInner>
        </div>
      </ContainerOuter>
    </footer>
  );
}

/** Links and contacts share a row, with the secondary line beneath. */
function StandardFooter({
  footer,
  session
}: {
  footer: FooterData;
  session?: MemberSessionData;
}) {
  const {
    backToTop,
    contact,
    copyright,
    legalLinks,
    licence,
    links,
    showVersion,
    tagline
  } = footer;

  return (
    <footer className="mt-16 flex-none border-t border-core-content-border bg-core-background-body">
      <ContainerOuter>
        <div className="pt-10 pb-16">
          <ContainerInner>
            {/* Everything stacks and centers on small screens */}
            <div className="flex flex-col gap-5 text-center sm:text-left">
              {tagline && (
                <p className="mx-auto max-w-xl text-sm whitespace-pre-line text-muted-foreground sm:mx-0">
                  {tagline}
                </p>
              )}
              {(links.length > 0 || contact.length > 0) && (
                <div className="flex flex-col items-center justify-between gap-6 sm:flex-row">
                  <LinkRow links={links} />
                  <SocialLinks links={contact} size="compact" />
                </div>
              )}
              {/* Separates navigation from metadata, as in the expanded variant.
                  The member slot belongs below the line, not beside the page
                  links — it is account state, and above the line it reads as
                  one more place to go */}
              <div className="flex flex-col gap-3 border-t pt-5">
                {session && (
                  <MemberSession
                    className="justify-center sm:justify-start"
                    session={session}
                  />
                )}
                <SecondaryLine
                  backToTop={backToTop}
                  copyright={copyright}
                  layout="row"
                  legalLinks={legalLinks}
                  licence={licence}
                  showVersion={showVersion}
                />
              </div>
            </div>
          </ContainerInner>
        </div>
      </ContainerOuter>
    </footer>
  );
}

/**
 * Brand mark and tagline beside the links, with the secondary line on its own
 * bar — for content-heavy sites that can carry the extra height.
 */
function ExpandedFooter({
  footer,
  session
}: {
  footer: FooterData;
  session?: MemberSessionData;
}) {
  const { iconConfig, iconStyle, locale, localizePath, navigate } =
    usePayload();
  const homeHref = localizePath('/');
  const {
    appName,
    backToTop,
    contact,
    copyright,
    groups,
    legalLinks,
    licence,
    links,
    showVersion,
    tagline
  } = footer;

  const isGrouped = groups.some(({ label }) => label !== null);

  return (
    <footer className="mt-16 flex-none border-t border-core-content-border bg-core-background-body">
      <ContainerOuter>
        <div className="py-12">
          <ContainerInner>
            <div className="grid gap-10 md:grid-cols-2">
              {/* Brand column */}
              <div className="flex flex-col items-center gap-4 text-center md:items-start md:text-left">
                {/* The name labels the link */}
                <a
                  href={homeHref}
                  onClick={(e) => {
                    if (!handleAsRoute(e)) return;
                    navigate(homeHref);
                  }}
                  className="flex items-center gap-3"
                >
                  {iconConfig && (
                    <span className={siteIconStyle({ style: iconStyle })}>
                      <TenantIcon config={iconConfig} size={24} />
                    </span>
                  )}
                  <span className="font-semibold text-core-headline">
                    {appName}
                  </span>
                </a>
                {tagline && (
                  <p className="max-w-sm text-sm whitespace-pre-line text-muted-foreground">
                    {tagline}
                  </p>
                )}
                <SocialLinks links={contact} size="compact" />
                {session && <MemberSession session={session} />}
              </div>

              {/* Links flow down each column beside the brand. Multi-column
                  balances them by height — a grid stretches its rows to the
                  brand column instead, leaving holes in the last row.
                  A second column only earns its keep once the list is long
                  enough to fill it, otherwise the few links drift apart */}
              {links.length > 0 &&
                (isGrouped ? (
                  <nav
                    aria-label={t(locale, 'navigation.footer')}
                    className="grid grid-cols-2 gap-8 text-center text-sm font-medium text-core-nav-link md:text-left lg:grid-cols-3"
                  >
                    {groups.map(({ key, label, links: groupLinks }) => (
                      <div key={key}>
                        {/* The unlabelled column keeps the heading's room, so
                            its first link lines up with the others' */}
                        <h2
                          className={cn(
                            'mb-3 text-xs font-semibold tracking-[0.12em] text-muted-foreground uppercase',
                            !label && 'invisible'
                          )}
                          aria-hidden={!label}
                        >
                          {label ?? '\u00a0'}
                        </h2>
                        <ul className="flex flex-col gap-3">
                          {groupLinks.map((link) => (
                            <li key={link.key}>
                              <NavLink url={link.url} newTab={link.newTab}>
                                {link.label}
                              </NavLink>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </nav>
                ) : (
                  <nav
                    aria-label={t(locale, 'navigation.footer')}
                    className={cn(
                      'gap-x-8 text-center text-xs text-muted-foreground md:text-left',
                      links.length >= 4 ? 'columns-1 sm:columns-2' : 'columns-1'
                    )}
                  >
                    {links.map(({ key, label, newTab, url }) => (
                      <div key={key} className="mb-3 break-inside-avoid">
                        <NavLink url={url} newTab={newTab}>
                          {label}
                        </NavLink>
                      </div>
                    ))}
                  </nav>
                ))}
            </div>

            <SecondaryLine
              backToTop={backToTop}
              className="mt-10 border-t pt-6"
              copyright={copyright}
              layout="row"
              legalLinks={legalLinks}
              licence={licence}
              showVersion={showVersion}
            />
          </ContainerInner>
        </div>
      </ContainerOuter>
    </footer>
  );
}

/**
 * The member slot on its own, for a tenant that has no footer configured.
 *
 * Nothing but the session line, so it reads as a thin bar rather than an
 * empty footer the tenant did not ask for.
 */
function MemberOnlyFooter({ session }: { session: MemberSessionData }) {
  return (
    <footer className="mt-12 flex-none border-t border-core-content-border bg-core-background-body">
      <ContainerOuter>
        <div className="py-6">
          <ContainerInner>
            <MemberSession className="justify-center" session={session} />
          </ContainerInner>
        </div>
      </ContainerOuter>
    </footer>
  );
}

/**
 * Site footer, configured per tenant in the CMS site settings.
 *
 * Renders nothing when the footer is disabled (`footer` is `null`) or when
 * every part of it is turned off — unless a member is signed in, who needs
 * somewhere to sign out from either way.
 */
export function Footer({
  footer,
  session
}: {
  footer: FooterData | null;
  /**
   * Sign in / sign out slot. Omitted on a site with no members-only content.
   */
  session?: MemberSessionData;
}) {
  // A disabled footer still owes a signed-in member the way out. Sign-out is
  // not the tenant's to turn off — the alternative is a session the visitor
  // cannot end from the site that started it
  if (!footer) {
    return session ? <MemberOnlyFooter session={session} /> : null;
  }

  const {
    backToTop,
    contact,
    copyright,
    legalLinks,
    licence,
    links,
    showVersion,
    tagline
  } = footer;

  // Everything can be turned off, which leaves nothing but a border to render.
  // A member slot is reason enough to keep the footer: without it a signed-in
  // visitor would have nowhere to sign out from
  if (
    !session &&
    !tagline &&
    !links.length &&
    !legalLinks.length &&
    !licence &&
    !contact.length &&
    !copyright &&
    !showVersion &&
    !backToTop
  ) {
    return null;
  }

  switch (footer.variant) {
    case 'compact':
      return <CompactFooter footer={footer} session={session} />;
    case 'expanded':
      return <ExpandedFooter footer={footer} session={session} />;
    default:
      return <StandardFooter footer={footer} session={session} />;
  }
}
