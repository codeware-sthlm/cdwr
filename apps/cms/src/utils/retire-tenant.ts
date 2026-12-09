// Must be first: installs the guard before any module that might not finish
import './exit-guard';

import { report } from './report';
import { getScriptPayload, runScript } from './script-payload';

/**
 * Clear a workspace's deployment name and statistics ids, for `cdwr tenant retire`.
 *
 * The deployment name is locked once set; this write bypasses the lock with
 * `overrideAccess`, and only while the field still holds the expected name:
 * an empty field is reported as unchanged, any other name as a conflict and
 * left alone.
 *
 * Driven by env vars so the caller controls which database is targeted:
 * - `PROVISION_DATABASE_URL` - target database (required)
 * - `RETIRE_TENANT_ID` - the tenant's id (required)
 * - `RETIRE_DEPLOYMENT` - the deployment name the caller planned from (required)
 *
 * The outcome is written to stdout as one `TENANT_RETIRED=` JSON line.
 */
async function retireTenant() {
  const databaseUrl = process.env['PROVISION_DATABASE_URL'];
  const rawTenantId = process.env['RETIRE_TENANT_ID'];
  const tenantId = Number(rawTenantId);
  const deployment = process.env['RETIRE_DEPLOYMENT'];

  if (
    !databaseUrl ||
    !rawTenantId ||
    !Number.isInteger(tenantId) ||
    !deployment
  ) {
    console.error(
      'Error: PROVISION_DATABASE_URL, RETIRE_TENANT_ID and RETIRE_DEPLOYMENT are required'
    );
    process.exit(1);
  }

  const payload = await getScriptPayload(databaseUrl);

  const tenant = await payload.findByID({
    collection: 'tenants',
    id: tenantId,
    overrideAccess: true,
    disableErrors: true,
    depth: 0
  });

  if (!tenant) {
    report(
      'TENANT_RETIRED',
      JSON.stringify({
        outcome: 'error',
        message: `Tenant ${tenantId} not found`
      })
    );
    process.exit(0);
  }

  if (!tenant.deployment) {
    report('TENANT_RETIRED', JSON.stringify({ outcome: 'unchanged' }));
    process.exit(0);
  }

  if (tenant.deployment !== deployment) {
    report(
      'TENANT_RETIRED',
      JSON.stringify({ outcome: 'conflict', current: tenant.deployment })
    );
    process.exit(0);
  }

  await payload.update({
    collection: 'tenants',
    id: tenantId,
    data: {
      deployment: null,
      statsWebsiteId: null,
      statsShareId: null,
      statsTeamId: null
    },
    overrideAccess: true
  });

  report('TENANT_RETIRED', JSON.stringify({ outcome: 'set' }));
  process.exit(0);
}

runScript('retire', retireTenant);
