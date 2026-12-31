import type { Entry, Group } from '../cli/registry';

/** Groups in the order the menu and help show them */
export const GROUPS: Group[] = [
  { name: 'db', summary: 'CMS database: backups, restores, migrations' },
  {
    name: 'fly',
    summary: 'Fly apps: status, deploys, restarts, config patches'
  },
  {
    name: 'tenant',
    summary: 'Tenant lifecycle: provisioning, keys, site gate'
  },
  {
    name: 'docs',
    summary: "Technical docs: import the repo's markdown into a tenant"
  },
  {
    name: 'infisical',
    summary: 'Look at what Infisical holds, and cache it for offline work'
  },
  {
    name: 'secrets',
    summary: 'Every secret across Infisical, redacted, with expiry and rotation'
  },
  { name: 'signature', summary: 'Request signing between web and cms' },
  { name: 'builder', summary: 'The component build service' },
  { name: 'media', summary: 'Showcase imagery' },
  { name: 'storybook', summary: 'Storybook: story snapshots for review' },
  { name: 'devlog', summary: 'Agent-drafted devlog posts for cdwr.io' },
  { name: 'agent', summary: 'The scheduled agent queue on this machine' }
];

/**
 * Every command, with a lazy import so the menu, help and completion never
 * load Fly, Infisical or Postgres code. The summary and danger here are what
 * the menu shows; the command file repeats them for its own help.
 */
export const ENTRIES: Entry[] = [
  {
    path: ['db', 'backup'],
    summary: 'Back up the CMS database with pg_dump',
    danger: 'read',
    load: () => import('./db/backup').then((m) => m.default)
  },
  {
    path: ['db', 'restore'],
    summary: 'Restore a backup into an environment with psql',
    danger: 'destructive',
    load: () => import('./db/restore').then((m) => m.default)
  },
  {
    path: ['db', 'test-migration'],
    summary: 'Run pending migrations against a backup in Docker',
    danger: 'mutate',
    load: () => import('./db/test-migration').then((m) => m.default)
  },
  {
    path: ['db', 'sync-storage'],
    summary: 'Download the CMS media bucket',
    danger: 'read',
    load: () => import('./db/sync-storage').then((m) => m.default)
  },
  {
    path: ['db', 'drop'],
    summary: 'Drop databases from a Fly Postgres cluster',
    danger: 'destructive',
    load: () => import('./db/drop').then((m) => m.default)
  },
  {
    path: ['fly', 'info'],
    summary: 'Show apps, machines, certificates and secret names',
    danger: 'read',
    load: () => import('./fly/info').then((m) => m.default)
  },
  {
    path: ['fly', 'restart'],
    summary: 'Restart every machine of a Fly app, one at a time',
    danger: 'mutate',
    load: () => import('./fly/restart').then((m) => m.default)
  },
  {
    path: ['fly', 'rollback'],
    summary: 'Roll a Fly app back to its previous release image',
    danger: 'mutate',
    load: () => import('./fly/rollback').then((m) => m.default)
  },
  {
    path: ['fly', 'scale'],
    summary: 'Set how many machines a Fly app runs',
    danger: 'mutate',
    load: () => import('./fly/scale').then((m) => m.default)
  },
  {
    path: ['fly', 'deploy'],
    summary: 'Deploy an app to Fly through the deployment workflow',
    danger: 'mutate',
    load: () => import('./fly/deploy').then((m) => m.default)
  },
  {
    path: ['fly', 'patch'],
    summary: 'Merge a TOML patch into app configs and redeploy',
    danger: 'destructive',
    load: () => import('./fly/patch').then((m) => m.default)
  },
  {
    path: ['tenant', 'info'],
    summary: 'What a workspace is: details, site settings, content counts',
    danger: 'read',
    load: () => import('./tenant/info').then((m) => m.default)
  },
  {
    path: ['tenant', 'snapshot'],
    summary: "Screenshots of a site's pages in each theme, scheme and screen",
    danger: 'read',
    load: () => import('./tenant/snapshot').then((m) => m.default)
  },
  {
    path: ['tenant', 'audit'],
    summary:
      "Audit a site's pages: status, console errors, axe, links, OG tags, 404",
    danger: 'read',
    load: () => import('./tenant/audit').then((m) => m.default)
  },
  {
    path: ['tenant', 'create'],
    summary: 'Create an empty workspace in Payload',
    danger: 'mutate',
    load: () => import('./tenant/create').then((m) => m.default)
  },
  {
    path: ['tenant', 'provision'],
    summary: "Set up a tenant's Infisical folders and API key from Payload",
    danger: 'spends-money',
    load: () => import('./tenant/provision').then((m) => m.default)
  },
  {
    path: ['tenant', 'apply-site'],
    summary: 'Fill a tenant from a site definition in the repository',
    danger: 'mutate',
    load: () => import('./tenant/apply-site').then((m) => m.default)
  },
  {
    path: ['tenant', 'reset-showcase'],
    summary: 'Put a showcase back to its definition',
    danger: 'destructive',
    load: () => import('./tenant/reset-showcase').then((m) => m.default)
  },
  {
    path: ['tenant', 'retire'],
    summary: "Take a workspace's deployment down so it can be deleted",
    danger: 'destructive',
    load: () => import('./tenant/retire').then((m) => m.default)
  },
  {
    path: ['tenant', 'diff-site'],
    summary: "How a tenant's site differs from a definition",
    danger: 'read',
    load: () => import('./tenant/diff-site').then((m) => m.default)
  },
  {
    path: ['tenant', 'rotate-key'],
    summary: "Rotate a tenant's Payload API key everywhere",
    danger: 'destructive',
    load: () => import('./tenant/rotate-key').then((m) => m.default)
  },
  {
    path: ['tenant', 'mail'],
    summary: "Set the sender a tenant's mail goes out from",
    danger: 'mutate',
    load: () => import('./tenant/mail').then((m) => m.default)
  },
  {
    path: ['tenant', 'gate'],
    summary: "Open or close a tenant's site behind a shared password",
    danger: 'mutate',
    load: () => import('./tenant/gate').then((m) => m.default)
  },
  {
    path: ['tenant', 'secrets-sync'],
    summary: "Push a tenant's Infisical values to its Fly app",
    danger: 'mutate',
    load: () => import('./tenant/secrets-sync').then((m) => m.default)
  },
  {
    path: ['tenant', 'stats-teams'],
    summary: "Give each workspace's statistics website its own Umami team",
    danger: 'mutate',
    load: () => import('./tenant/stats-teams').then((m) => m.default)
  },
  {
    path: ['tenant', 'stats-accounts'],
    summary: "Compare the statistics teams' members with the workspace admins",
    danger: 'read',
    load: () => import('./tenant/stats-accounts').then((m) => m.default)
  },
  {
    path: ['docs', 'sync'],
    summary: "Import the repo's markdown docs into a tenant",
    danger: 'mutate',
    load: () => import('./docs/sync').then((m) => m.default)
  },
  {
    path: ['infisical', 'tenants'],
    summary: 'Tenant folders per app and their deploy switch',
    danger: 'read',
    load: () => import('./infisical/tenants').then((m) => m.default)
  },
  {
    path: ['infisical', 'data'],
    summary: 'Every tenant folder and its secrets',
    danger: 'read',
    load: () => import('./infisical/data').then((m) => m.default)
  },
  {
    path: ['infisical', 'analysis'],
    summary: 'Deploy switches, tenant folders and app secrets side by side',
    danger: 'read',
    load: () => import('./infisical/analysis').then((m) => m.default)
  },
  {
    path: ['infisical', 'deploy-config'],
    summary: 'What a tenant app gets at deploy, key by key and where from',
    danger: 'read',
    load: () => import('./infisical/deploy-config').then((m) => m.default)
  },
  {
    path: ['infisical', 'cache'],
    summary: 'Refresh the offline copy of an app vault',
    danger: 'mutate',
    load: () => import('./infisical/cache').then((m) => m.default)
  },
  {
    path: ['infisical', 'resolve'],
    summary: 'Where each vault key comes from in this shell',
    danger: 'read',
    load: () => import('./infisical/resolve').then((m) => m.default)
  },
  {
    path: ['infisical', 'delete-folder'],
    summary: 'Delete one Infisical folder in one environment',
    danger: 'destructive',
    load: () => import('./infisical/delete-folder').then((m) => m.default)
  },
  {
    path: ['infisical', 'copy-secret'],
    summary: 'Copy one secret to another key in the same Infisical folder',
    danger: 'mutate',
    load: () => import('./infisical/copy-secret').then((m) => m.default)
  },
  {
    path: ['infisical', 'rewrite-url'],
    summary:
      'Rewrite the host, port or user of a url secret, keeping its password',
    danger: 'mutate',
    load: () => import('./infisical/rewrite-url').then((m) => m.default)
  },
  {
    path: ['infisical', 'set-config'],
    summary: 'Set one non-secret config value in an Infisical folder',
    danger: 'mutate',
    load: () => import('./infisical/set-config').then((m) => m.default)
  },
  {
    path: ['infisical', 'session'],
    summary: 'Whether the Infisical CLI is installed and logged in',
    danger: 'read',
    load: () => import('./infisical/session').then((m) => m.default)
  },
  {
    path: ['secrets', 'list'],
    summary: 'Every secret, redacted, with its purpose, expiry and rotation',
    danger: 'read',
    load: () => import('./secrets/list').then((m) => m.default)
  },
  {
    path: ['signature', 'rotate'],
    summary: 'Roll over the request signature secret, step by step',
    danger: 'destructive',
    load: () => import('./signature/rotate').then((m) => m.default)
  },
  {
    path: ['builder', 'rotate-token'],
    summary: 'Roll over the builder token, step by step',
    danger: 'destructive',
    load: () => import('./builder/rotate-token').then((m) => m.default)
  },
  {
    path: ['media', 'generate-images'],
    summary: 'Generate showcase imagery with Replicate',
    danger: 'spends-money',
    load: () => import('./media/generate-images').then((m) => m.default)
  },
  {
    path: ['media', 'generate-documents'],
    summary: 'Render showcase documents to PDF',
    danger: 'mutate',
    load: () => import('./media/generate-documents').then((m) => m.default)
  },
  {
    path: ['storybook', 'snapshot'],
    summary: 'Render Storybook stories to PNG for review',
    danger: 'read',
    load: () => import('./storybook/snapshot').then((m) => m.default)
  },
  {
    path: ['devlog', 'draft'],
    summary: 'Post a devlog draft to the cms as the agent',
    danger: 'mutate',
    load: () => import('./devlog/draft').then((m) => m.default)
  },
  {
    path: ['devlog', 'covered'],
    summary: 'Which drafted posts were published, kept or deleted',
    danger: 'read',
    load: () => import('./devlog/covered').then((m) => m.default)
  },
  {
    path: ['agent', 'status'],
    summary:
      'Whether the scheduled planner is loaded, healthy and what it would take next',
    danger: 'read',
    load: () => import('./agent/status').then((m) => m.default)
  },
  {
    path: ['agent', 'logs'],
    summary: "The scheduler log, or the latest run's full log",
    danger: 'read',
    load: () => import('./agent/logs').then((m) => m.default)
  },
  {
    path: ['agent', 'exec'],
    summary:
      'Run a cdwr command in the agent container, with its vault secrets',
    danger: 'mutate',
    load: () => import('./agent/exec').then((m) => m.default)
  },
  {
    path: ['agent', 'usage'],
    summary: 'What the agent workflow spent, by day, role, model and ticket',
    danger: 'read',
    load: () => import('./agent/usage').then((m) => m.default)
  },
  {
    path: ['agent', 'usage-record'],
    summary: 'Send the agent workflow spend to the telemetry database',
    danger: 'mutate',
    load: () => import('./agent/usage-record').then((m) => m.default)
  },
  {
    path: ['agent', 'shots'],
    summary:
      "Render the suggestion reel's before and after images and store the cards",
    danger: 'mutate',
    load: () => import('./agent/shots').then((m) => m.default)
  },
  {
    path: ['agent', 'platform-record'],
    summary: 'Send the platform state to the telemetry database',
    danger: 'mutate',
    load: () => import('./agent/platform-record').then((m) => m.default)
  },
  {
    path: ['agent', 'platform-machines'],
    summary: 'Refresh the Fly machine states of the stored platform rows',
    danger: 'mutate',
    load: () => import('./agent/platform-machines').then((m) => m.default)
  },
  {
    path: ['agent', 'deploy-health'],
    summary: 'Check a deployed commit: production health or new Sentry issues',
    danger: 'read',
    load: () => import('./agent/deploy-health').then((m) => m.default)
  },
  {
    path: ['agent', 'deployed'],
    summary: 'Where a merged ticket is live: one row per deploy target',
    danger: 'read',
    load: () => import('./agent/deployed').then((m) => m.default)
  },
  {
    path: ['agent', 'sentry-issues'],
    summary:
      'Fetch Sentry issues, their latest event and nearby releases into a file',
    danger: 'read',
    load: () => import('./agent/sentry-issues').then((m) => m.default)
  },
  {
    path: ['agent', 'backup'],
    summary: 'Dump the production CMS database into the agent-queue home',
    danger: 'mutate',
    load: () => import('./agent/backup').then((m) => m.default)
  },
  {
    path: ['agent', 'sweep'],
    summary: 'Check the platform for silent drift',
    danger: 'mutate',
    load: () => import('./agent/sweep').then((m) => m.default)
  },
  {
    path: ['agent', 'listen'],
    summary: 'Wake the scheduler when issue or GitHub events arrive',
    danger: 'read',
    load: () => import('./agent/listen').then((m) => m.default)
  },
  {
    path: ['agent', 'activity'],
    summary:
      "Who did what to which ticket, from Linear's history and the runs file",
    danger: 'read',
    load: () => import('./agent/activity').then((m) => m.default)
  },
  {
    path: ['agent', 'area-events'],
    summary: "Reopened and cancelled tickets, from Linear's history",
    danger: 'read',
    load: () => import('./agent/area-events').then((m) => m.default)
  },
  {
    path: ['agent', 'review-check'],
    summary: 'Check a review file and print the reviews row for it',
    danger: 'read',
    load: () => import('./agent/review-check').then((m) => m.default)
  },
  {
    path: ['agent', 'refine-check'],
    summary:
      'Check a refine sweep file and print the refinement and index rows',
    danger: 'read',
    load: () => import('./agent/refine-check').then((m) => m.default)
  },
  {
    path: ['agent', 'apply-list', 'check'],
    summary: 'Check the apply list in a PR-ready comment',
    danger: 'read',
    load: () => import('./agent/apply-list').then((m) => m.default)
  },
  {
    path: ['agent', 'run'],
    summary: 'Start a planning run now',
    danger: 'mutate',
    load: () => import('./agent/run').then((m) => m.default)
  },
  {
    path: ['agent', 'pause'],
    summary: 'Stop scheduled runs until resumed',
    danger: 'mutate',
    load: () => import('./agent/pause').then((m) => m.default)
  },
  {
    path: ['agent', 'resume'],
    summary: 'Let scheduled runs start again',
    danger: 'mutate',
    load: () => import('./agent/resume').then((m) => m.default)
  },
  {
    path: ['agent', 'deploy'],
    summary: 'Update the agent container on a host to a new image',
    danger: 'mutate',
    load: () => import('./agent/deploy').then((m) => m.default)
  },
  {
    path: ['agent', 'supabase-migrate'],
    summary: 'Apply a queue migration to the agent-queue database, once',
    danger: 'mutate',
    load: () => import('./agent/supabase-migrate').then((m) => m.default)
  },
  {
    path: ['agent', 'supabase-function'],
    summary: 'Deploy an agent-queue edge function from the checkout',
    danger: 'mutate',
    load: () => import('./agent/supabase-function').then((m) => m.default)
  },
  {
    path: ['agent', 'rotate', 'fly'],
    summary: 'New Fly tokens for the agent host, the old ones revoked',
    danger: 'destructive',
    load: () => import('./agent/rotate-fly').then((m) => m.default)
  },
  {
    path: ['agent', 'rotate', 'infisical'],
    summary: 'New client secrets for the platform and desk identities',
    danger: 'destructive',
    load: () => import('./agent/rotate-infisical').then((m) => m.default)
  },
  {
    path: ['agent', 'rotate', 'db-role'],
    summary: 'A new password for an agent-host database role',
    danger: 'destructive',
    load: () => import('./agent/rotate-db-role').then((m) => m.default)
  },
  {
    path: ['agent', 'rotate', 'supabase'],
    summary: "A new Supabase secret key for the agent host's telemetry",
    danger: 'destructive',
    load: () => import('./agent/rotate-supabase').then((m) => m.default)
  },
  {
    path: ['agent', 'notify'],
    summary: 'Which notices the queue sends: all, or only what needs you',
    danger: 'mutate',
    load: () => import('./agent/notify').then((m) => m.default)
  },
  {
    path: ['agent', 'install'],
    summary: 'Set up the scheduled planner on this machine',
    danger: 'mutate',
    load: () => import('./agent/install').then((m) => m.default)
  },
  {
    path: ['agent', 'uninstall'],
    summary: 'Remove the scheduled planner from this machine',
    danger: 'mutate',
    load: () => import('./agent/uninstall').then((m) => m.default)
  },
  {
    path: ['agent', 'attend'],
    summary: 'Refresh the checkout an attended session runs from',
    danger: 'mutate',
    load: () => import('./agent/attend').then((m) => m.default)
  },
  {
    path: ['agent', 'worktree', 'add'],
    summary: 'Create the checkout for a ticket, beside this one',
    danger: 'mutate',
    load: () => import('./agent/worktree-add').then((m) => m.default)
  },
  {
    path: ['agent', 'worktree', 'prune'],
    summary: 'Remove the checkouts of tickets whose pull request is done',
    danger: 'mutate',
    load: () => import('./agent/worktree-prune').then((m) => m.default)
  },
  {
    path: ['agent', 'desk', 'install'],
    summary: 'Install the CDWR Desk from a CI build',
    danger: 'mutate',
    load: () => import('./agent/desk-install').then((m) => m.default)
  },
  {
    path: ['agent', 'mirror', 'set'],
    summary: 'Mirror attended session files into the agent container',
    danger: 'mutate',
    load: () => import('./agent/mirror-set').then((m) => m.default)
  },
  {
    path: ['agent', 'mirror', 'clear'],
    summary: 'Stop mirroring attended session files',
    danger: 'mutate',
    load: () => import('./agent/mirror-clear').then((m) => m.default)
  },
  {
    path: ['agent', 'statusline', 'install'],
    summary:
      "Show the plan's usage in the Claude status line and send it to the desk; never replaces a status line that isn't this one",
    danger: 'mutate',
    load: () => import('./agent/statusline-install').then((m) => m.default)
  },
  {
    path: ['release'],
    summary: 'Version, changelog, tag and publish the npm packages',
    danger: 'destructive',
    load: () => import('./release').then((m) => m.default)
  },
  {
    path: ['doctor'],
    summary: 'Check binaries, credentials and the shell setup',
    danger: 'read',
    load: () => import('./doctor').then((m) => m.default)
  },
  {
    path: ['setup'],
    summary: 'Put cdwr on PATH and install shell completion',
    danger: 'mutate',
    load: () => import('./setup').then((m) => m.default)
  },
  {
    path: ['completion'],
    summary: 'Print the completion script for zsh, bash or fish',
    danger: 'read',
    load: () => import('./completion').then((m) => m.default)
  },
  {
    path: ['history'],
    summary: 'What changed things, when and where',
    danger: 'read',
    load: () => import('./history').then((m) => m.default)
  }
];
