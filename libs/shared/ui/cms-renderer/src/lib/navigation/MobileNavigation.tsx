'use client';

import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { t } from '@codeware/shared/util/i18n';
import type {
  NavigationChildLink,
  NavigationItem,
  NavigationLink
} from '@codeware/shared/util/payload-api';
import {
  Popover,
  PopoverBackdrop,
  PopoverButton,
  PopoverPanel
} from '@headlessui/react';
import { ChevronDownIcon, XMarkIcon } from '@heroicons/react/24/outline';

import { usePayload } from '../providers/PayloadProvider';
import { mobileNavChrome } from '../theme/chrome';
import { isActivePath } from '../utils/active-path';
import { handleAsRoute } from '../utils/internal-link';

function MobileLink({
  close,
  link
}: {
  close: () => void;
  link: NavigationChildLink & Partial<Pick<NavigationLink, 'appearance'>>;
}) {
  const { getCurrentPath, localizePath, navigate } = usePayload();
  const { appearance, label } = link;
  const url = localizePath(link.url);
  const isActive = isActivePath(getCurrentPath(), link.url);

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // A modified click opens elsewhere, so the menu stays put
    if (!handleAsRoute(e)) return;
    close();
    navigate(url);
  };

  if (appearance === 'button') {
    return (
      <li className="pt-4">
        <Button asChild>
          <a href={url} onClick={handleClick}>
            {label}
          </a>
        </Button>
      </li>
    );
  }

  return (
    <li>
      <a
        href={url}
        onClick={handleClick}
        className={
          isActive
            ? 'block py-2 text-core-nav-link-active hover:text-core-nav-link-hover'
            : 'block py-2 hover:text-core-nav-link-hover'
        }
      >
        {label}
      </a>
    </li>
  );
}

export function MobileNavigation({
  navigationTree,
  ...props
}: React.ComponentPropsWithoutRef<typeof Popover> & {
  navigationTree: NavigationItem[];
}) {
  const { chrome, locale } = usePayload();

  if (navigationTree.length === 0) {
    return null;
  }

  return (
    <Popover {...props}>
      <PopoverButton className={mobileNavChrome({ chrome })}>
        {t(locale, 'navigation.menu')}
        <ChevronDownIcon className="ml-2 size-3 stroke-core-nav-link/80 group-hover:stroke-core-nav-link" />
      </PopoverButton>
      <PopoverBackdrop
        transition
        className="fixed inset-0 z-50 bg-core-background-body/60 backdrop-blur-sm duration-150 data-enter:ease-out data-leave:ease-in data-closed:opacity-0"
      />
      <PopoverPanel
        focus
        transition
        className="fixed inset-x-4 top-8 z-50 origin-top rounded-3xl bg-core-background-content p-8 ring-1 ring-core-action-btn-border-hover duration-150 data-enter:ease-out data-leave:ease-in data-closed:scale-95 data-closed:opacity-0"
      >
        {/* `close` comes from the panel rather than wrapping each link in a
            `PopoverButton`: our handler calls `preventDefault`, which would
            stop Headless UI's own close handler from running */}
        {({ close }) => (
          <>
            <div className="flex flex-row-reverse items-center justify-between">
              <PopoverButton
                aria-label={t(locale, 'navigation.close')}
                className="-m-1 p-1"
              >
                <XMarkIcon className="size-6 hover:cursor-pointer" />
              </PopoverButton>
              <h2 className="text-sm font-medium">
                {t(locale, 'navigation.title')}
              </h2>
            </div>
            <nav aria-label={t(locale, 'navigation.menu')} className="mt-6">
              <ul className="-my-2 text-core-nav-link">
                {navigationTree.map((item) =>
                  item.kind === 'group' ? (
                    <li key={item.key}>
                      <p className="pt-4 pb-1 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
                        {item.label}
                      </p>
                      <ul className="pl-3">
                        {item.children.map((child) => (
                          <MobileLink
                            key={child.key}
                            close={close}
                            link={child}
                          />
                        ))}
                      </ul>
                    </li>
                  ) : (
                    <MobileLink key={item.key} close={close} link={item} />
                  )
                )}
              </ul>
            </nav>
          </>
        )}
      </PopoverPanel>
    </Popover>
  );
}
