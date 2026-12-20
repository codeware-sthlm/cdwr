import type { ThemeRecipe, ThemeTokens } from '@codeware/shared/util/color';
import type {
  CalloutBlock,
  CodeBlock,
  ContentBlock,
  CustomComponent,
  CustomComponentBlock,
  FeatureSectionBlock,
  FileAreaBlock,
  FormBlock,
  GalleryBlock,
  HeroBlock,
  ImageBlock,
  LetterBlock,
  Page,
  PillListBlock,
  Place,
  Post,
  PostsBlock,
  ReusableContent,
  ReusableContentBlock,
  SiteSetting,
  TestimonialBlock,
  Tour
} from '@codeware/shared/util/payload-types';
import type { TailwindColor } from '@codeware/shared/util/tailwind';
import type * as HeroIcons from '@heroicons/react/20/solid';

import type { BundledMediaFile, BundledStockMediaFile } from './bundled-media';

// Type-only, so the icon package is erased rather than pulled in. A workspace
// boundary would forbid reaching into the ui lib that owns the same union;
// an npm package is nobody's layer

/**
 * One site, stated as data.
 *
 * Deliberately **not** `PlatformDefinition`. That one names a tenant's
 * membership by `lookupSlug` and its data carries api keys as literals, which
 * is right for what creates its own tenants and impossible for a real one:
 * the tenant already exists and its key is a production secret. A site
 * definition describes content and carries no identity at all — the tenant
 * is named when the definition is applied.
 *
 * Authored as TypeScript rather than JSON, so the compiler checks a block's
 * shape against the same generated types Payload renders from. What a
 * definition cannot express, the platform cannot render.
 */

/**
 * Payload's own per-row id, which a definition never states. The block name an
 * editor sees in the admin's layout list stays: it is content.
 *
 * Distributive on purpose. `Omit` over a union keeps only the keys every member
 * shares, which quietly collapsed twelve block types into their common fields —
 * a definition could then state a `hero` but not its `eyebrow`. The
 * `T extends unknown` clause maps each member separately.
 */
type Authored<T> = T extends unknown ? Omit<T, 'id'> : never;

type LayoutBlock = Page['layout'][number];

/**
 * The blocks that point at a document, and so cannot be stated as-is.
 */
type ReferencingBlock =
  | CalloutBlock
  | ContentBlock
  | CustomComponentBlock
  | FeatureSectionBlock
  | FileAreaBlock
  | FormBlock
  | GalleryBlock
  | HeroBlock
  | ImageBlock
  | LetterBlock
  | PillListBlock
  | PostsBlock
  | ReusableContentBlock
  | TestimonialBlock;

/**
 * Everything else, taken straight from the generated types.
 *
 * Nothing in these blocks refers to another document, so there is nothing to
 * resolve and no reason to restate them here — `about`, `block-gallery`,
 * `card`, `code`, `coming-soon`, `feature-cards`, `showcase`,
 * `social-media`, `spacing`, `theme-studio` and `tours`.
 */
export type PlainBlockDefinition = Authored<
  Exclude<LayoutBlock, ReferencingBlock>
>;

/** The plain blocks, named so a new one cannot slip in unclassified. */
type PlainBlockType =
  | 'about'
  | 'block-gallery'
  | 'card'
  | 'code'
  | 'coming-soon'
  | 'feature-cards'
  | 'showcase'
  | 'social-media'
  | 'spacing'
  | 'theme-studio'
  | 'tours';

type UnclassifiedBlockType = Exclude<
  LayoutBlock['blockType'],
  PlainBlockType | ReferencingBlock['blockType']
>;

/**
 * Fails to compile when Payload gains a layout block nobody has classified.
 *
 * Without it a new block that points at a document lands in
 * `PlainBlockDefinition` by omission: its reference field keeps the generated
 * `number | Document` type, a definition would have to state a database id, and
 * `resolveBlockReferences` would never resolve it. That compiles and passes.
 *
 * Add the block to `ReferencingBlock` if it points at a document, or to
 * `PlainBlockType` if it does not.
 */
export type AssertEveryBlockClassified<
  TUnclassified extends never = UnclassifiedBlockType
> = TUnclassified;

/**
 * How a definition points at something it also defines.
 *
 * Ids do not exist until the apply creates the documents, so a definition names
 * its own content the way a person would. The same indirection a platform
 * definition's memberships use, minus the tenant.
 */
export type MediaRef = { lookupFilename: string };
/**
 * A tour's hero image: this definition's own `media` when it lists the file,
 * else the platform's shared stock library, which only dev and preview fill.
 * Same shape as `MediaRef` — a different name so the fallback is never
 * forgotten at a call site.
 */
export type StockMediaRef = { lookupFilename: string };
export type TagRef = { lookupSlug: string };
export type FormRef = { lookupTitle: string };
/** Reusable content has no slug, so it is named the way a form is */
export type ReusableContentRef = { lookupTitle: string };

/**
 * Body text, stated as markdown.
 *
 * Payload stores rich text as Lexical, which is a tree nobody writes by hand —
 * a definition carrying it would be unreadable, and unreadable is the one thing
 * this format cannot be. So markdown is resolved like any other reference: the
 * definition says what it means, the apply produces what Payload stores.
 */
export type RichTextRef = { markdown: string };

/**
 * A person, named the way a person is.
 *
 * Users are not stated by a definition — they belong to the workspace, not to
 * the site — so this resolves against the tenant's existing users rather than
 * against the definition, the way reusable content does.
 */
export type UserRef = { lookupEmail: string };

/** Replaces a block's document field with the reference a definition states. */
type WithRef<TBlock, TField extends keyof TBlock, TRef> = Omit<
  Authored<TBlock>,
  TField
> & { [K in TField]?: TRef | null };

export type HeroBlockDefinition = WithRef<HeroBlock, 'media', MediaRef>;
export type CalloutBlockDefinition = WithRef<CalloutBlock, 'image', MediaRef>;
export type ImageBlockDefinition = WithRef<ImageBlock, 'media', MediaRef>;
export type FeatureSectionBlockDefinition = WithRef<
  FeatureSectionBlock,
  'media',
  MediaRef
>;
/** Two things to resolve: the form it points at, and its intro copy. */
export type FormBlockDefinition = Omit<
  WithRef<FormBlock, 'form', FormRef>,
  'introContent'
> & {
  introContent?: RichTextRef | null;
};
/** Components are keyed by slug, which the collection has */
export type CustomComponentRef = { lookupSlug: string };
export type CustomComponentBlockDefinition = WithRef<
  CustomComponentBlock,
  'component',
  CustomComponentRef
>;
export type ReusableContentBlockDefinition = WithRef<
  ReusableContentBlock,
  'reusableContent',
  ReusableContentRef
>;

/**
 * Columns of body text.
 *
 * `blocks` takes only blocks without a document reference, for now code. A
 * column can also nest a form, an image or reusable content, and each of those
 * needs its own reference treatment before a definition could state one.
 * Leaving them out makes the attempt a type error rather than a database id
 * smuggled into a nested block.
 */
export type ContentBlockDefinition = Omit<Authored<ContentBlock>, 'columns'> & {
  columns?: Array<{
    size?: NonNullable<ContentBlock['columns']>[number]['size'];
    richText?: RichTextRef | null;
    blocks?: Array<Authored<CodeBlock>> | null;
  }> | null;
};

/** Two media fields rather than one: the author's avatar and the logo. */
export type TestimonialBlockDefinition = Omit<
  Authored<TestimonialBlock>,
  'author' | 'logo'
> & {
  author: Omit<TestimonialBlock['author'], 'avatar'> & {
    avatar?: MediaRef | null;
  };
  logo?: MediaRef | null;
};

/** Two media fields in the signature group: the portrait and the handwriting. */
export type LetterBlockDefinition = Omit<Authored<LetterBlock>, 'signature'> & {
  signature?: Omit<
    NonNullable<LetterBlock['signature']>,
    'portrait' | 'signatureImage'
  > & {
    portrait?: MediaRef | null;
    signatureImage?: MediaRef | null;
  };
};

/** A media field and a list of tags. */
export type FileAreaBlockDefinition = Omit<
  Authored<FileAreaBlock>,
  'media' | 'tags'
> & {
  media?: MediaRef | null;
  tags?: Array<TagRef> | null;
};

/** Categories are keyed by slug, as a post states its own */
export type CategoryRef = { lookupSlug: string };

/** A posts listing, filtered on the categories it names. */
export type PostsBlockDefinition = Omit<Authored<PostsBlock>, 'categories'> & {
  categories?: Array<CategoryRef> | null;
};

type Pill = NonNullable<PillListBlock['items']>[number];

/**
 * A pill's own logo is stated as SVG code only.
 *
 * The admin also takes an upload, but a definition would have to point at it,
 * and a mark small enough for a pill is better as markup anyway: it can follow
 * the text colour, which an image cannot.
 */
export type PillListBlockDefinition = Omit<Authored<PillListBlock>, 'items'> & {
  items?: Array<
    Omit<Pill, 'id' | 'logo'> & {
      logo?: { source: 'svg'; svgCode: string } | null;
    }
  > | null;
};

type GalleryItem = NonNullable<GalleryBlock['items']>[number];

/**
 * A gallery's photos each point at a media document, stated by filename.
 *
 * `size` and `caption` are kept as authored; `id` is left out, as on every
 * array row a definition states.
 */
export type GalleryBlockDefinition = Omit<Authored<GalleryBlock>, 'items'> & {
  items: Array<Omit<GalleryItem, 'id' | 'image'> & { image: MediaRef }>;
};

/** Any block a definition may place on a page. */
export type BlockDefinition =
  | PlainBlockDefinition
  | HeroBlockDefinition
  | CalloutBlockDefinition
  | ImageBlockDefinition
  | FeatureSectionBlockDefinition
  | FormBlockDefinition
  | GalleryBlockDefinition
  | CustomComponentBlockDefinition
  | ContentBlockDefinition
  | ReusableContentBlockDefinition
  | TestimonialBlockDefinition
  | LetterBlockDefinition
  | FileAreaBlockDefinition
  | PillListBlockDefinition
  | PostsBlockDefinition;

export type MediaDefinition = {
  /**
   * What blocks and pages refer to this image by.
   *
   * Name one of the files that ship with the seed, or one of the platform's
   * stock photos, and the apply knows where it is — a typo is then a compile
   * error rather than a failed upload. Any other name needs `filePath` to say
   * where it comes from.
   */
  filename: BundledMediaFile | BundledStockMediaFile | (string & {});
  alt: string;
  /** An absolute path or an http(s) URL. Optional for a bundled file */
  filePath?: string;
  tags?: Array<TagRef>;
  /**
   * Served without authentication.
   *
   * Access control, not a detail: a file area's downloads and the images
   * inside a document are fetched by a browser that carries no api key, so
   * they are unreachable without this. Defaults to false, like the field.
   */
  external?: boolean;
};

/** What the admin's icon picker offers */
export type HeroIconName = keyof typeof HeroIcons;

export type TagDefinition = {
  name: string;
  slug: string;
  /**
   * The colour and icon its pill is drawn with, which a site would miss.
   *
   * Narrower than the generated type, which says `string` because Payload
   * cannot express what its own icon and colour pickers accept.
   */
  brand?: {
    icon?: HeroIconName | null;
    color?: TailwindColor | null;
  };
};
export type CategoryDefinition = { name: string; slug: string };

/**
 * What search engines and link previews show for a page or post.
 *
 * Lives in the definition, not in the admin, so a fresh apply that recreates
 * the document never loses it. Written to the SEO fields `meta.*`.
 */
export type MetaDefinition = {
  title?: string;
  description?: string;
  image?: MediaRef;
};

export type PageDefinition = Pick<Page, 'name'> & {
  slug: string;
  header?: Page['header'];
  visibility?: Page['visibility'];
  meta?: MetaDefinition;
  /** Created unpublished, so an editor reviews it before visitors see it */
  draft?: boolean;
  layout: Array<BlockDefinition>;
};

export type PostDefinition = Pick<Post, 'title'> & {
  slug: string;
  /** Markdown, converted to Lexical on apply — as the seed already does */
  content: string;
  visibility?: Post['visibility'];
  meta?: MetaDefinition;
  /** Created unpublished, so an editor reviews it before visitors see it */
  draft?: boolean;
  categories?: Array<{ lookupSlug: string }>;
  heroImage?: MediaRef;
  /** Resolved against the tenant's users, who a definition never states */
  authors?: Array<UserRef>;
  /** ISO date. Posts are listed newest first, so a fixed date keeps an order */
  createdAt?: string;
};

/**
 * A piece of content meant to appear in more than one place.
 *
 * Its own layout is restricted to what the collection allows — a subset of a
 * page's blocks, and never a `reusable-content` block itself, which the
 * collection refuses. Deriving from `ReusableContent['layout']` rather than
 * restating the list keeps the two from drifting apart.
 */
export type ReusableContentDefinition = {
  title: string;
  layout: Array<
    Extract<
      BlockDefinition,
      { blockType: ReusableContent['layout'][number]['blockType'] }
    >
  >;
};

/**
 * A winery, hotel or stop a tour visits.
 *
 * Places have no slug — a tour's itinerary names one the way an editor would,
 * by its `name`, within the same definition.
 */
export type PlaceDefinition = Pick<Place, 'name' | 'note' | 'url'> & {
  /** A `platform-labels` name of type `place-kind`, resolved on apply */
  kind: string;
};

/** One day of a tour's itinerary. */
export type TourItineraryDayDefinition = {
  title: string;
  description?: string;
  /** Resolved against this definition's own `places`, by name */
  places?: Array<{ lookupName: string }>;
};

/**
 * A guided tour, stated as data.
 *
 * `maxCustomers` is deliberately absent — capacity is demo data the seed
 * fills in afterwards, not part of what a site is. A showcase states its own
 * in the registry (`tourCapacity`), which the apply writes on the tours it
 * creates.
 */
export type TourDefinition = Pick<
  Tour,
  | 'bookingDeadline'
  | 'currency'
  | 'departureDate'
  | 'departureNote'
  | 'destination'
  | 'duration'
  | 'intent'
  | 'price'
  | 'summary'
  | 'title'
> & {
  slug: string;
  heroImage: StockMediaRef;
  /** Markdown, converted to Lexical on apply — as a post's content is */
  content: string;
  included?: Array<string>;
  notIncluded?: Array<string>;
  itinerary?: Array<TourItineraryDayDefinition>;
};

/** A navigation link points at a page or post this definition states. */
export type NavigationLinkDefinition = {
  reference: { relationTo: 'pages' | 'posts'; lookupSlug: string };
  label?: string;
  /** A button stands out from the links; the footer still lists it as one */
  appearance?: 'link' | 'button';
};

/**
 * A group is a label in the menu that opens to its links; it is not a page.
 * Its children are links, which cannot be buttons.
 */
export type NavigationGroupDefinition = {
  label: string;
  children: Array<Omit<NavigationLinkDefinition, 'appearance'>>;
};

export type NavigationItemDefinition =
  NavigationLinkDefinition | NavigationGroupDefinition;

/**
 * One field of a form that states its own, narrowed to what the form
 * builder's text-like blocks accept.
 */
export type FormFieldDefinition = {
  blockType: 'text' | 'textarea' | 'email' | 'number';
  name: string;
  label: string;
  placeholder?: string;
  /** Columns of six the field spans; six is full width */
  width?: number;
  required?: boolean;
};

/**
 * A form, as the platform builds one.
 *
 * Either the single-email-field contact form (`emailLabel` and
 * `emailPlaceholder`), or one with `fields` of its own. A form with `fields`
 * must have exactly one `email` field named `email`, since the notification
 * subject reads `{{email}}`. The rest of the form builder (selects, checkboxes,
 * dates) is a change to the platform before it is a change to this type.
 */
export type FormDefinition = {
  /** Stable lookup key, and what a `form` block points at */
  title: string;
  submitLabel: string;
  /** Shown after a successful send */
  confirmation: string;
  /** Subject of the notification to the workspace */
  subject: string;
  /**
   * Where a submission is sent.
   *
   * Optional, because a workspace can set a generic recipient in its site
   * settings and let every form fall back to it. Stating it here keeps the
   * form self-contained, which matters when it is created before those
   * settings exist.
   */
  emailTo?: string;
} & (
  | { emailLabel: string; emailPlaceholder: string; fields?: never }
  | {
      fields: Array<FormFieldDefinition>;
      emailLabel?: never;
      emailPlaceholder?: never;
    }
);

/**
 * A custom component, as an editor would save it.
 *
 * Only what an editor writes: the build is the platform's to produce and is
 * never stated, so the component is queued and built after it is applied.
 */
export type CustomComponentDefinition = Pick<
  CustomComponent,
  'name' | 'source'
> & {
  /** What a `custom-component` block points at */
  slug: string;
  propsSchema?: Array<
    Omit<NonNullable<CustomComponent['propsSchema']>[number], 'id'>
  >;
};

/**
 * A theme of the site's own, as the theme studio would save it.
 *
 * Only the decisions are stated: the apply derives both token maps from them
 * with the same call the studio makes, so what lands is what the studio would
 * have saved, and the two cannot drift.
 */
export type CustomThemeDefinition = {
  name: string;
  /** The `data-theme` value, and what site settings name it by */
  slug: string;
  recipe: ThemeRecipe;
  /** Values pinned by hand, applied after the recipe */
  overrides?: { light?: ThemeTokens; dark?: ThemeTokens };
};

/** Everything a definition may say about the site's own settings. */
export type SiteSettingsDefinition = {
  // Partial: a definition states the settings it cares about and leaves the
  // rest as the workspace has them
  general?: Partial<
    Omit<
      NonNullable<SiteSetting['general']>,
      'landingPage' | 'icon' | 'customThemes'
    >
  > & {
    landingPage?: { lookupSlug: string };
    /** Themes this definition states under `customThemes`, by slug */
    customThemes?: Array<{ lookupSlug: string }>;
    /**
     * The site's mark, stated as SVG code only: an upload is a document the
     * definition would have to point at, and markup can follow the text colour
     */
    icon?: Pick<
      NonNullable<NonNullable<SiteSetting['general']>['icon']>,
      'source' | 'svgCode'
    > & { source: 'svg'; svgCode: string };
  };
  footer?: SiteSetting['footer'];
  forms?: {
    /**
     * Days a form submission is kept before the nightly sweep deletes it, at
     * least 1. The privacy page states this period, so state it here whenever
     * the page is rendered with the same number.
     */
    retentionDays?: number;
  };
  legal?: {
    privacyPage?: { lookupSlug: string };
    termsPage?: { lookupSlug: string };
  };
};

/**
 * A whole site, stated as data and applied to a tenant that already exists.
 *
 * Only `name` and `pages` are required. Everything a definition leaves out is
 * left alone on apply rather than cleared: a definition is a statement about
 * what should exist, not an assertion that nothing else may.
 */
export type SiteDefinition = {
  /** Identifies the definition itself, never the tenant it is applied to */
  name: string;
  /** What this definition is for, in a sentence */
  description?: string;
  tags?: Array<TagDefinition>;
  categories?: Array<CategoryDefinition>;
  media?: Array<MediaDefinition>;
  forms?: Array<FormDefinition>;
  customThemes?: Array<CustomThemeDefinition>;
  /** Components built from source, placed by a `custom-component` block */
  customComponents?: Array<CustomComponentDefinition>;
  /** Content meant to appear in more than one page or post, by a `reusable-content` block */
  reusableContent?: Array<ReusableContentDefinition>;
  /** Wineries, hotels and stops a tour's itinerary names */
  places?: Array<PlaceDefinition>;
  tours?: Array<TourDefinition>;
  pages: Array<PageDefinition>;
  posts?: Array<PostDefinition>;
  navigation?: Array<NavigationItemDefinition>;
  siteSettings?: SiteSettingsDefinition;
  /**
   * The same site in other locales, keyed by locale (`{ sv: … }`).
   *
   * Each twin is this definition built again with other copy: the same documents,
   * blocks and lists in the same order, so the apply can write its localized
   * fields into the documents the main definition creates. Only copy may differ.
   */
  translations?: Record<string, Omit<SiteDefinition, 'translations'>>;
};
