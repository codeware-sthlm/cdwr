'use client';

import { CopyButton } from '@codeware/shared/ui/copy-button';
import { Badge } from '@codeware/shared/ui/shadcn/components/badge';
import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel
} from '@codeware/shared/ui/shadcn/components/field';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { Label } from '@codeware/shared/ui/shadcn/components/label';
import { Separator } from '@codeware/shared/ui/shadcn/components/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger
} from '@codeware/shared/ui/shadcn/components/sheet';
import {
  ToggleGroup,
  ToggleGroupItem
} from '@codeware/shared/ui/shadcn/components/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@codeware/shared/ui/shadcn/components/tooltip';
import {
  type ColorFamily,
  type ColorShade,
  DEFAULT_FONTS,
  DEFAULT_RECIPE,
  type FontFamily,
  NEUTRAL_FAMILIES,
  type ThemeRecipe,
  type ThemeTokens,
  brokenReferences,
  buildThemeTokens,
  checkContrast,
  codewareColors,
  entitledFonts,
  fontFaceCss,
  fontsForSlot,
  isRestrictedFont,
  randomRecipe,
  shade,
  themeFiles
} from '@codeware/shared/util/color';
import { createZip } from '@codeware/shared/util/pure';
import { cn } from '@codeware/shared/util/ui';
import { type VariantProps, cva } from 'class-variance-authority';
import {
  DicesIcon,
  DownloadIcon,
  PanelLeftIcon,
  TriangleAlertIcon
} from 'lucide-react';
import { createContext, useContext, useId, useMemo, useState } from 'react';

import { ContrastReport } from './ContrastReport';
import {
  type RecipeCause,
  type ThemeStudioCopy,
  resolveThemeStudioCopy
} from './copy';
import {
  type DroppedOverrides,
  countOverrides,
  describeRecipeChange,
  dropDerivedOverrides,
  droppedNames,
  mergeDropped,
  restoreDropped
} from './derived-overrides';
import { OverridePanel, type ThemeOverrides } from './OverridePanel';
import { previewCss, previewScope } from './preview-css';
import { ThemePreview } from './ThemePreview';
import { tokenIssues } from './token-issues';

/** Ours, read off the palette so this cannot drift out of step with it. */
const CODEWARE_FAMILIES = Object.keys(
  codewareColors
) as ReadonlyArray<ColorFamily>;

const TAILWIND_HUES = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose'
] as const satisfies ReadonlyArray<ColorFamily>;

/**
 * Offered as brand colours, captioned rather than ruled.
 *
 * A swatch carries only its colour, so without the captions an author has to
 * hover across the row to find anything by name — and at the 500 step the
 * Codeware blue is hard to tell from `blue`, `sky` and `indigo` by eye.
 */
const BRAND_FAMILY_GROUPS = [
  { name: 'Tailwind', families: TAILWIND_HUES },
  { name: 'Codeware', families: CODEWARE_FAMILIES },
  { label: 'groupNeutral', families: NEUTRAL_FAMILIES }
] as const satisfies ReadonlyArray<SwatchGroup>;

/** The copy keys that hold a plain text, which an option names its label by */
type TextKey = {
  [Key in keyof ThemeStudioCopy]: ThemeStudioCopy[Key] extends string
    ? Key
    : never;
}[keyof ThemeStudioCopy];

/**
 * Offered as base colours.
 *
 * Ours are here as well as under brand: the Codeware tenant site paints its
 * surfaces and body text from them, and a theme that cannot name them as its
 * base cannot reproduce that. A chromatic base tints every surface and border,
 * which the contrast report below will say plainly if it goes too far.
 */
const BASE_FAMILY_GROUPS = [
  { label: 'groupNeutral', families: NEUTRAL_FAMILIES },
  { name: 'Codeware', families: CODEWARE_FAMILIES }
] as const satisfies ReadonlyArray<SwatchGroup>;

/**
 * Every family the brand picker offers, which is what it is measured against.
 *
 * `theme-studio.spec.ts` guards this against `COLOR_FAMILIES`: a family added
 * to the palette and not here is nameable by the parser and unreachable by the
 * author — which has already happened twice.
 */
export const BRAND_FAMILIES: ReadonlyArray<ColorFamily> =
  BRAND_FAMILY_GROUPS.flatMap((group) => [...group.families]);

const SURFACE_OPTIONS = [
  { label: 'surfaceLayered', value: 'layered' },
  { label: 'surfaceFlat', value: 'flat' }
] as const satisfies ReadonlyArray<{
  label: TextKey;
  value: ThemeRecipe['surface'];
}>;

/**
 * The three decisions the committed themes make differently.
 *
 * Labelled by what a reader sees rather than by the token they set — "Brand"
 * and "Neutral" say what the buttons will look like, where `primarySource`
 * says nothing to anyone who has not read the template.
 */
const PRIMARY_OPTIONS = [
  { label: 'primaryBrand', value: 'brand' },
  { label: 'primaryNeutral', value: 'base' }
] as const satisfies ReadonlyArray<{
  label: TextKey;
  value: ThemeRecipe['primarySource'];
}>;

const CHART_OPTIONS = [
  { label: 'chartBrand', value: 'brand' },
  { label: 'chartShadcn', value: 'shadcn' },
  { label: 'chartGreyscale', value: 'base' }
] as const satisfies ReadonlyArray<{
  label: TextKey;
  value: ThemeRecipe['chartSource'];
}>;

const LINK_OPTIONS = [
  { label: 'linkOwnStep', value: 'brand' },
  { label: 'linkFollowsPrimary', value: 'primary' }
] as const satisfies ReadonlyArray<{
  label: TextKey;
  value: ThemeRecipe['linkSource'];
}>;

const RADIUS_OPTIONS = [
  { label: 'radiusSquare', value: '0' },
  { label: 'radiusSmall', value: '0.35rem' },
  { label: 'radiusMedium', value: '0.625rem' },
  { label: 'radiusLarge', value: '1rem' }
] as const satisfies ReadonlyArray<{ label: TextKey; value: string }>;

/** Link shades outside this range are either invisible or lost against body text. */
const LINK_SHADES: Array<ColorShade> = ['400', '500', '600', '700', '800'];

/** `yale-blue` reads as a slug; an author should see a name. */
const titleCase = (value: string) =>
  value
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/**
 * Where Radix should portal to.
 *
 * The studio is itself rendered into a portal by its host — in the Payload
 * admin, a fixed overlay at the top of the stack. Radix defaults to
 * `document.body`, which puts tooltips and sheets *beside* that overlay rather
 * than inside it, and they end up painted underneath. Handing them the studio's
 * own root keeps them in its stacking context.
 */
const PortalContainer = createContext<HTMLElement | null>(null);

/** Tooltip that lands inside the studio rather than behind it. */
function Hint({
  label,
  children
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  const container = useContext(PortalContainer);

  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent container={container}>{label}</TooltipContent>
    </Tooltip>
  );
}

/** A text with code between backticks and a stressed word between asterisks */
function WithCode({ text }: { text: string }) {
  return text.split(/(`[^`]*`|\*[^*]*\*)/).map((part, index) => {
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) {
      return <code key={index}>{part.slice(1, -1)}</code>;
    }
    if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

export type ThemeStudioResult = {
  recipe: ThemeRecipe;
  /** Only what was hand-edited; the rest follows the recipe */
  overrides: ThemeOverrides;
  tokensLight: ThemeTokens;
  tokensDark: ThemeTokens;
};

/**
 * How the studio takes its height.
 *
 * `viewport` is an app: it fills the screen and each pane scrolls on its own,
 * which is right where the studio is the whole view. `content` is part of a
 * page: it is as tall as what it holds, and the page does the scrolling.
 */
const studioFrame = cva('flex bg-background text-foreground', {
  variants: {
    fit: {
      viewport: 'h-screen max-h-full overflow-hidden',
      content: ''
    }
  },
  defaultVariants: { fit: 'viewport' }
});

/** A pane's scrolling body, which scrolls only when the studio is the view */
const studioPane = cva('min-h-0 flex-1', {
  variants: {
    fit: {
      viewport: 'overflow-y-auto',
      content: ''
    }
  },
  defaultVariants: { fit: 'viewport' }
});

/**
 * The options column's scrolling body.
 *
 * On a page the preview sets the studio's height, not this long column: it is
 * taken out of the flow and scrolls within whatever height the preview needs.
 */
const optionsPane = cva('min-h-0 flex-1', {
  variants: {
    fit: {
      viewport: 'overflow-y-auto',
      content: 'relative'
    }
  },
  defaultVariants: { fit: 'viewport' }
});

const optionsBody = cva('space-y-5 p-4', {
  variants: {
    fit: {
      viewport: '',
      content: 'absolute inset-0 overflow-y-auto'
    }
  },
  defaultVariants: { fit: 'viewport' }
});

type StudioFit = NonNullable<VariantProps<typeof studioFrame>['fit']>;

type ThemeStudioProps = {
  /** How the studio takes its height; see `studioFrame`. Defaults to `viewport` */
  fit?: StudioFit;
  /**
   * Whether to offer the export to committed theme files.
   *
   * That output is a platform theme — files that ship in the CSS bundle to
   * every tenant, not a token map scoped to one site. Off unless the host says
   * otherwise: defaulting the other way hands it to whoever embeds the studio
   * next without them having to decide.
   */
  canExport?: boolean;
  /**
   * Whether to offer the licensed typefaces.
   *
   * Off by default for the same reason as `canExport`, and the licence makes it
   * sharper: a restricted face may only be embedded on a site Codeware owns, so
   * the host has to say yes rather than inherit it.
   *
   * This only hides the option. The collection refuses a restricted family it
   * is not entitled to, which is what actually holds — `recipe` is a JSON
   * column and never has to pass through this component at all.
   */
  canUseRestrictedFonts?: boolean;
  /**
   * Where the platform serves its own font files, so a face it self-hosts
   * renders here as it does on a site. Without it such a face shows as its
   * fallback; bundled faces render either way.
   */
  fontAssetsBaseUrl?: string;
  /**
   * The licensed faces the theme's workspace may embed, as its
   * `restrictedFonts` lists them.
   *
   * The role says who may choose a licensed face; this says whether the
   * workspace may show one at all. Both have to agree, the same boundary the
   * site renderer holds.
   */
  grantedFonts?: ReadonlyArray<string> | null;
  /**
   * The theme being edited, shown in the header.
   *
   * The studio fills the screen and is opened and closed repeatedly while
   * comparing themes, and nothing else on it says which one is loaded.
   */
  themeName?: string;
  /**
   * The folder the open theme lives in, when it is a committed one.
   *
   * Distinct from {@link themeName}, which is a display label: "Frost" is
   * not a folder the label could be turned back into, and the write-back names
   * a directory. Its
   * absence is meaningful — a theme the studio cannot identify is one it must
   * not offer to replace.
   */
  themeSlug?: string;
  /**
   * Every text the studio shows, English where the host passes nothing.
   * Anything left out keeps its English text.
   */
  copy?: Partial<ThemeStudioCopy>;
  /**
   * What the confirm button says.
   *
   * "Use this theme" is right when the studio is editing the theme it will
   * write back to. Opening a platform theme is not that — what the button does
   * there is fork it — and a button that does not say so is the whole reason
   * the action is hard to find.
   */
  selectLabel?: string;
  /** Recipe to open with, when editing an existing theme */
  recipe?: ThemeRecipe;
  /** Hand-edited tokens to restore alongside the recipe */
  overrides?: ThemeOverrides;
  /** Which scheme the preview opens on; the admin shows both */
  initialScheme?: 'light' | 'dark' | 'both';
  onSelect?: (result: ThemeStudioResult) => void;
  onClose?: () => void;
};

const NO_OVERRIDES: ThemeOverrides = { light: {}, dark: {} };

/**
 * A caption over a row of swatches: a copy key where the caption is a word to
 * translate, a name where it is a brand's own.
 */
type SwatchGroup = { families: ReadonlyArray<ColorFamily> } & (
  { label: TextKey; name?: never } | { name: string; label?: never }
);

/**
 * Swatches under a caption naming what they are.
 *
 * The caption is the separation: a rule between groups read as clutter, and a
 * name is what an author picking a family actually needs, since the swatch
 * itself says nothing until hovered.
 */
function SwatchGroups({
  groups,
  copy,
  selected,
  onSelect
}: {
  groups: ReadonlyArray<SwatchGroup>;
  copy: ThemeStudioCopy;
  selected: ColorFamily;
  onSelect: (family: ColorFamily) => void;
}) {
  return (
    <div className="space-y-2">
      {groups.map((group) => {
        const caption =
          group.label === undefined ? group.name : copy[group.label];

        return (
          <div key={caption} className="space-y-1">
            <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
              {caption}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {group.families.map((family) => (
                <Swatch
                  key={family}
                  family={family}
                  selected={selected === family}
                  onSelect={() => onSelect(family)}
                />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Swatch({
  family,
  selected,
  onSelect
}: {
  family: ColorFamily;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Hint label={titleCase(family)}>
      <button
        type="button"
        onClick={onSelect}
        aria-label={titleCase(family)}
        aria-pressed={selected}
        className={cn(
          'size-7 rounded-md border transition-all focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          selected
            ? 'border-transparent ring-2 ring-ring ring-offset-2'
            : 'border-border hover:scale-110'
        )}
        style={{ background: shade(family, '500') }}
      />
    </Hint>
  );
}

/** A choice list's options, each named by its copy key */
const translated = <Value extends string>(
  options: ReadonlyArray<{ label: TextKey; value: Value }>,
  copy: ThemeStudioCopy
) => options.map(({ label, value }) => ({ value, label: copy[label] }));

/**
 * One choice among a few, as a row of toggles that wraps in the narrow pane.
 *
 * Named by `label`: Radix renders a group of radios, not one control a
 * `FieldLabel`'s `htmlFor` could name.
 */
function Choices<Value extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<{
    value: Value;
    label: React.ReactNode;
    style?: React.CSSProperties;
  }>;
  onChange: (value: Value) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      value={value}
      // Radix clears the value when the active item is pressed again, and
      // every choice here needs one
      onValueChange={(next) => next && onChange(next as Value)}
      variant="outline"
      size="sm"
      spacing={1.5}
      aria-label={label}
      className="flex-wrap"
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          style={option.style}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/**
 * A recipe with any licensed face the studio does not offer put back to the
 * default, so it never shows a font its picker cannot choose.
 *
 * Opening Codeware in a public studio, or for a workspace without the grant,
 * would otherwise carry its heading face into a theme that may not use it.
 */
const withOfferedFonts = (
  recipe: ThemeRecipe,
  offered: Record<'body' | 'heading', ReadonlyArray<FontFamily>>
): ThemeRecipe => {
  const keep = (id: string, slot: 'body' | 'heading') =>
    !isRestrictedFont(id) || offered[slot].some((font) => font.id === id);

  return {
    ...recipe,
    fontBody: keep(recipe.fontBody, 'body')
      ? recipe.fontBody
      : DEFAULT_FONTS.body,
    fontHeading: keep(recipe.fontHeading, 'heading')
      ? recipe.fontHeading
      : DEFAULT_FONTS.heading
  };
};

/**
 * Author a theme from a recipe, with both schemes visible and checked.
 *
 * Four decisions drive all 84 light and 32 dark tokens — the core and prose
 * layers are fixed plumbing, and the shadcn layer is a set of steps off one
 * family. Exposing the tokens themselves would be a worse product and a longer
 * form; the ones that resist a recipe get a per-token override instead.
 *
 * The preview is scoped to its containers rather than the page, so light and
 * dark render together without an iframe and without touching `<html>`.
 */
export function ThemeStudio({
  fit = 'viewport',
  canExport = false,
  canUseRestrictedFonts = false,
  fontAssetsBaseUrl,
  grantedFonts,
  themeName,
  themeSlug,
  copy: hostCopy,
  selectLabel,
  recipe: initialRecipe,
  overrides: initialOverrides,
  initialScheme = 'both',
  onSelect,
  onClose
}: ThemeStudioProps = {}) {
  const scope = useId().replace(/:/g, '');
  const copy = useMemo(() => resolveThemeStudioCopy(hostCopy), [hostCopy]);
  // On a page the studio is not the view: the page owns the one `main` and
  // the `complementary` landmark, so the studio's panes are plain containers
  const Main = fit === 'content' ? 'div' : 'main';
  const Aside = fit === 'content' ? 'div' : 'aside';
  // Who may choose a licensed face, narrowed to what this workspace may show
  const offeredFonts = useMemo(
    () => ({
      heading: entitledFonts(
        fontsForSlot('heading', canUseRestrictedFonts),
        grantedFonts
      ),
      body: entitledFonts(
        fontsForSlot('body', canUseRestrictedFonts),
        grantedFonts
      )
    }),
    [canUseRestrictedFonts, grantedFonts]
  );
  const [recipe, setRecipe] = useState<ThemeRecipe>(() =>
    withOfferedFonts(initialRecipe ?? DEFAULT_RECIPE, offeredFonts)
  );
  const [overrides, setOverrides] = useState<ThemeOverrides>(
    initialOverrides ?? NO_OVERRIDES
  );
  // What the last recipe change took from the overrides, until restored or
  // dismissed
  const [dropped, setDropped] = useState<DroppedOverrides | null>(null);
  const [scheme, setScheme] = useState<'light' | 'dark' | 'both'>(
    initialScheme
  );
  const [optionsOpen, setOptionsOpen] = useState(true);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  // Seeded from the open theme, not left at a placeholder. The name is not
  // decoration: it is the folder the zip unpacks to and the theme the
  // write-back replaces, so defaulting it to `my-theme` while a built-in
  // was on screen produced a payload naming a theme that does not exist
  const [exportName, setExportName] = useState(themeSlug ?? 'my-theme');

  // What the recipe alone produces — the override panel needs it to show what
  // a token would revert to
  const generated = useMemo(() => buildThemeTokens(recipe), [recipe]);
  const { light, dark } = useMemo(
    () => buildThemeTokens(recipe, overrides),
    [recipe, overrides]
  );

  // Dark holds only what changes, so it is checked as the browser cascades it
  const contrast = useMemo(
    () => ({
      light: checkContrast(light),
      dark: checkContrast({ ...light, ...dark })
    }),
    [light, dark]
  );

  // A dangling alias is not a contrast failure — it is the absence of a colour,
  // which the contrast check cannot see because the pair drops out of it
  const broken = useMemo(
    () => [
      ...brokenReferences(light).map((entry) => ({
        ...entry,
        scheme: 'Light'
      })),
      ...brokenReferences({ ...light, ...dark }).map((entry) => ({
        ...entry,
        scheme: 'Dark'
      }))
    ],
    [light, dark]
  );

  // The reports say what is wrong with the theme; this says which row to edit
  const issues = useMemo(
    () => ({
      light: tokenIssues(
        contrast.light,
        broken.filter(({ scheme: on }) => on === 'Light'),
        copy
      ),
      dark: tokenIssues(
        contrast.dark,
        broken.filter(({ scheme: on }) => on === 'Dark'),
        copy
      )
    }),
    [contrast, broken, copy]
  );

  const failures =
    contrast.light.filter(({ passes }) => !passes).length +
    contrast.dark.filter(({ passes }) => !passes).length +
    broken.length;

  const overrideCount = countOverrides(overrides);

  const files = useMemo(
    () => themeFiles(exportName, recipe, overrides),
    [exportName, recipe, overrides]
  );

  const themeJson = useMemo(
    () =>
      JSON.stringify({ recipe, tokensLight: light, tokensDark: dark }, null, 2),
    [recipe, light, dark]
  );

  /** The folder the archive unpacks to, sanitised the way a slug is. */
  const folder =
    exportName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'my-theme';

  /**
   * Save a file, under the name asked for.
   *
   * The anchor is put in the document before it is clicked and taken out after.
   * A detached anchor is enough in Chrome, and is not in Firefox; Safari can
   * ignore `download` on a detached one pointing at a `blob:` URL and navigate
   * instead — at which point the browser names the file after the page, which
   * is how a theme called `codeware` was saved as `Payload Theme.json`.
   *
   * A `File` rather than a `Blob` for the same reason: it carries the name
   * itself, so a browser that disregards the attribute still has one to use.
   */
  const download = (name: string, parts: BlobPart[], type: string) => {
    const url = URL.createObjectURL(new File(parts, name, { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.rel = 'noopener';
    link.style.display = 'none';

    document.body.append(link);
    link.click();
    link.remove();

    // Revoking in the same tick can cancel or truncate the download in some
    // browsers — the click only queues it
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const downloadZip = () =>
    download(
      `${folder}.zip`,
      [
        createZip(
          Object.fromEntries(
            Object.entries(files).map(([name, contents]) => [
              `${folder}/${name}`,
              contents
            ])
          ) as never
        ) as BlobPart
      ],
      'application/zip'
    );

  /**
   * The payload `dev-plugin:theme-write` reads.
   *
   * The generated CSS rather than the recipe: what lands in the repository is
   * then exactly what this screen was showing, with nothing rebuilt in between
   * from a recipe that travelled separately.
   *
   * `tailwind-base.css` is left out on purpose. The generator refuses to write
   * it anyway — a theme's own `@theme inline` block is not the studio's to
   * rewrite — so sending it would only invite the question.
   */
  const downloadWriteBack = () =>
    download(
      `${folder}.theme.json`,
      [
        JSON.stringify(
          {
            name: folder,
            files: {
              'tokens-light.css': files['tokens-light.css'],
              'tokens-dark.css': files['tokens-dark.css']
            }
          },
          null,
          2
        )
      ],
      'application/json'
    );

  const ids = previewScope(scope);

  // The one way the recipe changes: an override whose token the new recipe
  // derives differently would otherwise keep pinning it, and the change would
  // not show
  const changeRecipe = (next: ThemeRecipe, cause?: RecipeCause) => {
    const { kept, dropped: taken } = dropDerivedOverrides(
      overrides,
      generated,
      buildThemeTokens(next)
    );

    if (countOverrides(taken) > 0) {
      setOverrides(kept);
      setDropped((earlier) =>
        mergeDropped(earlier, {
          cause: cause ?? describeRecipeChange(recipe, next),
          tokens: taken
        })
      );
    }
    setRecipe(next);
  };
  const update = (patch: Partial<ThemeRecipe>) =>
    changeRecipe({ ...recipe, ...patch });

  return (
    <TooltipProvider>
      <PortalContainer.Provider value={root}>
        <div ref={setRoot} className={studioFrame({ fit })}>
          <style>{previewCss(scope, light, dark)}</style>
          {/* Every self-served face the pickers offer, so each renders in the
              pills and in the preview once chosen */}
          <style>
            {[...offeredFonts.heading, ...offeredFonts.body]
              .filter((font) => font.file)
              .map((font) => fontFaceCss(font, fontAssetsBaseUrl))
              .join('')}
          </style>

          {optionsOpen && (
            <Aside className="flex min-h-0 w-72 shrink-0 flex-col border-r border-border bg-muted/30">
              <div className="flex h-12 shrink-0 flex-col justify-center border-b px-4">
                <h2 className="text-sm font-semibold">
                  {themeName ?? copy.title}
                </h2>
                {themeName && (
                  <span className="text-xs text-muted-foreground">
                    {copy.title}
                  </span>
                )}
              </div>

              <div className={optionsPane({ fit })}>
                <div
                  className={optionsBody({ fit })}
                  // Taken out of the flow on a page, so it scrolls on its own
                  // and a keyboard needs to reach it to scroll it
                  {...(fit === 'content' && {
                    tabIndex: 0,
                    role: 'group',
                    'aria-label': copy.themeOptions
                  })}
                >
                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.baseColour}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.baseColourHint}
                    </FieldDescription>
                    <SwatchGroups
                      groups={BASE_FAMILY_GROUPS}
                      copy={copy}
                      selected={recipe.baseFamily}
                      onSelect={(family) => update({ baseFamily: family })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.brandColour}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.brandColourHint}
                    </FieldDescription>
                    <SwatchGroups
                      groups={BRAND_FAMILY_GROUPS}
                      copy={copy}
                      selected={recipe.brandFamily}
                      onSelect={(family) => update({ brandFamily: family })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">{copy.headings}</FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.headingsHint}
                    </FieldDescription>
                    <Choices
                      label={copy.headings}
                      value={recipe.fontHeading}
                      options={offeredFonts.heading.map((font) => ({
                        value: font.id,
                        label: font.label,
                        // Each option in its own face, so the choice is seen
                        style: { fontFamily: font.stack }
                      }))}
                      onChange={(fontHeading) => update({ fontHeading })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">{copy.bodyText}</FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.bodyTextHint}
                    </FieldDescription>
                    <Choices
                      label={copy.bodyText}
                      value={recipe.fontBody}
                      options={offeredFonts.body.map((font) => ({
                        value: font.id,
                        label: font.label,
                        // Each option in its own face, so the choice is seen
                        style: { fontFamily: font.stack }
                      }))}
                      onChange={(fontBody) => update({ fontBody })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.pageSurface}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.pageSurfaceHint}
                    </FieldDescription>
                    <Choices
                      label={copy.pageSurface}
                      value={recipe.surface}
                      options={translated(SURFACE_OPTIONS, copy)}
                      onChange={(surface) => update({ surface })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.buttonsAndRings}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.buttonsAndRingsHint}
                    </FieldDescription>
                    <Choices
                      label={copy.buttonsAndRings}
                      value={recipe.primarySource}
                      options={translated(PRIMARY_OPTIONS, copy)}
                      onChange={(primarySource) => update({ primarySource })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.chartSeries}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.chartSeriesHint}
                    </FieldDescription>
                    <Choices
                      label={copy.chartSeries}
                      value={recipe.chartSource}
                      options={translated(CHART_OPTIONS, copy)}
                      onChange={(chartSource) => update({ chartSource })}
                    />
                  </Field>

                  <Separator />

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.cornerRadius}
                    </FieldLabel>
                    <Choices
                      label={copy.cornerRadius}
                      value={recipe.radius}
                      options={translated(RADIUS_OPTIONS, copy)}
                      onChange={(radius) => update({ radius })}
                    />
                  </Field>

                  <Field>
                    <FieldLabel className="text-xs">
                      {copy.linkColour}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.linkColourHint}
                    </FieldDescription>
                    <Choices
                      label={copy.linkColour}
                      value={recipe.linkSource}
                      options={translated(LINK_OPTIONS, copy)}
                      onChange={(linkSource) => update({ linkSource })}
                    />
                  </Field>

                  {/* The shade means nothing once links follow the primary, and
                      a control that changes no colour reads as a broken one */}
                  <Field hidden={recipe.linkSource === 'primary'}>
                    <FieldLabel className="text-xs">
                      {copy.linkStrength}
                    </FieldLabel>
                    <FieldDescription className="text-xs">
                      {copy.linkStrengthHint}
                    </FieldDescription>
                    {/* One child after the hint, as in every other field, so
                        the hint sits as close to its label */}
                    <div className="space-y-2">
                      {(['light', 'dark'] as const).map((forScheme) => {
                        const caption =
                          forScheme === 'light' ? copy.light : copy.dark;

                        return (
                          <div key={forScheme} className="space-y-1">
                            <span className="text-xs text-muted-foreground">
                              {caption}
                            </span>
                            <Choices
                              label={`${copy.linkStrength} ${caption}`}
                              value={recipe.linkShade[forScheme]}
                              options={LINK_SHADES.map((step) => ({
                                value: step,
                                label: step
                              }))}
                              onChange={(step) =>
                                update({
                                  linkShade: {
                                    ...recipe.linkShade,
                                    [forScheme]: step
                                  }
                                })
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  </Field>

                  <Separator />

                  <div className="space-y-3">
                    <Label className="text-xs">{copy.readability}</Label>
                    <ContrastReport
                      scheme={copy.light}
                      results={contrast.light}
                      copy={copy}
                    />
                    <ContrastReport
                      scheme={copy.dark}
                      results={contrast.dark}
                      copy={copy}
                    />
                  </div>

                  <Separator />

                  <div className="space-y-2">
                    <Sheet>
                      <SheetTrigger asChild>
                        <Button variant="outline" size="sm" className="w-full">
                          {copy.fineTuneTokens}
                          {overrideCount > 0 && ` (${overrideCount})`}
                          {dropped && (
                            <Badge variant="warning">
                              {copy.droppedCount({
                                count: droppedNames(dropped.tokens).length
                              })}
                            </Badge>
                          )}
                        </Button>
                      </SheetTrigger>
                      <SheetContent
                        side="left"
                        container={root}
                        size="lg"
                        className="flex flex-col gap-4 p-4"
                      >
                        <SheetHeader className="p-0">
                          <SheetTitle>{copy.fineTuneTokens}</SheetTitle>
                          <SheetDescription>
                            {copy.fineTuneDescription}
                          </SheetDescription>
                        </SheetHeader>
                        <OverridePanel
                          generated={generated}
                          container={root}
                          copy={copy}
                          overrides={overrides}
                          issues={issues}
                          dropped={dropped}
                          onRestore={() => {
                            if (dropped) {
                              setOverrides(
                                restoreDropped(overrides, dropped.tokens)
                              );
                            }
                            setDropped(null);
                          }}
                          onDismiss={() => setDropped(null)}
                          onChange={setOverrides}
                        />
                      </SheetContent>
                    </Sheet>

                    {canExport && (
                      <Sheet>
                        <SheetTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="w-full"
                          >
                            {copy.exportFiles}
                          </Button>
                        </SheetTrigger>
                        <SheetContent
                          side="left"
                          container={root}
                          size="lg"
                          className="flex flex-col gap-4 p-4"
                        >
                          <SheetHeader className="p-0">
                            <SheetTitle>{copy.exportFiles}</SheetTitle>
                            <SheetDescription>
                              {copy.exportDescription}
                            </SheetDescription>
                          </SheetHeader>

                          <Field className="gap-1">
                            <FieldLabel className="text-xs">
                              {copy.themeName}
                            </FieldLabel>
                            <Input
                              value={exportName}
                              onChange={(event) =>
                                setExportName(event.target.value)
                              }
                              aria-label={copy.themeName}
                              placeholder="my-theme"
                              className="h-8 font-mono text-xs"
                            />
                            <FieldDescription className="text-xs">
                              {copy.themeNameHint}
                            </FieldDescription>
                          </Field>

                          <Separator />

                          {/* Three outcomes, not one download with footnotes.
                              They differ by where the files end up, and only
                              the last needs the theme to already exist */}
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <FieldContent>
                                <FieldLabel className="text-xs">
                                  {copy.exportTakeAway}
                                </FieldLabel>
                                <FieldDescription className="text-xs">
                                  {copy.exportTakeAwayHint}
                                </FieldDescription>
                              </FieldContent>
                              <Button
                                size="sm"
                                variant="outline"
                                className="shrink-0"
                                onClick={downloadZip}
                              >
                                <DownloadIcon className="size-4" />
                                {folder}.zip
                              </Button>
                            </div>
                          </div>

                          <Separator />

                          <Field>
                            <FieldLabel className="text-xs">
                              {copy.exportNew}
                            </FieldLabel>
                            <FieldDescription className="text-xs">
                              {copy.exportNewHint}
                            </FieldDescription>
                            <ol className="space-y-2 text-xs text-muted-foreground">
                              <li>
                                <span className="font-medium text-foreground">
                                  {copy.exportUnpack}
                                </span>
                                <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-2 font-mono text-[11px]">
                                  {`unzip ~/Downloads/${folder}.zip -d libs/shared/theme/src/lib/`}
                                </pre>
                              </li>
                              <li>
                                <span className="font-medium text-foreground">
                                  {copy.exportRegister}
                                </span>
                                <p className="mt-1">
                                  <WithCode
                                    text={copy.exportRegisterBody({ folder })}
                                  />
                                </p>
                              </li>
                              <li>
                                <span className="font-medium text-foreground">
                                  {copy.exportRegenerate}
                                </span>
                                <pre className="mt-1 overflow-x-auto rounded-md bg-muted p-2 font-mono text-[11px]">
                                  {'nx daemon --stop && nx sync'}
                                </pre>
                                <p className="mt-1">
                                  <WithCode text={copy.exportRegenerateHint} />
                                </p>
                              </li>
                            </ol>
                          </Field>

                          <Separator />

                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <FieldContent>
                                <FieldLabel className="text-xs">
                                  {copy.exportReplace}
                                </FieldLabel>
                                <FieldDescription className="text-xs">
                                  {themeSlug
                                    ? copy.exportReplaceHint({
                                        theme: themeSlug
                                      })
                                    : copy.exportReplaceUnknown}
                                </FieldDescription>
                              </FieldContent>
                              {themeSlug && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="shrink-0"
                                  onClick={downloadWriteBack}
                                >
                                  <DownloadIcon className="size-4" />
                                  {folder}.theme.json
                                </Button>
                              )}
                            </div>
                            {themeSlug && (
                              <>
                                <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-[11px]">
                                  {`nx g dev-plugin:theme-write --from=~/Downloads/${folder}.theme.json`}
                                </pre>
                                <p className="text-xs text-muted-foreground">
                                  <WithCode text={copy.exportReplaceAfter} />
                                </p>
                              </>
                            )}
                          </div>
                        </SheetContent>
                      </Sheet>
                    )}

                    <Sheet>
                      <SheetTrigger asChild>
                        <Button variant="outline" size="sm" className="w-full">
                          {copy.viewJson}
                        </Button>
                      </SheetTrigger>
                      <SheetContent
                        side="left"
                        container={root}
                        size="lg"
                        className="flex flex-col gap-4 p-4"
                      >
                        <SheetHeader className="p-0">
                          <SheetTitle>{copy.jsonTitle}</SheetTitle>
                          <SheetDescription>
                            {copy.jsonDescription}
                          </SheetDescription>
                        </SheetHeader>
                        <div className="relative min-h-0 flex-1">
                          <CopyButton code={themeJson} label={copy.copyJson} />
                          <div className="h-full overflow-auto">
                            <pre className="rounded-md bg-muted p-3 pr-12 font-mono text-[11px] leading-relaxed">
                              {themeJson}
                            </pre>
                          </div>
                        </div>
                      </SheetContent>
                    </Sheet>
                  </div>
                </div>
              </div>
            </Aside>
          )}

          <Main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
              <div className="flex items-center gap-3">
                <Hint label={optionsOpen ? copy.hideOptions : copy.showOptions}>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={
                      optionsOpen
                        ? copy.hideOptionsLabel
                        : copy.showOptionsLabel
                    }
                    aria-expanded={optionsOpen}
                    onClick={() => setOptionsOpen((open) => !open)}
                  >
                    <PanelLeftIcon className="size-4" />
                  </Button>
                </Hint>

                {/* Lives here rather than in the panel, so it survives collapsing */}
                <Hint label={copy.shuffleHint}>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    onClick={() => changeRecipe(randomRecipe(), 'causeShuffle')}
                    aria-label={copy.shuffleLabel}
                  >
                    <DicesIcon className="size-4" />
                  </Button>
                </Hint>

                <ToggleGroup
                  type="single"
                  value={scheme}
                  // Radix clears the value when the active item is pressed
                  // again, and there is no "no scheme" to fall back to
                  onValueChange={(value) =>
                    value && setScheme(value as 'light' | 'dark' | 'both')
                  }
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-label={copy.previewScheme}
                >
                  <ToggleGroupItem value="light">{copy.light}</ToggleGroupItem>
                  <ToggleGroupItem value="dark">{copy.dark}</ToggleGroupItem>
                  <ToggleGroupItem value="both">{copy.both}</ToggleGroupItem>
                </ToggleGroup>
              </div>

              <div className="flex items-center gap-2">
                {failures > 0 && (
                  <span className="flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-xs font-medium text-destructive-subtle">
                    <TriangleAlertIcon className="size-3.5" />
                    {failures === 1
                      ? copy.contrastIssueOne
                      : copy.contrastIssueMany({ count: failures })}
                  </span>
                )}
                {onSelect && (
                  <Button
                    size="sm"
                    // Every built-in clears the report, so nothing legitimate
                    // needs an exception any more. The save is refused
                    // server-side regardless; keeping the button live would
                    // only trade a disabled control for a rejected write
                    disabled={failures > 0}
                    title={failures > 0 ? copy.fixContrast : undefined}
                    onClick={() =>
                      onSelect({
                        recipe,
                        overrides,
                        tokensLight: light,
                        tokensDark: dark
                      })
                    }
                  >
                    {selectLabel ?? copy.selectTheme}
                  </Button>
                )}
                {onClose && (
                  <Button size="sm" variant="ghost" onClick={onClose}>
                    {copy.close}
                  </Button>
                )}
              </div>
            </header>

            <div className={studioPane({ fit })}>
              <div
                className={cn(
                  'gap-4 p-5',
                  scheme === 'both' ? 'grid lg:grid-cols-2' : 'flex flex-col'
                )}
              >
                {scheme !== 'dark' && <ThemePreview id={ids.light} />}
                {scheme !== 'light' && <ThemePreview id={ids.dark} dark />}
              </div>
            </div>
          </Main>
        </div>
      </PortalContainer.Provider>
    </TooltipProvider>
  );
}

export default ThemeStudio;
