import { Card } from '@codeware/shared/ui/shadcn/components/card';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@codeware/shared/ui/shadcn/components/empty';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@codeware/shared/ui/shadcn/components/table';
import { cva } from 'class-variance-authority';
import { Database } from 'lucide-react';

import { TENANTS_STALE_MIN, type TenantsView } from '../../tenants/status';
import { ageText } from '../format';
import { type DatabaseRow, databaseRows } from '../view/database';

type Props = {
  tenants: TenantsView;
  now: Date;
};

const connectionsTone = cva('font-mono text-xs', {
  variants: {
    tone: {
      ok: '',
      wait: 'text-warn-text',
      bad: 'text-bad-text',
      muted: 'text-muted-foreground'
    }
  }
});

const Freshness = ({ tenants }: { tenants: TenantsView }) => {
  const stale = tenants.kind === 'ready' && tenants.stale;
  return stale ? (
    <span className="text-warn-text text-xs" role="status">
      {tenants.ageMin === null
        ? 'The platform data carries no readable time, so it may be stale'
        : `Last written ${ageText(tenants.ageMin)}, more than ${TENANTS_STALE_MIN} min ago: the NUC may be down`}
    </span>
  ) : (
    <span className="text-muted-foreground text-xs">
      {tenants.kind !== 'ready'
        ? 'Facts from the NUC every 10 min'
        : `Facts from the NUC every 10 min · last written ${ageText(tenants.ageMin ?? 0)}`}
    </span>
  );
};

const Nothing = ({ title, children }: { title: string; children?: string }) => (
  <Empty className="py-10">
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <Database />
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {children ? <EmptyDescription>{children}</EmptyDescription> : null}
    </EmptyHeader>
  </Empty>
);

const mono = 'text-muted-foreground font-mono text-xs';

const DatabaseLine = ({ r }: { r: DatabaseRow }) => (
  <TableRow data-database={r.key}>
    <TableCell>
      <div className="font-semibold">{r.name}</div>
      {r.shared ? null : (
        <div className="text-muted-foreground truncate font-mono text-xs">
          {r.key}
        </div>
      )}
    </TableCell>
    <TableCell className={connectionsTone({ tone: r.connections.tone })}>
      {r.connections.text}
    </TableCell>
    <TableCell className={`${mono} max-lg:hidden`}>{r.peak}</TableCell>
    <TableCell className={mono}>{r.sessions}</TableCell>
    <TableCell className={mono}>{r.size}</TableCell>
    <TableCell className={`${mono} max-lg:hidden`}>{r.pooler}</TableCell>
    <TableCell className={`${mono} max-lg:hidden`}>{r.backup.newest}</TableCell>
    <TableCell
      className={`${r.backup.failed ? 'text-bad-text font-mono text-xs' : mono} max-lg:hidden`}
    >
      {r.backup.lastRun}
    </TableCell>
    <TableCell className={`${mono} max-lg:hidden`}>{r.backup.count}</TableCell>
    <TableCell className={`${mono} max-lg:hidden`}>{r.backup.size}</TableCell>
  </TableRow>
);

const DatabaseTable = ({ rows }: { rows: readonly DatabaseRow[] }) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Server</TableHead>
        <TableHead>Connections</TableHead>
        <TableHead className="max-lg:hidden">Peak today</TableHead>
        <TableHead>Sessions</TableHead>
        <TableHead>Size</TableHead>
        <TableHead className="max-lg:hidden">Pooler</TableHead>
        <TableHead className="max-lg:hidden">Newest backup</TableHead>
        <TableHead className="max-lg:hidden">Last run</TableHead>
        <TableHead className="max-lg:hidden">Kept</TableHead>
        <TableHead className="max-lg:hidden">Backup size</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map((r) => (
        <DatabaseLine key={r.key} r={r} />
      ))}
    </TableBody>
  </Table>
);

/** The Database page: the shared Postgres and each tenant's share of it, with the shared database's backups */
export const DatabasePage = ({ tenants, now }: Props) => {
  const rows = databaseRows(tenants, now);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Freshness tenants={tenants} />
      <Card className="ring-border gap-0 py-0">
        {tenants.kind === 'loading' ? (
          <p className="text-muted-foreground px-4 py-6 text-sm">Loading…</p>
        ) : tenants.kind === 'empty' ? (
          <Nothing title="No platform data yet">
            The NUC writes it every 10 minutes.
          </Nothing>
        ) : rows.length ? (
          <DatabaseTable rows={rows} />
        ) : (
          <Nothing title="No database is recorded yet" />
        )}
      </Card>
      <p className="text-muted-foreground text-xs" data-preview-volume>
        The preview volume has no data yet: the NUC's platform step does not
        read the preview database or its volume.
      </p>
    </div>
  );
};
