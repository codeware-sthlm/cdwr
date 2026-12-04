import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { ButtonGroup } from '@codeware/shared/ui/shadcn/components/button-group';
import {
  CircleCheckIcon,
  type LucideIcon,
  Maximize2Icon,
  Minimize2Icon,
  PackagePlusIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  RefreshCwIcon,
  WandSparklesIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';

import type { StudioCopy } from './copy';
import { type CommandId, type MenuModel, shortcutLabel } from './menu';

type Props = {
  /** The actions, left to right, drawn as one joined row */
  groups: readonly MenuModel[];
  onRun: (id: CommandId) => void;
  /** The side panel's toggle, at the far end; absent without a panel */
  panel: { open: boolean } | null;
  fullscreen: boolean;
  copy: StudioCopy;
};

/** One entry per command; a command without an icon does not compile */
const icons = {
  format: WandSparklesIcon,
  import: PackagePlusIcon,
  check: CircleCheckIcon,
  sync: RefreshCwIcon,
  togglePanel: PanelRightOpenIcon,
  fullscreen: Maximize2Icon
} as const satisfies Record<CommandId, LucideIcon>;

/** What a button does, said in full where its label is short */
const hints = (copy: StudioCopy) =>
  ({
    format: copy.hintFormat,
    import: copy.hintImport,
    check: copy.hintCheck,
    sync: copy.hintSync,
    togglePanel: copy.hintTogglePanel,
    fullscreen: copy.hintFullscreen
  }) as const satisfies Record<CommandId, string>;

/** Whether the keys read as a Mac's; false until mounted, so server and client agree */
const useIsMac = (): boolean => {
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
  }, []);
  return mac;
};

/**
 * The header of the editor: the actions as one row of joined buttons, and
 * the side panel's and full screen's toggles at the far end.
 */
export const StudioToolbar = ({
  groups,
  onRun,
  panel,
  fullscreen,
  copy
}: Props) => {
  const mac = useIsMac();
  const hint = hints(copy);

  return (
    <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-b px-2 py-1.5">
      <ButtonGroup aria-label={copy.toolbarLabel}>
        {groups
          .flatMap(({ entries }) => entries)
          .map((entry) => {
            const Icon = icons[entry.id];
            return (
              <Button
                key={entry.id}
                type="button"
                variant="outline"
                size="sm"
                disabled={entry.disabled}
                title={[
                  hint[entry.id],
                  entry.shortcut && `(${shortcutLabel(entry.shortcut, mac)})`
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => onRun(entry.id)}
              >
                <Icon />
                {entry.label}
              </Button>
            );
          })}
      </ButtonGroup>
      <div className="flex items-center gap-1">
        {panel && (
          <Button
            type="button"
            variant={panel.open ? 'secondary' : 'ghost'}
            size="icon-sm"
            aria-pressed={panel.open}
            aria-label={panel.open ? copy.hidePanel : copy.showPanel}
            title={panel.open ? copy.hidePanelHint : copy.showPanelHint}
            onClick={() => onRun('togglePanel')}
          >
            {panel.open ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
          </Button>
        )}
        <Button
          type="button"
          variant={fullscreen ? 'secondary' : 'ghost'}
          size="icon-sm"
          aria-pressed={fullscreen}
          aria-label={fullscreen ? copy.exitFullscreen : copy.fullscreen}
          title={fullscreen ? copy.hintExitFullscreen : hint.fullscreen}
          onClick={() => onRun('fullscreen')}
        >
          {fullscreen ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      </div>
    </div>
  );
};
