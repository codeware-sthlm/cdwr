import { Button } from '@codeware/shared/ui/shadcn/components/button';
import { Input } from '@codeware/shared/ui/shadcn/components/input';
import { Label } from '@codeware/shared/ui/shadcn/components/label';
import { useState } from 'react';

import {
  type CommandArgs,
  CommandError,
  type PlatformCommandKind
} from '../desk/commands';

import type { PlatformApi } from './actions';

// What a platform command asks before it goes: the tenant's slug typed, and the send that follows

/** Sends a command to the platform host, keeping which one is on its way and what failed, by command key */
export const useSend = (api: PlatformApi) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({});
  return {
    busy,
    failed,
    /** Forgets the last failure of a command, as a new ask starts */
    clear: (key: string) => setFailed((all) => ({ ...all, [key]: '' })),
    send: (key: string, kind: PlatformCommandKind, args: CommandArgs) => {
      if (api.host === null) return;
      setBusy(key);
      api
        .send(api.host, kind, args)
        .catch((error: unknown) => {
          setFailed((all) => ({
            ...all,
            [key]:
              error instanceof CommandError
                ? error.message
                : 'The command failed.'
          }));
        })
        .finally(() => setBusy(null));
    }
  };
};

type Props = {
  /** The tenant's slug, which has to be typed */
  slug: string;
  /** What the command does, as the confirm button says it: `Restart cdwr-cms-acme` */
  text: string;
  /** Lines that say what the command does before the slug is asked for */
  explain?: readonly string[];
  danger?: boolean;
  /** The input's id, unique on the page */
  id: string;
  className?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

/** The confirmation: the tenant's slug typed before the command is sent. Mount it per command, so the typing starts empty. */
export const SlugConfirm = ({
  slug,
  text,
  explain,
  danger,
  id,
  className,
  onConfirm,
  onCancel
}: Props) => {
  const [typed, setTyped] = useState('');
  return (
    <form
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        if (typed === slug) onConfirm();
      }}
    >
      {explain?.map((line) => (
        <p key={line} className="text-muted-foreground basis-full text-xs">
          {line}
        </p>
      ))}
      <Label htmlFor={id}>Type {slug} to confirm</Label>
      <Input
        id={id}
        className="w-auto"
        value={typed}
        autoComplete="off"
        onChange={(event) => setTyped(event.target.value)}
      />
      <Button
        type="submit"
        size="sm"
        variant={danger ? 'destructive' : 'default'}
        disabled={typed !== slug}
      >
        {`Confirm: ${text}`}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
};
