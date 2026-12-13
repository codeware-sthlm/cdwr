'use client';

import type {
  FooterData,
  NavigationItem
} from '@codeware/shared/util/payload-api';
import { cn } from '@codeware/shared/util/ui';
import { House } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Container } from '../layout/Container';
import { DesktopNavigation } from '../navigation/DesktopNavigation';
import { Footer } from '../navigation/Footer';
import type { MemberSessionData } from '../navigation/MemberSession';
import { MobileNavigation } from '../navigation/MobileNavigation';
import { usePayload } from '../providers/PayloadProvider';
import { ColorSchemeSwitch } from '../theme/ColorSchemeSwitch';
import { LocaleSelect } from '../theme/LocaleSelect';
import { ThemeSelect } from '../theme/ThemeSelect';
import { handleAsRoute } from '../utils/internal-link';
import { siteIconStyle } from '../utils/site-icon-style';
import { TenantIcon } from '../utils/TenantIcon';

type RenderLayoutProps = {
  /**
   * A full-width bar above the header, such as a demo notice. Rendered first in
   * the layout column, which sits above the fixed background panel, so the
   * panel doesn't cover it and it pushes the header down. Pass it here rather
   * than rendering it before this component, where the panel paints over it.
   */
  banner?: React.ReactNode;
  children: React.ReactNode;
  /**
   * Footer content, or `null` when the tenant has no footer.
   * The app is responsible for fetching this data.
   */
  footer: FooterData | null;
  /**
   * Navigation items for the header.
   * The app is responsible for fetching this data.
   */
  navigationTree: NavigationItem[];
  /**
   * Sign in / sign out slot for the footer, when the tenant has members-only
   * content. The app is responsible for resolving it.
   */
  session?: MemberSessionData;
};

/**
 * Framework-agnostic layout component for CMS sites.
 *
 * Renders the main layout structure with:
 * - An optional full-width banner above the header
 * - Header with logo, navigation (desktop/mobile), and color scheme switch
 * - Main content area
 * - Footer as configured in the CMS site settings
 *
 * **Usage:**
 * The app is responsible for:
 * - Fetching navigation and footer data
 * - Providing PayloadProvider context with framework-specific implementations
 * - Wrapping with theme provider if needed (e.g., next-themes for Next.js)
 *
 * @example
 * ```tsx
 * // In Next.js app
 * const navigationTree = await getNavigationTree(payload);
 * const footer = await getFooter(payload, navigationTree);
 *
 * return (
 *   <Providers>
 *     <RenderLayout footer={footer} navigationTree={navigationTree}>
 *       {children}
 *     </RenderLayout>
 *   </Providers>
 * );
 * ```
 */
export function RenderLayout({
  banner,
  children,
  footer,
  navigationTree,
  session
}: RenderLayoutProps) {
  const { navigate, iconConfig, iconStyle, brandLabel, localizePath } =
    usePayload();
  const homeHref = localizePath('/');

  const headerRow = useRef<HTMLDivElement>(null);
  const brand = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const desktopNav = useRef<HTMLElement>(null);

  /**
   * Whether the navigation fits beside the brand and the controls.
   *
   * A media query answers a different question — it knows the viewport width,
   * not whether *these* labels fit — so six long ones overlap the controls at
   * 900px while three short ones would have been fine at 700px.
   *
   * Everything compared here is a *content* width, and none of it changes when
   * the answer changes: the nav leaves the flow rather than being unmounted, so
   * it still reports its natural width, and the row is sized by its container.
   * Measuring the nav's column instead is what made an earlier attempt oscillate.
   */
  const [fits, setFits] = useState(true);

  useEffect(() => {
    const row = headerRow.current;
    const logo = brand.current;
    const actions = controls.current;
    const nav = desktopNav.current;

    if (!row || !logo || !actions || !nav) {
      return;
    }

    const measure = () => {
      // An open group's panel hangs off the nav and would count as width;
      // the last measurement stands until it closes
      if (nav.querySelector('[data-slot="navigation-menu-content"]')) {
        return;
      }
      const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 0;
      const needed =
        logo.scrollWidth + nav.scrollWidth + actions.scrollWidth + gap * 2;

      setFits(needed <= row.clientWidth);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);

    return () => observer.disconnect();
  }, [navigationTree]);

  return (
    // Clipped sideways: a band on a flat theme reaches the full viewport width,
    // which includes the scrollbar
    <div className="flex w-full overflow-x-clip">
      {/* Create a center aligned section with background space on each side */}
      <div className="fixed inset-0 flex justify-center sm:px-8">
        <div className="flex w-full max-w-7xl lg:px-8">
          {/* Content section */}
          <div className="bg-core-background-content ring-core-sheet-edge w-full ring-1" />
        </div>
      </div>
      {/* Display header, main and footer inside the content section.
          Full viewport height keeps the footer at the bottom on short pages,
          where its surface would otherwise end mid-panel */}
      {/* The footer's margin would leave a strip of page under a closing band */}
      <div className="relative flex min-h-screen w-full flex-col [&:has([data-ends-on-band])_footer]:mt-0">
        {banner}
        <header className="pointer-events-none relative z-50 flex flex-none flex-col">
          <div className="top-0 z-10 h-16 pt-6">
            <Container className="w-full">
              <div ref={headerRow} className="relative flex gap-4">
                <div className="flex min-w-0 flex-1">
                  <div
                    ref={brand}
                    className={cn(
                      'flex h-10 min-w-0 items-center backdrop-blur',
                      !brandLabel && 'w-10'
                    )}
                  >
                    {/* An anchor, not a button: a real href keeps
                        middle-click, right-click → copy link, and crawlers
                        working. Matches every other internal link here. */}
                    <a
                      href={homeHref}
                      onClick={(e) => {
                        if (!handleAsRoute(e)) return;
                        navigate(homeHref);
                      }}
                      className={cn(
                        'pointer-events-auto',
                        brandLabel && 'flex min-w-0 items-center gap-2',
                        // The icon alone is smaller than the box; the link
                        // fills it so the tap target stays 40 px
                        !brandLabel && 'flex size-10 items-center'
                      )}
                      // A visible label names the link
                      aria-label={brandLabel ? undefined : 'Home'}
                    >
                      <span className={siteIconStyle({ style: iconStyle })}>
                        {iconConfig ? (
                          <TenantIcon config={iconConfig} size={32} />
                        ) : (
                          <House size={32} />
                        )}
                      </span>
                      {brandLabel && (
                        <span className="text-core-headline max-w-[40vw] truncate font-semibold whitespace-nowrap sm:max-w-xs">
                          {brandLabel}
                        </span>
                      )}
                    </a>
                  </div>
                </div>
                {/* Centred only while the pill is what is shown — the
                    collapsed button belongs beside the controls, where it sits
                    at every other width */}
                <div
                  className={cn(
                    'flex flex-1 items-center justify-end',
                    fits && 'md:justify-center'
                  )}
                >
                  <MobileNavigation
                    navigationTree={navigationTree}
                    className={cn('pointer-events-auto', fits && 'md:hidden')}
                  />
                  {/* Taken out of the flow rather than unmounted when it does
                      not fit, so it keeps reporting the width this decision
                      depends on */}
                  <DesktopNavigation
                    ref={desktopNav}
                    navigationTree={navigationTree}
                    className={cn(
                      'pointer-events-auto hidden md:block',
                      !fits && 'md:invisible md:absolute'
                    )}
                  />
                </div>
                {/* Claims a third only while the pill needs the middle one
                    centred. Once the nav has collapsed to a button there is
                    nothing to centre, and the third it was reserving is what
                    left that button stranded away from these icons */}
                <div
                  className={cn(
                    'flex items-center justify-end',
                    fits && 'md:flex-1'
                  )}
                >
                  {/* All controls are conditional and all may be absent —
                      `gap` rather than margins so the row simply collapses */}
                  <div
                    ref={controls}
                    className="pointer-events-auto flex items-center gap-2"
                  >
                    <LocaleSelect />
                    <ThemeSelect />
                    <ColorSchemeSwitch />
                  </div>
                </div>
              </div>
            </Container>
          </div>
        </header>

        <main className="flex-auto">{children}</main>
        <Footer footer={footer} session={session} />
      </div>
    </div>
  );
}
