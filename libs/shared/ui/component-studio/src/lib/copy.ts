/**
 * Every word the studio shows. A text with values in it is a function of one
 * named-parameter object; a plural is two keys the studio picks between by
 * count. The host may pass its own copy, e.g. a translation.
 */
export type StudioCopy = {
  /** BCP 47 tag the dates and the relative times are written in */
  locale: string;
  justNow: string;
  unexpectedError: string;
  syntaxError: string;

  // Menus and commands
  menuInsert: string;
  menuEdit: string;
  menuBuild: string;
  menuView: string;
  commandFormat: string;
  commandImport: string;
  commandCheck: string;
  commandChecking: string;
  commandSync: string;
  commandSyncing: string;
  fullscreen: string;
  exitFullscreen: string;
  showPanel: string;
  hidePanel: string;

  // Toolbar
  toolbarLabel: string;
  hintFormat: string;
  hintImport: string;
  hintCheck: string;
  hintSync: string;
  hintTogglePanel: string;
  hintFullscreen: string;
  hintExitFullscreen: string;
  showPanelHint: string;
  hidePanelHint: string;

  // Side panel
  panelTitle: string;

  // Last action
  busyFormat: string;
  busyCheck: string;
  busySync: string;
  busyRebuild: string;
  formatChanged: string;
  formatUnchanged: string;
  formatFailed: (values: { message: string }) => string;
  formatFailedDetail: string;
  checkNoProblems: string;
  checkProblemsOne: string;
  checkProblemsMany: (values: { count: number }) => string;
  errorsOne: string;
  errorsMany: (values: { count: number }) => string;
  warningsOne: string;
  warningsMany: (values: { count: number }) => string;
  /** The errors and warnings as the counts above wrote them */
  checkCounts: (values: { errors: string; warnings: string }) => string;
  /** A duration as its number of seconds, already formatted */
  duration: (values: { seconds: string }) => string;
  checkDuration: (values: { duration: string }) => string;
  checkForbidden: string;
  syncForbidden: string;
  checkForbiddenDetail: string;
  checkUnreachable: string;
  syncUnreachable: string;
  rebuildQueued: string;
  rebuildForbidden: string;
  rebuildFailed: string;
  syncUnchanged: string;
  syncDone: string;
  /** Parts are the counts of what was added, removed and updated, joined */
  syncDoneWith: (values: { parts: string }) => string;
  syncAddedCount: (values: { count: number }) => string;
  syncRemovedCount: (values: { count: number }) => string;
  syncUpdatedCount: (values: { count: number }) => string;
  syncAdded: (values: { names: string }) => string;
  syncRemoved: (values: { names: string }) => string;
  syncUpdated: (values: { names: string }) => string;
  syncSkipped: (values: { names: string }) => string;
  syncUnresolved: string;
  syncUnresolvedDetail: string;
  syncFailed: (values: { message: string }) => string;
  importAdded: (values: { label: string }) => string;
  importAlready: (values: { label: string }) => string;
  /** The first names of a longer list, joined, and how many are left out */
  nameListMore: (values: { names: string; count: number }) => string;

  // Build strip
  badgePending: string;
  badgeBuilding: string;
  badgeReady: string;
  badgeFailed: string;
  badgeReadyWithWarnings: string;
  badgeNotBuilt: string;
  summaryNotBuilt: string;
  summaryPendingStale: string;
  summaryPending: string;
  summaryBuildingStale: string;
  summaryBuilding: string;
  summaryReadyWithWarnings: string;
  summaryReady: string;
  summaryFailedServingPrevious: string;
  summaryFailedNoPrevious: string;
  summaryFailedTransient: string;
  summaryFailedNeedsFix: string;
  findingsFromCheck: string;
  findingsFromBuild: string;
  noProblems: string;
  notChecked: string;
  rebuild: string;
  hideDetails: string;
  showDetails: string;

  // Import picker
  importTitle: string;
  importDescription: string;
  importSearch: string;
  importNothing: (values: { query: string }) => string;
  groupPackages: string;
  kitFailed: string;
  kitRetry: string;
  kitLoading: string;
};

/** Seconds with one decimal, in the copy's locale */
export const formatSeconds = (ms: number, locale: string): string =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: false
  }).format(ms / 1000);

export const defaultStudioCopy = {
  locale: 'en-GB',
  justNow: 'just now',
  unexpectedError: 'unexpected error',
  syntaxError: 'Syntax error',

  menuInsert: 'Insert',
  menuEdit: 'Edit',
  menuBuild: 'Build',
  menuView: 'View',
  commandFormat: 'Format',
  commandImport: 'Import',
  commandCheck: 'Check',
  commandChecking: 'Checking…',
  commandSync: 'Sync inputs',
  commandSyncing: 'Syncing inputs…',
  fullscreen: 'Full screen',
  exitFullscreen: 'Exit full screen',
  showPanel: 'Show inputs panel',
  hidePanel: 'Hide inputs panel',

  toolbarLabel: 'Actions',
  hintFormat: 'Format the source with Prettier',
  hintImport: 'Add an import from React, the site kit or a bundled package',
  hintCheck: 'Build the unsaved source and show what is wrong, without saving',
  hintSync: 'Fill the Inputs list from the props the code takes',
  hintTogglePanel: 'Show or hide the inputs panel',
  hintFullscreen: 'Fill the window with the editor',
  hintExitFullscreen: 'Exit full screen (Esc)',
  showPanelHint: 'Show inputs',
  hidePanelHint: 'Hide inputs',

  panelTitle: 'Inputs',

  busyFormat: 'Formatting…',
  busyCheck: 'Checking…',
  busySync: 'Syncing inputs…',
  busyRebuild: 'Queueing a rebuild…',
  formatChanged: 'Formatted',
  formatUnchanged: 'Already formatted',
  formatFailed: ({ message }) => `Format failed: ${message}`,
  formatFailedDetail:
    'Prettier could not parse the source, so nothing was changed.',
  checkNoProblems: 'Check: no problems',
  checkProblemsOne: 'Check: 1 problem',
  checkProblemsMany: ({ count }) => `Check: ${count} problems`,
  errorsOne: '1 error',
  errorsMany: ({ count }) => `${count} errors`,
  warningsOne: '1 warning',
  warningsMany: ({ count }) => `${count} warnings`,
  checkCounts: ({ errors, warnings }) => `${errors}, ${warnings}`,
  duration: ({ seconds }) => `${seconds} s`,
  checkDuration: ({ duration }) => `Checked in ${duration}`,
  checkForbidden: 'Check: this account may not check components',
  syncForbidden: 'Sync inputs: this account may not check components',
  checkForbiddenDetail:
    'Checking runs the code through the build, which only a component developer may do. A platform administrator grants that on the account, per workspace.',
  checkUnreachable: 'Check: the build service could not be reached',
  syncUnreachable: 'Sync inputs: the build service could not be reached',
  rebuildQueued: 'Rebuild queued',
  rebuildForbidden: 'Rebuild: this account may not rebuild components',
  rebuildFailed: 'Rebuild: the request failed',
  syncUnchanged: 'Inputs already in sync',
  syncDone: 'Inputs synced',
  syncDoneWith: ({ parts }) => `Inputs synced: ${parts}`,
  syncAddedCount: ({ count }) => `${count} added`,
  syncRemovedCount: ({ count }) => `${count} removed`,
  syncUpdatedCount: ({ count }) => `${count} updated`,
  syncAdded: ({ names }) => `Added: ${names}`,
  syncRemoved: ({ names }) => `Removed: ${names}`,
  syncUpdated: ({ names }) => `Updated: ${names}`,
  syncSkipped: ({ names }) =>
    `Left as they are, no input can supply their type: ${names}`,
  syncUnresolved:
    'Inputs not synced: the props could not be read from the code',
  syncUnresolvedDetail: 'Fix the errors the check reports, then sync again.',
  syncFailed: ({ message }) => `Inputs not synced: ${message}`,
  importAdded: ({ label }) => `Import added: ${label}`,
  importAlready: ({ label }) => `Already imported: ${label}`,
  nameListMore: ({ names, count }) => `${names} and ${count} more`,

  badgePending: 'Pending',
  badgeBuilding: 'Building',
  badgeReady: 'Ready',
  badgeFailed: 'Failed',
  badgeReadyWithWarnings: 'Ready with warnings',
  badgeNotBuilt: 'Not built',
  summaryNotBuilt: 'Not built yet. Saving starts a build.',
  summaryPendingStale: 'Still queued; the build may have stalled.',
  summaryPending: 'Queued, waiting for the build to start.',
  summaryBuildingStale: 'Still building; the build may have stalled.',
  summaryBuilding: 'Building…',
  summaryReadyWithWarnings: 'The site serves this build, which has warnings.',
  summaryReady: 'The site serves this build.',
  summaryFailedServingPrevious: 'The previous bundle is still served.',
  summaryFailedNoPrevious: 'There is no earlier bundle to serve.',
  summaryFailedTransient:
    'The build could not run; it is tried again every ten minutes.',
  summaryFailedNeedsFix: 'The source needs a fix before it builds.',
  findingsFromCheck: 'From the last check',
  findingsFromBuild: 'From the stored build',
  noProblems: 'The last check found no problems.',
  notChecked: 'Nothing checked in this session yet.',
  rebuild: 'Rebuild',
  hideDetails: 'Hide details',
  showDetails: 'Show details',

  importTitle: 'Insert import',
  importDescription:
    'Search for a hook, a kit component or a package to import.',
  importSearch: 'Search imports',
  importNothing: ({ query }) => `Nothing matches “${query}”.`,
  groupPackages: 'Packages',
  kitFailed: 'The site kit could not be loaded.',
  kitRetry: 'Retry',
  kitLoading: 'Loading the site kit…'
} as const satisfies StudioCopy;
