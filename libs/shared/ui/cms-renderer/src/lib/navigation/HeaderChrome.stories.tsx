import type {
  NavigationItem,
  NavigationLink
} from '@codeware/shared/util/payload-api';
import { a11yStory } from '@codeware/shared/util/storybook';
import { cn } from '@codeware/shared/util/ui';
import type { Meta, StoryObj } from '@storybook/react-vite';

import {
  PayloadProvider,
  type PayloadValue,
  usePayload
} from '../providers/PayloadProvider';
import { type Chrome, segmentLimit } from '../theme/chrome';
import { ColorSchemeSwitch } from '../theme/ColorSchemeSwitch';
import { LocaleSelect } from '../theme/LocaleSelect';
import { ThemeSelect } from '../theme/ThemeSelect';
import { siteIconStyle } from '../utils/site-icon-style';
import { TenantIcon } from '../utils/TenantIcon';

import { DesktopNavigation } from './DesktopNavigation';
import { MobileNavigation } from './MobileNavigation';

/**
 * The header furniture, together.
 *
 * `chrome` is one decision for four components, so judging it a component at a
 * time misses the thing being judged. These stories put them in the
 * arrangement `RenderLayout` uses.
 */
const meta = {
  title: 'cms-renderer/Header chrome',
  parameters: { layout: 'padded' }
} satisfies Meta;

export default meta;

const link = (key: string, label: string): NavigationLink => ({
  kind: 'link',
  appearance: 'link',
  collection: 'pages',
  key,
  label,
  url: `/${key}`
});

// A group between the links and the button, so every chrome shows a trigger
// and the call to action beside its links
const navigationTree: Array<NavigationItem> = [
  link('blocks', 'Blocks'),
  link('studio', 'Studio'),
  link('architecture', 'Architecture'),
  link('devlog', 'Devlog'),
  {
    kind: 'group',
    key: 'explore',
    label: 'Explore',
    children: [
      link('tours', 'Tours'),
      link('showcase', 'Showcase'),
      link('changelog', 'Changelog')
    ]
  },
  { ...link('start', 'Get started'), appearance: 'button' }
];

/**
 * Cut the toolbar's theme list to `count`, keeping the selected one first.
 *
 * The decorator offers every theme Storybook knows about, which is more than a
 * segmented control will take — so without this the flat expression would only
 * ever show its fallback here.
 */
function trimThemes(value: PayloadValue, count: number) {
  const selected = value.themes.filter(({ value: v }) => v === value.theme);
  const rest = value.themes.filter(({ value: v }) => v !== value.theme);

  return [...selected, ...rest].slice(0, count);
}

/** The header as `RenderLayout` composes it: navigation left, controls right. */
function Header({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-between gap-6">
      <DesktopNavigation
        navigationTree={navigationTree}
        className="max-md:hidden"
        // Several headers on one screen means several navigation landmarks,
        // which a page never has under the same name. Only the stories need
        // this, so an absent label leaves the component's own name in place.
        {...(label ? { 'aria-label': label } : {})}
      />
      <MobileNavigation navigationTree={navigationTree} className="md:hidden" />
      <div className="flex items-center gap-2">
        <LocaleSelect />
        <ThemeSelect />
        <ColorSchemeSwitch />
      </div>
    </div>
  );
}

/**
 * Force one expression regardless of the toolbar, so several can sit on screen
 * at once. Everything else in the context is kept as the decorator built it.
 */
function AtChrome({
  chrome,
  label,
  themeCount = segmentLimit,
  className
}: {
  chrome: Chrome;
  label: string;
  /** How many themes the tenant offers, which is what picks the flat control */
  themeCount?: number;
  className?: string;
}) {
  const value = usePayload();

  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <p className="text-xs tracking-[0.12em] text-muted-foreground uppercase">
        {label}
      </p>
      <PayloadProvider
        value={{ ...value, chrome, themes: trimThemes(value, themeCount) }}
      >
        <Header label={label} />
      </PayloadProvider>
    </div>
  );
}

/** Follows the Chrome toolbar. */
export const Default: StoryObj = {
  render: () => <Header />
};

/**
 * Every expression at once, which is the only way to judge the difference.
 *
 * They differ in form, not only in trim: `outlined` is round, ringed and
 * lifted, and keeps each control's options behind an icon; `flat` is square,
 * filled, and shows them inline. The third row is that same flat expression
 * with more themes than a toolbar will hold — it falls back to a menu, but a
 * square one, so the variant survives its own fallback.
 */
export const BothExpressions: StoryObj = {
  name: 'Framed vs blended',
  render: () => (
    <div className="flex flex-col gap-10">
      {/* Stacked headers are each a stacking context; earlier ones sit above
          later ones, so an open group's panel is not painted over by the next
          header, which a page with one header never has */}
      <AtChrome chrome="outlined" label="Framed" className="relative z-30" />
      <AtChrome chrome="flat" label="Blended" className="relative z-20" />
      <AtChrome
        className="relative z-10"
        chrome="flat"
        label="Blended, past the segment limit"
        themeCount={segmentLimit + 2}
      />
    </div>
  )
};

/** A site offered in two languages gets the switcher beside the theme controls. */
export const WithLanguages: StoryObj = {
  render: () => {
    const value = usePayload();

    return (
      <PayloadProvider
        value={{
          ...value,
          languages: [
            { code: 'en', label: 'English', href: '/', current: true },
            { code: 'sv', label: 'Svenska', href: '/sv', current: false }
          ]
        }}
      >
        <Header />
      </PayloadProvider>
    );
  }
};

/** The site icon in each style, as the header draws it. */
export const IconStyles: StoryObj = {
  render: () => {
    const { iconConfig } = usePayload();

    return (
      <div className="flex items-center gap-8">
        {(['own', 'brand', 'muted'] as const).map((style) => (
          <div key={style} className="flex items-center gap-3">
            <span className={siteIconStyle({ style })}>
              <TenantIcon config={iconConfig} size={32} />
            </span>
            <p className="text-xs tracking-[0.12em] text-muted-foreground uppercase">
              {style}
            </p>
          </div>
        ))}
      </div>
    );
  }
};

const args = {};

export const FrostLight = a11yStory(
  { ...BothExpressions, args },
  'frost',
  'light'
);
export const FrostDark = a11yStory(
  { ...BothExpressions, args },
  'frost',
  'dark'
);
export const SpotlightLight = a11yStory(
  { ...BothExpressions, args },
  'spotlight',
  'light'
);
export const SpotlightDark = a11yStory(
  { ...BothExpressions, args },
  'spotlight',
  'dark'
);
export const CodewareLight = a11yStory(
  { ...BothExpressions, args },
  'codeware',
  'light'
);
export const CodewareDark = a11yStory(
  { ...BothExpressions, args },
  'codeware',
  'dark'
);
