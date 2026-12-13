'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@codeware/shared/ui/shadcn/components/dropdown-menu';
import { t } from '@codeware/shared/util/i18n';
import { CheckIcon, LanguagesIcon } from 'lucide-react';

import { usePayload } from '../providers/PayloadProvider';

import { controlChrome, controlIcon } from './chrome';

/**
 * Language switcher for sites offered in more than one language.
 *
 * Each entry is a plain link and is never routed client-side: the header and
 * footer are shared between `/x` and `/sv/x`, so only a full page load puts
 * them in the new language too.
 */
export function LocaleSelect() {
  const { chrome, languages, locale } = usePayload();

  if (languages.length < 2) {
    return null;
  }

  const label = t(locale, 'locale.select');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        className={controlChrome({ chrome })}
      >
        <LanguagesIcon className={controlIcon({ chrome })} />
        <span className="sr-only">{label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto max-w-64">
        {languages.map(({ code, current, href, label }) => (
          <DropdownMenuItem key={code} asChild>
            <a
              href={href}
              hrefLang={code}
              lang={code}
              aria-current={current ? 'true' : undefined}
              className="justify-between gap-4"
            >
              {label}
              {current && <CheckIcon aria-hidden="true" />}
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
