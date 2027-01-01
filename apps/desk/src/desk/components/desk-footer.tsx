import { cn } from '@codeware/shared/util/ui';

import { deskSha } from '../../build-info';
import { AGENT_AVATAR, GH_COMMIT } from '../constants';
import type { Model } from '../model';
import type { Connection } from '../state';

import { ConnectionLine } from './status';

type Props = {
  m: Model;
  connection: Connection;
  /** What is said under the connection line: Updated 14:02 while not live; empty when there is nothing to add */
  fresh: string;
  /** The ids the page and its checks look up; off where a second footer is in the DOM at once */
  ids?: boolean;
  className?: string;
};

/** The connection line, what the desk was built from, and the GitHub App link */
export const DeskFooter = ({
  m,
  connection,
  fresh,
  ids = true,
  className
}: Props) => {
  const desk = deskSha();
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <div
        id={ids ? 'status' : undefined}
        className="flex min-w-0 flex-wrap items-center gap-x-2"
        aria-live="polite"
      >
        <ConnectionLine m={m} connection={connection} />
      </div>
      {fresh ? (
        <span
          id={ids ? 'fresh' : undefined}
          className="truncate text-xs text-muted-foreground"
        >
          {fresh}
        </span>
      ) : null}
      <div
        id={ids ? 'version' : undefined}
        className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground"
      >
        {desk ? (
          <a
            className="font-mono underline-offset-2 hover:text-foreground hover:underline"
            href={GH_COMMIT + desk}
            target="_blank"
            rel="noopener noreferrer"
          >
            desk {desk.slice(0, 7)}
          </a>
        ) : (
          <span>local build</span>
        )}
        {m.deskBehind ? (
          <span
            className="inline-flex items-center gap-1.5"
            title={`main has ${m.deskBehind.main}`}
          >
            <i
              className="size-2 flex-none rounded-full bg-warn"
              aria-hidden="true"
            ></i>
            <span className="text-warn-text">update available</span>
          </span>
        ) : null}
      </div>
      <a
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        href="https://github.com/apps/codeware-agent"
        target="_blank"
        rel="noreferrer"
        title="Commits, pull requests and review replies are made as this GitHub App"
      >
        <img
          className="size-4 flex-none rounded-full"
          src={AGENT_AVATAR}
          alt=""
        />
        <span className="truncate">on GitHub as codeware-agent[bot]</span>
      </a>
    </div>
  );
};
