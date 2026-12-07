import type { ContrastPairId } from '@codeware/shared/util/color';

/**
 * Every word the studio shows around its preview. A text with values in it is
 * a function of one named-parameter object; a plural is two keys the studio
 * picks between by count. A text that names code puts it between backticks, and one that stresses a
 * word between asterisks.
 * The host may pass its own copy, e.g. a translation.
 *
 * The preview's sample content and the token editor's inner texts stay as they
 * are.
 */
export type ThemeStudioCopy = {
  title: string;
  themeOptions: string;
  hideOptions: string;
  showOptions: string;
  hideOptionsLabel: string;
  showOptionsLabel: string;
  shuffleHint: string;
  shuffleLabel: string;
  previewScheme: string;
  light: string;
  dark: string;
  both: string;
  contrastIssueOne: string;
  contrastIssueMany: (values: { count: number }) => string;
  fixContrast: string;
  selectTheme: string;
  close: string;

  // Options
  baseColour: string;
  baseColourHint: string;
  brandColour: string;
  brandColourHint: string;
  groupNeutral: string;
  headings: string;
  headingsHint: string;
  bodyText: string;
  bodyTextHint: string;
  pageSurface: string;
  pageSurfaceHint: string;
  surfaceLayered: string;
  surfaceFlat: string;
  buttonsAndRings: string;
  buttonsAndRingsHint: string;
  primaryBrand: string;
  primaryNeutral: string;
  chartSeries: string;
  chartSeriesHint: string;
  chartBrand: string;
  chartShadcn: string;
  chartGreyscale: string;
  cornerRadius: string;
  radiusSquare: string;
  radiusSmall: string;
  radiusMedium: string;
  radiusLarge: string;
  linkColour: string;
  linkColourHint: string;
  linkOwnStep: string;
  linkFollowsPrimary: string;
  linkStrength: string;
  linkStrengthHint: string;
  readability: string;

  // Fine-tune
  fineTuneTokens: string;
  fineTuneDescription: string;
  droppedCount: (values: { count: number }) => string;
  filterTokens: string;

  // Export
  exportFiles: string;
  exportDescription: string;
  themeName: string;
  themeNameHint: string;
  exportTakeAway: string;
  exportTakeAwayHint: string;
  exportNew: string;
  exportNewHint: string;
  exportUnpack: string;
  exportRegister: string;
  exportRegisterBody: (values: { folder: string }) => string;
  exportRegenerate: string;
  exportRegenerateHint: string;
  exportReplace: string;
  exportReplaceHint: (values: { theme: string }) => string;
  exportReplaceUnknown: string;
  exportReplaceAfter: string;

  // Theme JSON
  viewJson: string;
  jsonTitle: string;
  jsonDescription: string;
  copyJson: string;

  // Contrast report
  contrastBelowAa: (values: { count: number }) => string;
  contrastPairsPass: (values: { count: number }) => string;
  contrastNeeds: (values: { minimum: number }) => string;
  /** A failing pair's two tokens, e.g. `--foreground on --background` */
  contrastPair: (values: { foreground: string; background: string }) => string;
  /** What breaks when each contrast pair fails; a new pair needs a label */
  contrastUsage: Record<ContrastPairId, string>;

  // Token issues, as the fine-tune rows list them
  issueContrast: (values: {
    usage: string;
    ratio: string;
    minimum: number;
  }) => string;
  issueCycle: (values: { reference: string }) => string;
  issueUndefined: (values: { reference: string }) => string;

  // Fine-tune panel
  restore: string;
  dismiss: string;
  resetCount: (values: { count: number }) => string;
  resetToken: (values: { name: string }) => string;
  edited: string;
  issueBadge: string;
  showIssues: (values: { count: number }) => string;
  showingIssues: (values: { count: number }) => string;
  noneFlagged: string;
  noTokenMatches: (values: { filter: string }) => string;
  droppedAlertOne: (values: { cause: string; names: string }) => string;
  droppedAlertMany: (values: {
    cause: string;
    count: number;
    names: string;
  }) => string;
  droppedMore: (values: { names: string; count: number }) => string;

  // What a recipe change is called in that alert
  causeBase: string;
  causeBrand: string;
  causeSurface: string;
  causeRecipe: string;
  causeChanges: string;
  causeShuffle: string;
};

/** What the contrast report takes from the copy */
export type ContrastReportCopy = Pick<
  ThemeStudioCopy,
  | 'contrastBelowAa'
  | 'contrastPairsPass'
  | 'contrastNeeds'
  | 'contrastPair'
  | 'contrastUsage'
>;

/** What the fine-tune panel takes from the copy */
export type OverridePanelCopy = RecipeChangeCopy &
  Pick<
    ThemeStudioCopy,
    | 'light'
    | 'dark'
    | 'filterTokens'
    | 'restore'
    | 'dismiss'
    | 'resetCount'
    | 'resetToken'
    | 'edited'
    | 'issueBadge'
    | 'showIssues'
    | 'showingIssues'
    | 'noneFlagged'
    | 'noTokenMatches'
    | 'droppedAlertOne'
    | 'droppedAlertMany'
    | 'droppedMore'
  >;

/** What the recipe-change notice takes from the copy */
export type RecipeChangeCopy = Pick<
  ThemeStudioCopy,
  | 'causeBase'
  | 'causeBrand'
  | 'causeSurface'
  | 'causeRecipe'
  | 'causeChanges'
  | 'causeShuffle'
>;

/** Which of those texts names what changed the recipe */
export type RecipeCause = keyof RecipeChangeCopy;

/** What the token issues take from the copy */
export type TokenIssueCopy = Pick<
  ThemeStudioCopy,
  'issueContrast' | 'issueCycle' | 'issueUndefined' | 'contrastUsage'
>;

export const defaultThemeStudioCopy: ThemeStudioCopy = {
  title: 'Theme studio',
  themeOptions: 'Theme options',
  hideOptions: 'Hide options',
  showOptions: 'Show options',
  hideOptionsLabel: 'Hide theme options',
  showOptionsLabel: 'Show theme options',
  shuffleHint:
    'Feeling lucky — rolls a recipe that passes contrast. Fine-tuned tokens the new recipe derives are dropped.',
  shuffleLabel: 'Shuffle the theme',
  previewScheme: 'Preview scheme',
  light: 'Light',
  dark: 'Dark',
  both: 'Both',
  contrastIssueOne: '1 contrast issue',
  contrastIssueMany: ({ count }) => `${count} contrast issues`,
  fixContrast: 'Fix the contrast issues before using this theme',
  selectTheme: 'Use this theme',
  close: 'Close',

  baseColour: 'Base colour',
  baseColourHint: 'Every surface, border and neutral text.',
  brandColour: 'Brand colour',
  brandColourHint:
    'Primary buttons, focus rings, links, active navigation and the chart series.',
  groupNeutral: 'Neutral',
  headings: 'Headings',
  headingsHint:
    'Pairs a display face with a readable body one. Match the body font to keep the page quiet.',
  bodyText: 'Body text',
  bodyTextHint: 'Everything a visitor reads at length.',
  pageSurface: 'Page surface',
  pageSurfaceHint:
    'Whether the content sits on its own surface, framed by the margins and footer, or shares one with them.',
  surfaceLayered: 'Layered',
  surfaceFlat: 'Flat',
  buttonsAndRings: 'Buttons and rings',
  buttonsAndRingsHint:
    'Whether the primary button, focus ring and active sidebar carry the brand colour or stay neutral.',
  primaryBrand: 'Brand',
  primaryNeutral: 'Neutral',
  chartSeries: 'Chart series',
  chartSeriesHint:
    'Five colours spaced off the brand, shadcn’s published set, or a greyscale ramp.',
  chartBrand: 'From the brand',
  chartShadcn: 'shadcn',
  chartGreyscale: 'Greyscale',
  cornerRadius: 'Corner radius',
  radiusSquare: 'Square',
  radiusSmall: 'Small',
  radiusMedium: 'Medium',
  radiusLarge: 'Large',
  linkColour: 'Link colour',
  linkColourHint:
    'A link can take its own step of the brand ramp, or simply be the primary colour.',
  linkOwnStep: 'Its own step',
  linkFollowsPrimary: 'Follows the primary',
  linkStrength: 'Link strength',
  linkStrengthHint: 'Which step of the brand ramp links take.',
  readability: 'Readability',

  fineTuneTokens: 'Fine-tune tokens',
  fineTuneDescription:
    'An edited token stops following the recipe until a change to the recipe derives it again, which drops the edit. Restore brings it back.',
  droppedCount: ({ count }) => `${count} dropped`,
  filterTokens: 'Filter tokens',

  exportFiles: 'Export theme files',
  exportDescription:
    'A committed theme rather than one injected at runtime. Palette colours are written as aliases here, because these files are compiled.',
  themeName: 'Theme name',
  themeNameHint: 'The folder this theme lives in. Everything below uses it.',
  exportTakeAway: '1. Take the files away',
  exportTakeAwayHint: 'All three files as an archive, to inspect or keep.',
  exportNew: '2. Add it as a new platform theme',
  exportNewHint:
    'Ships in the CSS bundle to every tenant, and every site may then select it.',
  exportUnpack: 'Unpack into the theme library',
  exportRegister: 'Register it',
  exportRegisterBody: ({ folder }) =>
    `Add \`'${folder}'\` to \`SITE_THEMES\` in \`themes.ts\`, and a display name in \`theme-labels.ts\`.`,
  exportRegenerate: 'Regenerate',
  exportRegenerateHint:
    'The stop is needed *here* because registering the theme edits the generator itself, and the daemon caches the compiled copy — skipping it reports everything already up to date.',
  exportReplace: '3. Replace an existing platform theme',
  exportReplaceHint: ({ theme }) =>
    `Overwrites ${theme}’s two token files in place and leaves the rest of its folder alone.`,
  exportReplaceUnknown:
    'Open a platform theme from the theme library to replace one — this studio does not know which theme it would be writing over.',
  exportReplaceAfter:
    'Then `nx sync` to regenerate the stylesheets and check the result against the token contract.',

  viewJson: 'View theme JSON',
  jsonTitle: 'Theme JSON',
  jsonDescription:
    'The recipe and both token maps, exactly as they are stored.',
  copyJson: 'Copy theme JSON',

  contrastBelowAa: ({ count }) => `${count} below WCAG AA`,
  contrastPairsPass: ({ count }) => `${count} pairs pass`,
  contrastNeeds: ({ minimum }) => `needs ${minimum}:1`,
  contrastPair: ({ foreground, background }) =>
    `${foreground} on ${background}`,
  contrastUsage: {
    bodyText: 'Body text',
    mutedText: 'Captions and secondary text',
    textOnMuted: 'Text on muted surfaces',
    cardText: 'Text on cards',
    popoverText: 'Text in popovers and dropdowns',
    primaryButton: 'Primary button label',
    secondaryButton: 'Secondary button label',
    menuItemHover: 'Hovered menu and list items',
    destructiveButton: 'Destructive button label',
    errorOnTint: 'Error text on a tinted surface',
    bodyLink: 'Links in body copy',
    bandTextLight: 'Text on a gradient band, at its light end',
    bandTextDark: 'Text on a gradient band, at its dark end',
    bandMutedLight: 'Secondary text on a gradient band, at its light end',
    bandMutedDark: 'Secondary text on a gradient band, at its dark end',
    primaryOnCard: 'Primary-coloured text on a card',
    headline: 'Page headline',
    navLink: 'Navigation links',
    navLinkFlat: 'Navigation links in a flat header, which has no bar',
    headerControl: 'Header control labels and icons',
    headerControlHover: 'Header control, hovered or selected',
    headerSegment: 'Unselected segment in a flat header control',
    headerSegmentHover: 'Hovered segment in a flat header control',
    menuButtonFlat: 'Menu button in a flat header',
    menuButtonFlatHover: 'Menu button in a flat header, hovered',
    sidebarText: 'Sidebar text',
    focusRing: 'Focus ring'
  },

  issueContrast: ({ usage, ratio, minimum }) =>
    `${usage}: ${ratio}:1, needs ${minimum}:1`,
  issueCycle: ({ reference }) => `${reference} refers back to itself`,
  issueUndefined: ({ reference }) => `${reference} is not defined`,

  restore: 'Restore',
  dismiss: 'Dismiss',
  resetCount: ({ count }) => `Reset ${count}`,
  resetToken: ({ name }) => `Reset ${name}`,
  edited: 'Edited',
  issueBadge: 'Issue',
  showIssues: ({ count }) => `Show ${count} with issues`,
  showingIssues: ({ count }) => `Showing ${count} with issues`,
  noneFlagged: 'Nothing flagged in this scheme.',
  noTokenMatches: ({ filter }) => `No token matches “${filter}”.`,
  droppedAlertOne: ({ cause, names }) =>
    `${cause} dropped 1 fine-tuned token: ${names}.`,
  droppedAlertMany: ({ cause, count, names }) =>
    `${cause} dropped ${count} fine-tuned tokens: ${names}.`,
  droppedMore: ({ names, count }) => `${names} and ${count} more`,

  causeBase: 'Changing the base',
  causeBrand: 'Changing the brand',
  causeSurface: 'Changing the surface',
  causeRecipe: 'Changing the recipe',
  causeChanges: 'Changes to the recipe',
  causeShuffle: 'The shuffle'
};

/**
 * The host's copy over the English defaults.
 *
 * A key the host leaves `undefined` keeps its default, which a plain spread
 * would not: it would overwrite the default with `undefined`.
 */
export const resolveThemeStudioCopy = (
  host?: Partial<ThemeStudioCopy>
): ThemeStudioCopy => ({
  ...defaultThemeStudioCopy,
  ...Object.fromEntries(
    Object.entries(host ?? {}).filter(([, value]) => value !== undefined)
  )
});
