import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import type { StudioCopy } from '@codeware/shared/ui/component-studio';
import { useTranslation } from '@payloadcms/ui';
import { useMemo } from 'react';

/** The studio's copy in the admin's language */
export const useStudioCopy = (): StudioCopy => {
  const { i18n, t } = useTranslation<TranslationsObject, TranslationsKeys>();
  const language = i18n.language;

  return useMemo(
    () => ({
      locale: language === 'sv' ? 'sv-SE' : 'en-GB',
      badgeBuilding: t('componentStudio:badgeBuilding'),
      badgeFailed: t('componentStudio:badgeFailed'),
      badgeNotBuilt: t('componentStudio:badgeNotBuilt'),
      badgePending: t('componentStudio:badgePending'),
      badgeReady: t('componentStudio:badgeReady'),
      badgeReadyWithWarnings: t('componentStudio:badgeReadyWithWarnings'),
      busyCheck: t('componentStudio:busyCheck'),
      busyFormat: t('componentStudio:busyFormat'),
      busyRebuild: t('componentStudio:busyRebuild'),
      busySync: t('componentStudio:busySync'),
      checkCounts: ({ errors, warnings }) =>
        t('componentStudio:checkCounts', { errors, warnings }),
      checkDuration: ({ duration }) =>
        t('componentStudio:checkDuration', { duration }),
      checkForbidden: t('componentStudio:checkForbidden'),
      checkForbiddenDetail: t('componentStudio:checkForbiddenDetail'),
      checkNoProblems: t('componentStudio:checkNoProblems'),
      checkProblemsMany: ({ count }) =>
        t('componentStudio:checkProblemsMany', { count }),
      checkProblemsOne: t('componentStudio:checkProblemsOne'),
      checkUnreachable: t('componentStudio:checkUnreachable'),
      commandCheck: t('componentStudio:commandCheck'),
      commandChecking: t('componentStudio:commandChecking'),
      commandFormat: t('componentStudio:commandFormat'),
      commandImport: t('componentStudio:commandImport'),
      commandSync: t('componentStudio:commandSync'),
      commandSyncing: t('componentStudio:commandSyncing'),
      duration: ({ seconds }) => t('componentStudio:duration', { seconds }),
      errorsMany: ({ count }) => t('componentStudio:errorsMany', { count }),
      errorsOne: t('componentStudio:errorsOne'),
      exitFullscreen: t('componentStudio:exitFullscreen'),
      findingsFromBuild: t('componentStudio:findingsFromBuild'),
      findingsFromCheck: t('componentStudio:findingsFromCheck'),
      formatChanged: t('componentStudio:formatChanged'),
      formatFailed: ({ message }) =>
        t('componentStudio:formatFailed', { message }),
      formatFailedDetail: t('componentStudio:formatFailedDetail'),
      formatUnchanged: t('componentStudio:formatUnchanged'),
      fullscreen: t('componentStudio:fullscreen'),
      groupPackages: t('componentStudio:groupPackages'),
      hideDetails: t('componentStudio:hideDetails'),
      hidePanel: t('componentStudio:hidePanel'),
      hidePanelHint: t('componentStudio:hidePanelHint'),
      hintCheck: t('componentStudio:hintCheck'),
      hintExitFullscreen: t('componentStudio:hintExitFullscreen'),
      hintFormat: t('componentStudio:hintFormat'),
      hintFullscreen: t('componentStudio:hintFullscreen'),
      hintImport: t('componentStudio:hintImport'),
      hintSync: t('componentStudio:hintSync'),
      hintTogglePanel: t('componentStudio:hintTogglePanel'),
      importAdded: ({ label }) => t('componentStudio:importAdded', { label }),
      importAlready: ({ label }) =>
        t('componentStudio:importAlready', { label }),
      importDescription: t('componentStudio:importDescription'),
      importNothing: ({ query }) =>
        t('componentStudio:importNothing', { query }),
      importSearch: t('componentStudio:importSearch'),
      importTitle: t('componentStudio:importTitle'),
      justNow: t('componentStudio:justNow'),
      kitFailed: t('componentStudio:kitFailed'),
      kitLoading: t('componentStudio:kitLoading'),
      kitRetry: t('componentStudio:kitRetry'),
      menuBuild: t('componentStudio:menuBuild'),
      menuEdit: t('componentStudio:menuEdit'),
      menuInsert: t('componentStudio:menuInsert'),
      menuView: t('componentStudio:menuView'),
      nameListMore: ({ names, count }) =>
        t('componentStudio:nameListMore', { names, count }),
      noProblems: t('componentStudio:noProblems'),
      notChecked: t('componentStudio:notChecked'),
      panelTitle: t('componentStudio:panelTitle'),
      rebuild: t('componentStudio:rebuild'),
      rebuildFailed: t('componentStudio:rebuildFailed'),
      rebuildForbidden: t('componentStudio:rebuildForbidden'),
      rebuildQueued: t('componentStudio:rebuildQueued'),
      showDetails: t('componentStudio:showDetails'),
      showPanel: t('componentStudio:showPanel'),
      showPanelHint: t('componentStudio:showPanelHint'),
      summaryBuilding: t('componentStudio:summaryBuilding'),
      summaryBuildingStale: t('componentStudio:summaryBuildingStale'),
      summaryFailedNeedsFix: t('componentStudio:summaryFailedNeedsFix'),
      summaryFailedNoPrevious: t('componentStudio:summaryFailedNoPrevious'),
      summaryFailedServingPrevious: t(
        'componentStudio:summaryFailedServingPrevious'
      ),
      summaryFailedTransient: t('componentStudio:summaryFailedTransient'),
      summaryNotBuilt: t('componentStudio:summaryNotBuilt'),
      summaryPending: t('componentStudio:summaryPending'),
      summaryPendingStale: t('componentStudio:summaryPendingStale'),
      summaryReady: t('componentStudio:summaryReady'),
      summaryReadyWithWarnings: t('componentStudio:summaryReadyWithWarnings'),
      syncAdded: ({ names }) => t('componentStudio:syncAdded', { names }),
      syncAddedCount: ({ count }) =>
        t('componentStudio:syncAddedCount', { count }),
      syncDone: t('componentStudio:syncDone'),
      syncDoneWith: ({ parts }) => t('componentStudio:syncDoneWith', { parts }),
      syncFailed: ({ message }) => t('componentStudio:syncFailed', { message }),
      syncForbidden: t('componentStudio:syncForbidden'),
      syncRemoved: ({ names }) => t('componentStudio:syncRemoved', { names }),
      syncRemovedCount: ({ count }) =>
        t('componentStudio:syncRemovedCount', { count }),
      syncSkipped: ({ names }) => t('componentStudio:syncSkipped', { names }),
      syncUnchanged: t('componentStudio:syncUnchanged'),
      syncUnreachable: t('componentStudio:syncUnreachable'),
      syncUnresolved: t('componentStudio:syncUnresolved'),
      syncUnresolvedDetail: t('componentStudio:syncUnresolvedDetail'),
      syncUpdated: ({ names }) => t('componentStudio:syncUpdated', { names }),
      syncUpdatedCount: ({ count }) =>
        t('componentStudio:syncUpdatedCount', { count }),
      syntaxError: t('componentStudio:syntaxError'),
      toolbarLabel: t('componentStudio:toolbarLabel'),
      unexpectedError: t('componentStudio:unexpectedError'),
      warningsMany: ({ count }) => t('componentStudio:warningsMany', { count }),
      warningsOne: t('componentStudio:warningsOne')
    }),
    [language, t]
  );
};
