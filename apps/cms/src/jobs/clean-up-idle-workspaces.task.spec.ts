import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  renderIdleWorkspaceSummaryMail,
  renderIdleWorkspaceWarningMail,
  sendPlatformMail
} from '@codeware/app-cms/util/email';
import {
  commitTransaction,
  createLocalReq,
  initTransaction,
  killTransaction
} from 'payload';
import type { BasePayload } from 'payload';

import { hasProvisioningTraces } from '../provisioning/provisioning-traces';
import { workspaceHasPages } from '../security/first-site-tenant';

import {
  cleanUpIdleWorkspacesTask,
  sweepIdleWorkspaces
} from './clean-up-idle-workspaces.task';

jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn(() => ({ APP_MODE: { type: 'host' } }))
}));

jest.mock('@codeware/app-cms/util/email', () => ({
  platformEmailBrand: jest.fn((name?: string) => (name ? { name } : {})),
  renderIdleWorkspaceSummaryMail: jest.fn(() => ({ subject: 'summary' })),
  renderIdleWorkspaceWarningMail: jest.fn(() => ({ subject: 'warning' })),
  sendPlatformMail: jest.fn()
}));

jest.mock('payload', () => ({
  commitTransaction: jest.fn(),
  createLocalReq: jest.fn(async () => ({ transactionID: 'tx' })),
  initTransaction: jest.fn(),
  killTransaction: jest.fn()
}));

jest.mock('../provisioning/provisioning-traces', () => ({
  ...jest.requireActual('../provisioning/provisioning-traces'),
  hasProvisioningTraces: jest.fn()
}));

jest.mock('../security/first-site-tenant', () => ({
  workspaceHasPages: jest.fn()
}));

const NOW = new Date('2026-09-15T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) =>
  new Date(NOW.getTime() - days * DAY).toISOString();

const noDetails = {
  warned: [],
  deleted: [],
  reported: [],
  unwarned: [],
  failures: []
};

const hasPages = jest.mocked(workspaceHasPages);
const traces = jest.mocked(hasProvisioningTraces);
const send = jest.mocked(sendPlatformMail);
const renderSummary = jest.mocked(renderIdleWorkspaceSummaryMail);
const renderWarning = jest.mocked(renderIdleWorkspaceWarningMail);

const find = jest.fn();
const findByID = jest.fn();
const update = jest.fn();
const remove = jest.fn();
const create = jest.fn();
const logger = { error: jest.fn(), warn: jest.fn(), info: jest.fn() };
const payload = {
  find,
  findByID,
  update,
  delete: remove,
  create,
  logger,
  config: { serverURL: 'https://cms.example.com', routes: { admin: '/admin' } }
} as unknown as BasePayload;

let settings: Record<string, unknown>;
let tenants: Array<Record<string, unknown>>;
let users: Array<Record<string, unknown>>;

const tenant = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: `Workspace ${id}`,
  status: 'pending',
  supportedLocales: ['sv'],
  createdAt: ago(60),
  ...over
});

const admin = (
  id: number,
  tenantIds: Array<number>,
  over: Record<string, unknown> = {}
) => ({
  id,
  email: `user${id}@example.com`,
  role: 'user',
  _verified: true,
  tenants: tenantIds.map((t) => ({ tenant: t, role: 'admin' })),
  ...over
});

describe('sweepIdleWorkspaces', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    settings = {
      idleWorkspaceDays: 30,
      signupNotifyEmail: 'owner@example.com',
      emailName: 'Acme Platform'
    };
    tenants = [];
    users = [];
    hasPages.mockResolvedValue(false);
    traces.mockResolvedValue(false);
    findByID.mockImplementation(async ({ id }) =>
      tenants.find((t) => t.id === id)
    );
    send.mockResolvedValue(true);
    find.mockImplementation(async ({ collection }) => ({
      docs:
        collection === 'platform-settings'
          ? [settings]
          : collection === 'tenants'
            ? tenants
            : users
    }));
  });

  it('does nothing when no idle period is set', async () => {
    settings = { idleWorkspaceDays: null };

    expect(await sweepIdleWorkspaces(payload, NOW)).toEqual({ skipped: 'off' });
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('warns the verified admins and starts the clock', async () => {
    tenants = [tenant(1)];
    users = [admin(10, [1]), admin(11, [1], { _verified: false })];

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 1,
      deleted: 0,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        warned: [{ name: 'Workspace 1' }]
      }
    });
    expect(send).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ to: 'user10@example.com' })
    );
    expect(send).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ to: 'owner@example.com' })
    );
    expect(send).toHaveBeenCalledTimes(2);
    // Both mails are signed with the name in the platform settings
    expect(renderWarning).toHaveBeenCalledWith(
      expect.objectContaining({ brand: { name: 'Acme Platform' } })
    );
    expect(renderSummary).toHaveBeenCalledWith(
      expect.objectContaining({ brand: { name: 'Acme Platform' } })
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'tenants',
        id: 1,
        data: { idleWarnedAt: NOW.toISOString() },
        context: { idleCleanup: true }
      })
    );
  });

  it('returns the names behind the counts', async () => {
    tenants = [
      tenant(1),
      tenant(2, { createdAt: ago(40), idleWarnedAt: ago(10) }),
      tenant(3, { statsTeamId: 'team' }),
      tenant(4, { createdAt: ago(40), idleWarnedAt: ago(10) })
    ];
    users = [admin(10, [1, 2, 3, 4])];
    traces.mockImplementation(async (t) => Boolean(t.statsTeamId));
    remove.mockImplementation(async ({ collection, id }) => {
      if (collection === 'tenants' && id === 4) {
        throw new Error('boom');
      }
      return {};
    });

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({
      warned: 1,
      deleted: 1,
      reported: 1,
      failed: 1
    });
    expect(result).toHaveProperty('details');
    expect('details' in result && result.details).toEqual({
      ...noDetails,
      warned: [{ name: 'Workspace 1' }],
      deleted: [{ name: 'Workspace 2' }],
      reported: [{ name: 'Workspace 3' }],
      failures: [{ name: 'Workspace 4', error: 'boom' }]
    });
  });

  it('deletes an idle pending signup whose only admin never verified', async () => {
    tenants = [tenant(1, { deployment: 'acme' })];
    users = [admin(10, [1], { _verified: false })];

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 1,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        deleted: [{ name: 'Workspace 1' }]
      }
    });
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'tenants', id: 1 })
    );
    expect(update).not.toHaveBeenCalled();
    // Only the summary goes out, nothing to the unverified admin
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ to: 'owner@example.com' })
    );
    expect(renderSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        deleted: [{ name: 'Workspace 1', usersDeleted: 1 }]
      })
    );
  });

  it('skips the delete when the admin verifies before it, leaving the warning to the next run', async () => {
    tenants = [tenant(1)];
    users = [admin(10, [1], { _verified: false })];
    // The sweep sees no verified admin; the delete's own read sees one
    find.mockImplementation(async ({ collection, req }) => ({
      docs:
        collection === 'platform-settings'
          ? [settings]
          : collection === 'tenants'
            ? tenants
            : req
              ? [admin(10, [1])]
              : users
    }));

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 0 });
    expect(remove).not.toHaveBeenCalled();
    expect(commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('deletes a warned, idle pending signup with a deployment name', async () => {
    tenants = [
      tenant(1, {
        createdAt: ago(40),
        idleWarnedAt: ago(10),
        deployment: 'acme'
      })
    ];
    users = [admin(10, [1])];

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 1 });
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'tenants', id: 1 })
    );
  });

  it('does not start the clock when the warning mail fails', async () => {
    tenants = [tenant(1)];
    users = [admin(10, [1])];
    send.mockResolvedValueOnce(false);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 0,
      unwarned: 1,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        unwarned: [{ name: 'Workspace 1' }]
      }
    });
    expect(update).not.toHaveBeenCalled();
    expect(renderSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        unwarned: [{ name: 'Workspace 1' }]
      })
    );
  });

  it('deletes the workspace and the users with nothing else', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1]), admin(11, [1, 2])];

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 1,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        deleted: [{ name: 'Workspace 1' }]
      }
    });
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({
        collection: 'tenants',
        id: 1,
        context: { idleCleanup: true }
      })
    );
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users', id: 10 })
    );
    expect(remove).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users', id: 11 })
    );
    expect(remove).toHaveBeenCalledTimes(2);
    // The users first: nothing that can fail runs after the workspace's media is gone
    expect(remove.mock.calls.map(([args]) => args.collection)).toEqual([
      'users',
      'tenants'
    ]);
    expect(initTransaction).toHaveBeenCalledTimes(1);
    expect(commitTransaction).toHaveBeenCalledTimes(1);
    expect(killTransaction).not.toHaveBeenCalled();
    expect(createLocalReq).toHaveBeenCalledWith(
      { context: { idleCleanup: true } },
      payload
    );
    for (const [args] of remove.mock.calls) {
      expect(args.req).toEqual({ transactionID: 'tx' });
    }
  });

  it('does not delete a workspace that got a page after the query', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    hasPages.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'none',
      details: {
        ...noDetails
      }
    });
    expect(remove).not.toHaveBeenCalled();
    expect(commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('does not delete a workspace activated after the query', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    findByID.mockResolvedValueOnce({ ...tenants[0], status: 'active' });

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 0 });
    expect(remove).not.toHaveBeenCalled();
  });

  it('rolls back when deleting a user fails', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    remove.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('boom'));

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 0 });
    expect(killTransaction).toHaveBeenCalledTimes(1);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ failed: 1 });
    expect(renderSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        failed: [{ name: 'Workspace 1', error: 'boom' }]
      })
    );
  });

  it('reports a provisioned workspace to the summary only', async () => {
    tenants = [tenant(1, { statsTeamId: 'team' })];
    traces.mockResolvedValue(true);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 1,
      unwarned: 0,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        reported: [{ name: 'Workspace 1' }]
      }
    });
    expect(remove).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        data: { idleReportedAt: NOW.toISOString() }
      })
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports a workspace with Infisical traces but no stats ids once', async () => {
    tenants = [tenant(1, { deployment: 'acme', idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    traces.mockResolvedValue(true);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 1,
      unwarned: 0,
      failed: 0,
      summary: 'sent',
      details: {
        ...noDetails,
        reported: [{ name: 'Workspace 1' }]
      }
    });
    expect(remove).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        data: { idleReportedAt: NOW.toISOString() }
      })
    );
    // Only the summary goes out, no warning to the admin
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ to: 'owner@example.com' })
    );
  });

  it('does not delete a workspace provisioned after the sweep read it', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    findByID.mockResolvedValueOnce({ ...tenants[0], statsWebsiteId: 'site' });

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 0, failed: 0 });
    expect(remove).not.toHaveBeenCalled();
    expect(commitTransaction).toHaveBeenCalledTimes(1);
  });

  it('fails the workspace and marks nothing when Infisical cannot be read', async () => {
    tenants = [tenant(1, { deployment: 'acme' })];
    users = [admin(10, [1])];
    traces.mockRejectedValue(new Error('403 forbidden'));

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 0,
      unwarned: 0,
      failed: 1,
      summary: 'sent',
      details: {
        ...noDetails,
        failures: [{ name: 'Workspace 1', error: '403 forbidden' }]
      }
    });
    expect(update).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(renderSummary).toHaveBeenCalledWith(
      expect.objectContaining({
        failed: [{ name: 'Workspace 1', error: '403 forbidden' }]
      })
    );
  });

  it('reads neither users nor traces for a workspace too young to act on', async () => {
    tenants = [tenant(1, { createdAt: ago(5), deployment: 'acme' })];

    await sweepIdleWorkspaces(payload, NOW);

    expect(traces).not.toHaveBeenCalled();
    expect(find).not.toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'users' })
    );
  });

  it('reports a provisioned workspace once', async () => {
    tenants = [tenant(1, { statsTeamId: 'team', idleReportedAt: ago(1) })];
    traces.mockResolvedValue(true);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'none',
      details: {
        ...noDetails
      }
    });
    expect(update).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('clears the markers once the workspace has a page', async () => {
    tenants = [tenant(1, { idleWarnedAt: ago(3) })];
    hasPages.mockResolvedValue(true);

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 0,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'none',
      details: {
        ...noDetails
      }
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        data: { idleWarnedAt: null, idleReportedAt: null }
      })
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('sends no summary when nothing happened', async () => {
    tenants = [tenant(1, { createdAt: ago(5) })];

    await sweepIdleWorkspaces(payload, NOW);

    expect(send).not.toHaveBeenCalled();
  });

  it('records a summary mail that fails to send', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    send.mockImplementation(async (_payload, { to, onError }) => {
      if (to !== 'owner@example.com') {
        return true;
      }
      onError?.(new Error('smtp down'));
      return false;
    });

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 1,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'failed',
      details: {
        ...noDetails,
        deleted: [{ name: 'Workspace 1' }]
      }
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Summary mail failed (Error: smtp down)')
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('deleted 1 [Workspace 1]')
    );
    expect(remove).toHaveBeenCalledWith(
      expect.objectContaining({ collection: 'tenants', id: 1 })
    );
  });

  it('records a summary that throws without failing the job', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    renderSummary.mockImplementationOnce(() => {
      throw new Error('boom');
    });

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 1, summary: 'failed' });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Summary mail failed (Error: boom)')
    );
  });

  it('sends no summary without a signup address', async () => {
    settings = { ...settings, signupNotifyEmail: undefined };
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toMatchObject({ deleted: 1, summary: 'none' });
    expect(send).not.toHaveBeenCalledWith(
      payload,
      expect.objectContaining({ to: 'owner@example.com' })
    );
  });

  it('is skipped by the task outside host mode', async () => {
    jest
      .mocked(getEnv)
      .mockReturnValueOnce({ APP_MODE: { type: 'tenant' } } as ReturnType<
        typeof getEnv
      >);

    const handler = cleanUpIdleWorkspacesTask.handler as (args: {
      req: { payload: BasePayload };
    }) => Promise<unknown>;

    expect(await handler({ req: { payload } })).toEqual({
      output: { skipped: 'tenant-mode' }
    });
    expect(find).not.toHaveBeenCalled();
  });

  it('carries on when one workspace fails', async () => {
    tenants = [
      tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) }),
      tenant(2, { createdAt: ago(40), idleWarnedAt: ago(10) })
    ];
    users = [];
    remove.mockRejectedValueOnce(new Error('boom'));

    const result = await sweepIdleWorkspaces(payload, NOW);

    expect(result).toEqual({
      warned: 0,
      deleted: 1,
      reported: 0,
      unwarned: 0,
      failed: 1,
      summary: 'sent',
      details: {
        ...noDetails,
        deleted: [{ name: 'Workspace 2' }],
        failures: [{ name: 'Workspace 1', error: 'boom' }]
      }
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('cleanUpIdleWorkspacesTask', () => {
  const handler = cleanUpIdleWorkspacesTask.handler as (args: {
    req: { payload: BasePayload };
  }) => Promise<{ output: Record<string, unknown> }>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({ now: NOW });
    settings = {
      idleWorkspaceDays: 30,
      signupNotifyEmail: 'owner@example.com'
    };
    tenants = [];
    users = [];
    hasPages.mockResolvedValue(false);
    traces.mockResolvedValue(false);
    findByID.mockImplementation(async ({ id }) =>
      tenants.find((t) => t.id === id)
    );
    send.mockResolvedValue(true);
    find.mockImplementation(async ({ collection }) => ({
      docs:
        collection === 'platform-settings'
          ? [settings]
          : collection === 'tenants'
            ? tenants
            : users
    }));
    create.mockResolvedValue({});
    remove.mockResolvedValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const pruneCall = () =>
    remove.mock.calls
      .map(([args]) => args)
      .find((args) => args.collection === 'idle-cleanup-runs');

  it('records a row with the counts and names, and prunes after 90 days', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];

    const { output } = await handler({ req: { payload } });

    expect(output).toEqual({
      warned: 0,
      deleted: 1,
      reported: 0,
      unwarned: 0,
      failed: 0,
      summary: 'sent'
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      collection: 'idle-cleanup-runs',
      data: {
        ranAt: NOW.toISOString(),
        outcome: 'ran',
        warned: 0,
        deleted: 1,
        reported: 0,
        unwarned: 0,
        failed: 0,
        summary: 'sent',
        warnedNames: [],
        deletedNames: [{ name: 'Workspace 1' }],
        reportedNames: [],
        unwarnedNames: [],
        failures: []
      },
      overrideAccess: true
    });
    expect(pruneCall()).toEqual({
      collection: 'idle-cleanup-runs',
      where: { ranAt: { less_than: ago(90) } },
      overrideAccess: true
    });
  });

  it('records the failures with their messages', async () => {
    tenants = [tenant(1, { deployment: 'acme' })];
    users = [admin(10, [1])];
    traces.mockRejectedValue(new Error('403 forbidden'));

    await handler({ req: { payload } });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          failed: 1,
          failures: [{ name: 'Workspace 1', error: '403 forbidden' }]
        })
      })
    );
  });

  it('records a run where nothing happened', async () => {
    tenants = [tenant(1, { createdAt: ago(5) })];

    const { output } = await handler({ req: { payload } });

    expect(output).toMatchObject({ warned: 0, summary: 'none' });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          outcome: 'ran',
          warned: 0,
          deleted: 0,
          reported: 0,
          unwarned: 0,
          failed: 0,
          summary: 'none',
          warnedNames: [],
          deletedNames: [],
          reportedNames: [],
          unwarnedNames: [],
          failures: []
        })
      })
    );
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('records a run where the cleanup is switched off', async () => {
    settings = { idleWorkspaceDays: null };

    const { output } = await handler({ req: { payload } });

    expect(output).toEqual({ skipped: 'off' });
    expect(create).toHaveBeenCalledWith({
      collection: 'idle-cleanup-runs',
      data: { ranAt: NOW.toISOString(), outcome: 'off' },
      overrideAccess: true
    });
    expect(pruneCall()).toBeDefined();
  });

  it('writes nothing outside host mode', async () => {
    jest
      .mocked(getEnv)
      .mockReturnValueOnce({ APP_MODE: { type: 'tenant' } } as ReturnType<
        typeof getEnv
      >);

    const { output } = await handler({ req: { payload } });

    expect(output).toEqual({ skipped: 'tenant-mode' });
    expect(create).not.toHaveBeenCalled();
    expect(pruneCall()).toBeUndefined();
  });

  it('logs a row that cannot be written, still prunes and returns the output', async () => {
    tenants = [tenant(1, { createdAt: ago(40), idleWarnedAt: ago(10) })];
    users = [admin(10, [1])];
    create.mockRejectedValueOnce(new Error('db down'));

    const { output } = await handler({ req: { payload } });

    expect(output).toMatchObject({ deleted: 1, summary: 'sent' });
    expect(output).not.toHaveProperty('details');
    expect(logger.error).toHaveBeenCalledWith(
      '[cleanUpIdleWorkspaces] Could not record the run: Error: db down'
    );
    expect(pruneCall()).toBeDefined();
  });

  it('logs a prune that throws and still returns the output', async () => {
    remove.mockImplementation(async ({ collection }) => {
      if (collection === 'idle-cleanup-runs') {
        throw new Error('prune failed');
      }
      return {};
    });

    const { output } = await handler({ req: { payload } });

    expect(output).toMatchObject({ warned: 0 });
    expect(logger.error).toHaveBeenCalledWith(
      '[cleanUpIdleWorkspaces] Could not prune old runs: Error: prune failed'
    );
  });

  it('logs the documents a bulk prune could not remove', async () => {
    remove.mockImplementation(async ({ collection }) =>
      collection === 'idle-cleanup-runs'
        ? { docs: [], errors: [{ id: 7, message: 'locked' }] }
        : {}
    );

    const { output } = await handler({ req: { payload } });

    expect(output).toMatchObject({ warned: 0 });
    expect(logger.error).toHaveBeenCalledWith(
      '[cleanUpIdleWorkspaces] Could not prune old runs: 7: locked'
    );
  });

  it('records a crashed sweep and rethrows', async () => {
    find.mockRejectedValue(new Error('db gone'));

    await expect(handler({ req: { payload } })).rejects.toThrow('db gone');

    expect(create).toHaveBeenCalledWith({
      collection: 'idle-cleanup-runs',
      data: { ranAt: NOW.toISOString(), outcome: 'error', error: 'db gone' },
      overrideAccess: true
    });
    expect(pruneCall()).toBeDefined();
  });
});
