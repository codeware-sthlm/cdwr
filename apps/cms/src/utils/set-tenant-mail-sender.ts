// Must be first: installs the guard before any module that might not finish
import './exit-guard';

import { report } from './report';
import { getScriptPayload, runScript } from './script-payload';

type Sender = {
  kind: 'default' | 'own';
  name?: string | null;
  address?: string | null;
  domain?: string | null;
};

/**
 * Set the sender a workspace's own mail goes out from, for `cdwr tenant mail`.
 *
 * `default` only switches the kind back and keeps the stored name, address and
 * domain, which the cms then ignores. `own` writes all four, and the field's
 * own validation refuses an address off the domain.
 *
 * Driven by env vars so the caller controls which database is targeted:
 * - `MAIL_DATABASE_URL` - target database (required)
 * - `MAIL_TENANT_SLUG` - the workspace's slug (required)
 * - `MAIL_SENDER_KIND` - `default` or `own` (required)
 * - `MAIL_SENDER_NAME`, `MAIL_SENDER_ADDRESS`, `MAIL_SENDER_DOMAIN` - with `own`
 * - `MAIL_DRY_RUN` - anything but `false` only reads
 *
 * The outcome is written to stdout as one `TENANT_MAIL_SENDER=` JSON line:
 * the workspace, its current sender, the wanted one and `outcome`, which is
 * `set`, `unchanged` or `dry-run`. Nothing in it is secret.
 */
async function setMailSender() {
  const databaseUrl = process.env['MAIL_DATABASE_URL'];
  const slug = process.env['MAIL_TENANT_SLUG'];
  const kind = process.env['MAIL_SENDER_KIND'];
  const dryRun = process.env['MAIL_DRY_RUN'] !== 'false';

  if (!databaseUrl || !slug || (kind !== 'default' && kind !== 'own')) {
    console.error(
      'Error: MAIL_DATABASE_URL, MAIL_TENANT_SLUG and MAIL_SENDER_KIND (default or own) are required'
    );
    process.exit(1);
  }

  const wanted: Sender =
    kind === 'own'
      ? {
          kind,
          name: process.env['MAIL_SENDER_NAME'] ?? '',
          address: process.env['MAIL_SENDER_ADDRESS'] ?? '',
          domain: process.env['MAIL_SENDER_DOMAIN'] ?? ''
        }
      : { kind };

  const payload = await getScriptPayload(databaseUrl);

  const { docs } = await payload.find({
    collection: 'tenants',
    where: { slug: { equals: slug } },
    depth: 0,
    limit: 1,
    overrideAccess: true
  });
  const tenant = docs[0];

  if (!tenant) {
    console.error(`Error: no workspace with the slug '${slug}'`);
    process.exit(1);
  }

  const stored = tenant.mailSender;
  const current: Sender = {
    kind: stored?.kind === 'own' ? 'own' : 'default',
    name: stored?.name ?? null,
    address: stored?.address ?? null,
    domain: stored?.domain ?? null
  };

  const same =
    current.kind === wanted.kind &&
    (wanted.kind === 'default' ||
      (current.name === wanted.name &&
        current.address === wanted.address &&
        current.domain === wanted.domain));

  const outcome = same ? 'unchanged' : dryRun ? 'dry-run' : 'set';

  if (outcome === 'set') {
    await payload.update({
      collection: 'tenants',
      id: tenant.id,
      // Back to default keeps the stored values, written out rather than
      // trusting a partial group update to leave them
      data: {
        mailSender:
          wanted.kind === 'own' ? wanted : { ...current, kind: 'default' }
      },
      overrideAccess: true
    });
  }

  report(
    'TENANT_MAIL_SENDER',
    JSON.stringify({
      tenant: { slug: tenant.slug, name: tenant.name },
      current,
      wanted,
      outcome
    })
  );
  process.exit(0);
}

runScript('mail sender', setMailSender);
