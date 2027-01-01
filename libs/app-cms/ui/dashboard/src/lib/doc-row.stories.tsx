import { a11yStory } from '@codeware/shared/util/storybook';
import type { Meta, StoryObj } from '@storybook/react-vite';

import { DocRow } from './doc-row';
import { getSlugIcon } from './slug-icons';

const meta = {
  title: 'App CMS/Dashboard/DocRow'
} satisfies Meta;

export default meta;

export const List: StoryObj = {
  render: () => (
    <div className="flex w-96 flex-col rounded-xl border border-border bg-card p-2">
      <DocRow
        href="#"
        title="Pricing"
        meta="Pages · 12 min ago"
        icon={getSlugIcon('pages')}
        badgeLabel="Published"
      />
      <DocRow
        href="#"
        title="Summer launch"
        meta="Posts · 1 h ago"
        icon={getSlugIcon('posts')}
        badgeLabel="Draft"
      />
      <DocRow
        href="#"
        title="Hero block with a very long title that should truncate"
        meta="Reusable content · yesterday"
        icon={getSlugIcon('reusable-content')}
        badgeLabel="New"
      />
      <DocRow
        href="#"
        title="About us"
        meta="Pages · Draft · 2 d ago"
        icon={getSlugIcon('pages')}
      />
    </div>
  )
};

export const PayloadAdminLight = a11yStory(List, 'payload-admin', 'light');
export const PayloadAdminDark = a11yStory(List, 'payload-admin', 'dark');
export const FrostLight = a11yStory(List, 'frost', 'light');
export const FrostDark = a11yStory(List, 'frost', 'dark');

/** Published rows get a button to the live page; drafts stay as they are. */
export const WithSiteLink: StoryObj = {
  render: () => (
    <div className="flex w-96 flex-col rounded-xl border border-border bg-card p-2">
      <DocRow
        href="#"
        title="Pricing"
        meta="Pages · 12 min ago"
        icon={getSlugIcon('pages')}
        badgeLabel="Published"
        siteHref="https://example.com/pricing"
        siteLabel="View on site"
      />
      <DocRow
        href="#"
        title="Summer launch with a very long title that should truncate"
        meta="Posts · 1 h ago"
        icon={getSlugIcon('posts')}
        badgeLabel="Published"
        siteHref="https://example.com/posts/summer-launch"
        siteLabel="View on site"
      />
      <DocRow
        href="#"
        title="About us"
        meta="Pages · 2 d ago"
        icon={getSlugIcon('pages')}
        badgeLabel="Draft"
      />
    </div>
  )
};

export const WithSiteLinkPayloadAdminLight = a11yStory(
  WithSiteLink,
  'payload-admin',
  'light'
);
export const WithSiteLinkPayloadAdminDark = a11yStory(
  WithSiteLink,
  'payload-admin',
  'dark'
);
export const WithSiteLinkFrostLight = a11yStory(WithSiteLink, 'frost', 'light');
export const WithSiteLinkFrostDark = a11yStory(WithSiteLink, 'frost', 'dark');
