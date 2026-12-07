import type {
  TranslationsKeys,
  TranslationsObject
} from '@codeware/app-cms/util/i18n';
import {
  type ThemeStudioCopy,
  defaultThemeStudioCopy
} from '@codeware/shared/ui/theme-studio';
import { useTranslation } from '@payloadcms/ui';
import { useMemo } from 'react';

/** The copy keys that are translation keys of their own; the labels are not */
type FlatKey = Exclude<keyof ThemeStudioCopy, 'contrastUsage'>;

const isFlat = (key: string): key is FlatKey => key !== 'contrastUsage';

/** The studio's copy in the admin's language */
export const useThemeStudioCopy = (): ThemeStudioCopy => {
  const { t } = useTranslation<TranslationsObject, TranslationsKeys>();

  return useMemo(() => {
    // A text with values in it is a function of them in the copy, and a
    // translation with placeholders to fill in here
    const flat: Record<string, unknown> = Object.fromEntries(
      Object.keys(defaultThemeStudioCopy)
        .filter(isFlat)
        .map((key) => [
          key,
          typeof defaultThemeStudioCopy[key] === 'function'
            ? (values: Record<string, unknown>) =>
                t(`themeStudio:${key}`, values)
            : t(`themeStudio:${key}`)
        ])
    );

    return {
      // The one cast: `fromEntries` cannot say which key holds which shape, and
      // `t` only takes keys that exist, so a copy key without a translation fails
      // to compile above
      ...(flat as Omit<ThemeStudioCopy, 'contrastUsage'>),
      contrastUsage: {
        bodyText: t('themeStudio:usageBodyText'),
        mutedText: t('themeStudio:usageMutedText'),
        textOnMuted: t('themeStudio:usageTextOnMuted'),
        cardText: t('themeStudio:usageCardText'),
        popoverText: t('themeStudio:usagePopoverText'),
        primaryButton: t('themeStudio:usagePrimaryButton'),
        secondaryButton: t('themeStudio:usageSecondaryButton'),
        menuItemHover: t('themeStudio:usageMenuItemHover'),
        destructiveButton: t('themeStudio:usageDestructiveButton'),
        errorOnTint: t('themeStudio:usageErrorOnTint'),
        bodyLink: t('themeStudio:usageBodyLink'),
        bandTextLight: t('themeStudio:usageBandTextLight'),
        bandTextDark: t('themeStudio:usageBandTextDark'),
        bandMutedLight: t('themeStudio:usageBandMutedLight'),
        bandMutedDark: t('themeStudio:usageBandMutedDark'),
        primaryOnCard: t('themeStudio:usagePrimaryOnCard'),
        headline: t('themeStudio:usageHeadline'),
        navLink: t('themeStudio:usageNavLink'),
        navLinkFlat: t('themeStudio:usageNavLinkFlat'),
        headerControl: t('themeStudio:usageHeaderControl'),
        headerControlHover: t('themeStudio:usageHeaderControlHover'),
        headerSegment: t('themeStudio:usageHeaderSegment'),
        headerSegmentHover: t('themeStudio:usageHeaderSegmentHover'),
        menuButtonFlat: t('themeStudio:usageMenuButtonFlat'),
        menuButtonFlatHover: t('themeStudio:usageMenuButtonFlatHover'),
        sidebarText: t('themeStudio:usageSidebarText'),
        focusRing: t('themeStudio:usageFocusRing')
      }
    };
  }, [t]);
};
