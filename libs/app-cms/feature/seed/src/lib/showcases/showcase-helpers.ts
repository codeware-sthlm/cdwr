import { oklchToRgb, parseColor, toHex } from '@codeware/shared/util/color';
import {
  SHOWCASE_LISTING,
  type ShowcaseSlug
} from '@codeware/shared/util/pure';
import {
  type BundledMediaFile,
  type BundledStockMediaFile,
  type MediaDefinition,
  type NavigationItemDefinition,
  platform
} from '@codeware/shared/util/seed';
import { tailwind } from '@codeware/shared/util/tailwind';
import * as HeroIcons from '@heroicons/react/20/solid';
import type { ReactElement } from 'react';

import type { StarterPrivacyFacts } from '../starters/starter-types';

/** The React props a heroicon spells in camelCase, as SVG attributes */
const SVG_ATTRIBUTES: Record<string, string> = {
  clipRule: 'clip-rule',
  fillRule: 'fill-rule',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeWidth: 'stroke-width'
};

/**
 * An element tree of plain SVG tags as markup. A heroicon draws only those,
 * and `react-dom/server` is no import for a module the server components reach
 */
const svgMarkup = (node: unknown): string => {
  if (node === null || node === undefined || node === false) {
    return '';
  }
  if (Array.isArray(node)) {
    return node.map(svgMarkup).join('');
  }
  const { type, props } = node as ReactElement<Record<string, unknown>>;
  if (typeof type !== 'string') {
    throw new Error('A heroicon is expected to draw plain SVG tags');
  }
  const { children, ...rest } = props;
  const attributes = Object.entries(rest)
    .filter(([name, value]) => name !== 'ref' && value != null)
    .map(([name, value]) => ` ${SVG_ATTRIBUTES[name] ?? name}="${value}"`)
    .join('');

  return `<${type}${attributes}>${svgMarkup(children)}</${type}>`;
};

/**
 * A showcase's site icon: the heroicon its cdwr.io card draws, in the card's
 * colour, so the card and the site can't drift apart.
 *
 * A site icon is SVG code or an upload, so the icon is drawn here as SVG. The
 * colour is fixed in hex, since the bitmap favicon's renderer reads no oklch
 */
export const showcaseIcon = (
  slug: ShowcaseSlug
): { source: 'svg'; svgCode: string } => {
  const { icon, color } = SHOWCASE_LISTING[slug].brand;
  const parsed = parseColor(tailwind.color(color));
  if (!parsed) {
    throw new Error(`The colour '${color}' of ${slug} has no value`);
  }
  // A heroicon is a forwardRef, whose render function returns the tree
  const { render } = HeroIcons[icon] as unknown as {
    render: (props: object, ref: null) => ReactElement;
  };

  return {
    source: 'svg',
    svgCode: svgMarkup(render({ fill: toHex(oklchToRgb(parsed)) }, null))
  };
};

/**
 * A stock photo as the site's own media, with the platform's alt text for it.
 * The apply uploads it from the bundled stock files, so production needs no
 * stock library
 */
export const stockPhoto = (
  filename: BundledStockMediaFile
): MediaDefinition => {
  const stock = platform.stockMedia.find((item) => item.filename === filename);
  if (!stock) {
    throw new Error(`The platform has no stock photo '${filename}'`);
  }
  return { filename, alt: stock.alt, external: true };
};

/** One of the site's own bundled photos, served without authentication */
export const bundledPhoto = (
  filename: BundledMediaFile,
  alt: string
): MediaDefinition => ({ filename, alt, external: true });

/** An ISO date the given number of days before `now` */
export const daysAgo = (now: Date, days: number): string =>
  new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();

/** A navigation item that points at a page by its slug */
export const pageLink = (lookupSlug: string): NavigationItemDefinition => ({
  reference: { relationTo: 'pages', lookupSlug }
});

// What the cms does for every tenant it serves, as for kajstroberg.se: form
// mail through Brevo and error reports to Sentry in the EU. Statistics
// depend on how the showcase is provisioned, which states none yet
export const privacyFacts: StarterPrivacyFacts = {
  tourSignups: false,
  tourRetentionDays: 365,
  formsRetentionDays: 365,
  humanCheck: false,
  brevo: true,
  errorMonitoring: true,
  errorMonitoringEu: true,
  analytics: false
};
