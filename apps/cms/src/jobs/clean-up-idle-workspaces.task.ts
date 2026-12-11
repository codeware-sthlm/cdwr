import { getEnv } from '@codeware/app-cms/feature/env-loader';
import {
  type EmailBrand,
  platformEmailBrand,
  renderIdleWorkspaceSummaryMail,
  renderIdleWorkspaceWarningMail,
  sendPlatformMail
} from '@codeware/app-cms/util/email';
import type { Tenant, User } from '@codeware/shared/util/payload-types';
import {
  commitTransaction,
  createLocalReq,
  initTransaction,
  killTransaction
} from 'payload';
import type { BasePayload, PayloadRequest, TaskConfig } from 'payload';

import {
  hasProvisioningTraces,
  hasStatsIds
} from '../provisioning/provisioning-traces';
import { workspaceHasPages } from '../security/first-site-tenant';

import { decideIdleWorkspace, isIdleCandidate } from './idle-workspaces';

/** `none` when nothing happened or no signup address is set */
type SummaryOutcome = 'sent' | 'failed' | 'none';

type SweepResult =
  | { skipped: 'off' }
  | {
      warned: number;
      deleted: number;
      reported: number;
      unwarned: number;
      failed: number;
      summary: SummaryOutcome;
    };

const CONTEXT = { idleCleanup: true };

const tenantIdOf = (tenant: number | Tenant) =>
  typeof tenant === 'number' ? tenant : tenant.id;

/** The users that belong to the workspace, with their other workspaces */
async function workspaceUsers(
  payload: BasePayload,
  tenantId: number,
  req?: PayloadRequest
) {
  const { docs } = await payload.find({
    collection: 'users',
    where: { 'tenants.tenant': { equals: tenantId } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req
  });

  return docs.map((user) => {
    const rows = (user.tenants ?? []).filter(
      (row) => tenantIdOf(row.tenant) === tenantId
    );
    return {
      user,
      isAdmin: rows.some((row) => row.role === 'admin'),
      hasOtherWorkspace: (user.tenants ?? []).some(
        (row) => tenantIdOf(row.tenant) !== tenantId
      )
    };
  });
}

type WorkspaceUser = Awaited<ReturnType<typeof workspaceUsers>>[number];

/** The admins a warning can reach */
const verifiedAdmins = (users: Array<WorkspaceUser>) =>
  users.filter(({ isAdmin, user }) => isAdmin && user._verified);

/** Warn the workspace's verified admins; returns how many mails were sent */
async function warnAdmins(
  payload: BasePayload,
  tenant: Tenant,
  users: Array<WorkspaceUser>,
  deleteOn: Date,
  brand: EmailBrand
): Promise<number> {
  const admins = verifiedAdmins(users);

  const serverURL = (payload.config.serverURL ?? '').replace(/\/+$/, '');
  const mail = renderIdleWorkspaceWarningMail({
    locale: tenant.supportedLocales[0] ?? 'en',
    workspaceName: tenant.name,
    deleteOn,
    brand,
    adminUrl: `${serverURL}${payload.config.routes.admin}`
  });

  let sent = 0;
  for (const { user } of admins) {
    const ok = await sendPlatformMail(payload, {
      to: user.email,
      mail,
      label: 'idle workspace warning'
    });
    if (ok) {
      sent += 1;
    }
  }

  return sent;
}

/**
 * Remove the workspace, then the users who belonged to nothing else, in one
 * transaction: a failure part way leaves everything as it was.
 *
 * The tenant is read again first, since it may have got a page or been
 * activated since the sweep queried it. The users are collected before the
 * delete: the workspace's `beforeDelete` strips it from their memberships,
 * after which a user who only had this workspace can no longer be told from
 * any other. `provisioned` comes from the sweep, so Infisical is read before
 * the transaction; the delete hook reads it again.
 *
 * @returns Number of users deleted, or `null` when the workspace should stay
 */
async function deleteWorkspace(
  payload: BasePayload,
  tenantId: number,
  provisioned: boolean,
  idleDays: number,
  now: Date
): Promise<number | null> {
  const req = await createLocalReq({ context: CONTEXT }, payload);
  await initTransaction(req);

  try {
    const fresh = await payload.findByID({
      collection: 'tenants',
      id: tenantId,
      depth: 0,
      overrideAccess: true,
      req
    });
    const hasPages = await workspaceHasPages(payload, tenantId, req);
    const users = await workspaceUsers(payload, tenantId, req);

    if (
      decideIdleWorkspace(
        {
          ...fresh,
          hasPages,
          provisioned: provisioned || hasStatsIds(fresh),
          hasVerifiedAdmin: verifiedAdmins(users).length > 0
        },
        idleDays,
        now
      ).action !== 'delete'
    ) {
      await commitTransaction(req);
      payload.logger.info(
        `[cleanUpIdleWorkspaces] Workspace ${tenantId} changed since it was selected, not deleted`
      );
      return null;
    }

    const orphans = users
      .filter(({ hasOtherWorkspace, user }) => {
        return !hasOtherWorkspace && user.role !== 'system-user';
      })
      .map(({ user }) => user.id);

    for (const id of orphans) {
      await payload.delete({
        collection: 'users',
        id,
        overrideAccess: true,
        context: CONTEXT,
        req
      });
    }

    await payload.delete({
      collection: 'tenants',
      id: tenantId,
      overrideAccess: true,
      context: CONTEXT,
      req
    });

    await commitTransaction(req);
    return orphans.length;
  } catch (error) {
    await killTransaction(req);
    throw error;
  }
}

/**
 * Warn and delete pending workspaces that never got a page.
 *
 * Off unless the platform sets a number of idle days. A workspace with
 * provisioning traces is only reported: deleting it would leave its apps,
 * secrets and stats behind. A failure on one workspace is logged and the rest go on.
 */
export async function sweepIdleWorkspaces(
  payload: BasePayload,
  now: Date
): Promise<SweepResult> {
  const { docs: settingsDocs } = await payload.find({
    collection: 'platform-settings',
    depth: 0,
    limit: 1,
    overrideAccess: true
  });
  const settings = settingsDocs[0];
  const idleDays = settings?.idleWorkspaceDays;

  if (!idleDays) {
    return { skipped: 'off' };
  }

  const brand = platformEmailBrand(settings?.emailName?.trim());

  const { docs: tenants } = await payload.find({
    collection: 'tenants',
    where: { status: { equals: 'pending' } },
    depth: 0,
    pagination: false,
    overrideAccess: true
  });

  const warned: Array<{ name: string; deleteOn: Date }> = [];
  const deleted: Array<{ name: string; usersDeleted: number }> = [];
  const provisioned: Array<{ name: string }> = [];
  const unwarned: Array<{ name: string }> = [];
  const failed: Array<{ name: string; error: string }> = [];

  const mark = (id: number, field: 'idleWarnedAt' | 'idleReportedAt') =>
    payload.update({
      collection: 'tenants',
      id,
      data: { [field]: now.toISOString() },
      overrideAccess: true,
      context: CONTEXT
    });

  for (const tenant of tenants) {
    try {
      const hasPages = await workspaceHasPages(payload, tenant.id);

      if (hasPages && (tenant.idleWarnedAt || tenant.idleReportedAt)) {
        await payload.update({
          collection: 'tenants',
          id: tenant.id,
          data: { idleWarnedAt: null, idleReportedAt: null },
          overrideAccess: true,
          context: CONTEXT
        });
        continue;
      }

      if (!isIdleCandidate({ ...tenant, hasPages }, idleDays, now)) {
        continue;
      }

      // An unreadable Infisical throws here, before anything is marked
      const hasTraces = await hasProvisioningTraces(tenant);
      const users = await workspaceUsers(payload, tenant.id);

      const decision = decideIdleWorkspace(
        {
          ...tenant,
          hasPages,
          provisioned: hasTraces,
          hasVerifiedAdmin: verifiedAdmins(users).length > 0
        },
        idleDays,
        now
      );

      if (decision.action === 'warn') {
        const sent = await warnAdmins(
          payload,
          tenant,
          users,
          decision.deleteOn,
          brand
        );
        if (sent) {
          await mark(tenant.id, 'idleWarnedAt');
          warned.push({ name: tenant.name, deleteOn: decision.deleteOn });
        } else {
          // Never marked, so it can never reach the delete branch
          payload.logger.warn(
            `[cleanUpIdleWorkspaces] Workspace ${tenant.id} could not be warned: mail failed`
          );
          unwarned.push({ name: tenant.name });
        }
      } else if (decision.action === 'delete') {
        const usersDeleted = await deleteWorkspace(
          payload,
          tenant.id,
          hasTraces,
          idleDays,
          now
        );
        if (usersDeleted !== null) {
          deleted.push({ name: tenant.name, usersDeleted });
        }
      } else if (decision.action === 'report') {
        await mark(tenant.id, 'idleReportedAt');
        provisioned.push({ name: tenant.name });
      }
    } catch (error) {
      payload.logger.error(
        `[cleanUpIdleWorkspaces] Workspace ${tenant.id} could not be handled: ${String(error)}`
      );
      failed.push({
        name: tenant.name,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  const counts = {
    warned: warned.length,
    deleted: deleted.length,
    reported: provisioned.length,
    unwarned: unwarned.length,
    failed: failed.length
  };

  const to = settings?.signupNotifyEmail;
  let summary: SummaryOutcome = 'none';

  if (to && Object.values(counts).some(Boolean)) {
    // Workspaces are already marked, so a lost summary is never sent again:
    // a failure is logged once as an error, naming the workspaces, and
    // recorded in the output
    let reason = 'mail not sent';
    try {
      const serverURL = (payload.config.serverURL ?? '').replace(/\/+$/, '');
      const sent = await sendPlatformMail(payload, {
        to,
        label: 'idle workspace summary',
        onError: (error) => {
          reason = String(error);
        },
        mail: renderIdleWorkspaceSummaryMail({
          locale: 'en',
          warned,
          deleted,
          provisioned,
          unwarned,
          failed,
          adminUrl: `${serverURL}${payload.config.routes.admin}`,
          brand
        })
      });
      summary = sent ? 'sent' : 'failed';
    } catch (error) {
      reason = String(error);
      summary = 'failed';
    }

    if (summary === 'failed') {
      const names = (list: Array<{ name: string }>) =>
        list.map(({ name }) => name).join(', ') || '-';
      payload.logger.error(
        `[cleanUpIdleWorkspaces] Summary mail failed (${reason}): warned ${counts.warned} [${names(warned)}], deleted ${counts.deleted} [${names(deleted)}], reported ${counts.reported} [${names(provisioned)}], unwarned ${counts.unwarned} [${names(unwarned)}], failed ${counts.failed} [${names(failed)}]`
      );
    }
  }

  return { ...counts, summary };
}

/**
 * Nightly cleanup of self-serve workspaces that never got a page.
 *
 * Runs on the `host-nightly` queue, which only the host schedules and runs, so
 * a tenant app never claims it and the links in the mails are the host's.
 */
export const cleanUpIdleWorkspacesTask: TaskConfig<{
  input: Record<string, never>;
  output: {
    skipped?: 'off' | 'tenant-mode';
    warned?: number;
    deleted?: number;
    reported?: number;
    unwarned?: number;
    failed?: number;
    summary?: SummaryOutcome;
  };
}> = {
  slug: 'clean-up-idle-workspaces',
  label: 'Warn and delete idle workspaces',
  // Scheduled and run by the host only, in `payload.config.ts`
  handler: async ({ req }) => {
    if (getEnv().APP_MODE.type !== 'host') {
      return { output: { skipped: 'tenant-mode' as const } };
    }

    const output = await sweepIdleWorkspaces(req.payload, new Date());

    // Any count above zero; `summary` is a word, not a count
    if (
      'warned' in output &&
      Object.values(output).some(
        (value) => typeof value === 'number' && value > 0
      )
    ) {
      req.payload.logger.info(
        `[cleanUpIdleWorkspaces] Warned ${output.warned}, deleted ${output.deleted}, reported ${output.reported}, unwarned ${output.unwarned}, failed ${output.failed}, summary ${output.summary}`
      );
    }

    return { output };
  }
};
