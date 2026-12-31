import { Button } from '@codeware/shared/ui/shadcn/components/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle
} from '@codeware/shared/ui/shadcn/components/drawer';
import {
  SheetContent,
  SheetDescription,
  SheetHeader,
  Sheet as SheetShell,
  SheetTitle
} from '@codeware/shared/ui/shadcn/components/sheet';
import { cn } from '@codeware/shared/util/ui';
import { type ReactNode, useRef, useSyncExternalStore } from 'react';

import { PHONE } from '../device';

export { PHONE };

/** Whether a media query matches, kept current as it changes */
export const useMedia = (query: string): boolean =>
  useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false
  );

type Props = {
  open: boolean;
  title: string;
  sub: string;
  /** Focus the Close button on open; false for a sheet opened by a start hash */
  focus: boolean;
  /** The overlay, Escape, Close, or a drag down on the phone */
  onClose: () => void;
  /** Once closed: puts focus back on what opened the sheet */
  onClosed: () => void;
  children?: ReactNode;
};

/**
 * The frame every sheet opens in: a side sheet from the right, or on the phone a full-screen
 * drawer that drags down to close. The head and body are drawn with utilities here.
 */
export const Sheet = ({
  open,
  title,
  sub,
  focus,
  onClose,
  onClosed,
  children
}: Props) => {
  const phone = useMedia(PHONE);
  const close = useRef<HTMLButtonElement>(null);
  const onOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  const onOpenAutoFocus = (e: Event) => {
    e.preventDefault();
    if (focus) close.current?.focus();
  };
  // The sheets open from the desk's tiles, not from a Radix trigger, so Radix has nothing to
  // return focus to
  const onCloseAutoFocus = (e: Event) => {
    e.preventDefault();
    onClosed();
  };
  const Title = phone ? DrawerTitle : SheetTitle;
  const Sub = phone ? DrawerDescription : SheetDescription;
  const Header = phone ? DrawerHeader : SheetHeader;
  // The header, title and description take their utilities as props, so they are merged over the
  // shadcn ones
  const parts = (
    <>
      <Header
        className={cn(
          'flex-row items-start justify-between gap-3 border-b border-border',
          phone ? 'px-5 pt-2 pb-3.5' : 'px-6 pt-6 pb-4'
        )}
      >
        <div className="text-left">
          <Title asChild>
            <h2>{title}</h2>
          </Title>
          <Sub asChild className="mt-0.5 font-mono">
            <p>{sub}</p>
          </Sub>
        </div>
        <Button
          type="button"
          variant="outline"
          id="sheet-close"
          className="min-h-11 min-w-11 flex-none"
          ref={close}
          onClick={onClose}
        >
          Close
        </Button>
      </Header>
      <div
        className={cn(
          'sheet-body flex min-h-0 flex-1 flex-col overflow-y-auto',
          phone
            ? 'gap-2.5 px-4 pt-3.5 pb-safe-3.5'
            : 'gap-3 px-6 pt-4 pb-safe-4'
        )}
        id="sheet-body"
      >
        {children}
      </div>
    </>
  );

  if (phone)
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className="bg-card pt-safe type-inherit drawer-bottom:mt-0 drawer-bottom:h-dvh drawer-bottom:max-h-none drawer-bottom:rounded-none drawer-bottom:border-0"
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={onCloseAutoFocus}
        >
          {parts}
        </DrawerContent>
      </Drawer>
    );
  return (
    <SheetShell open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        size="lg"
        showCloseButton={false}
        className="gap-0 border-input bg-card pt-safe type-inherit side-right:sm:w-full"
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        {parts}
      </SheetContent>
    </SheetShell>
  );
};
