import { systemUserAccess } from '@codeware/app-cms/util/access';
import { enumName } from '@codeware/app-cms/util/db';
import { adminGroups } from '@codeware/app-cms/util/definitions';
import { hasRole } from '@codeware/app-cms/util/misc';
import type { CollectionConfig, Field } from 'payload';

/** A list of workspace names, one row each */
const namesField = (
  name: string,
  label: { en: string; sv: string }
): Field => ({
  name,
  type: 'array',
  label,
  admin: { readOnly: true },
  fields: [
    {
      name: 'name',
      type: 'text',
      required: true,
      label: { en: 'Workspace', sv: 'Arbetsyta' }
    }
  ]
});

const countField = (
  name: string,
  label: { en: string; sv: string }
): Field => ({
  name,
  type: 'number',
  defaultValue: 0,
  min: 0,
  label,
  admin: { readOnly: true }
});

/**
 * What each run of the nightly idle workspace cleanup did.
 *
 * One row per run, written by the job alone through `overrideAccess` and
 * pruned by it after 90 days. System users can read it, nobody can change it.
 */
const idleCleanupRuns: CollectionConfig<'idle-cleanup-runs'> = {
  slug: 'idle-cleanup-runs',
  admin: {
    group: adminGroups.settings,
    useAsTitle: 'ranAt',
    defaultColumns: [
      'ranAt',
      'outcome',
      'warned',
      'deleted',
      'reported',
      'unwarned',
      'failed',
      'summary'
    ],
    description: {
      en: 'What the nightly cleanup of idle workspaces did, one row per run. Rows older than 90 days are removed.',
      sv: 'Vad den nattliga städningen av overksamma arbetsytor gjorde, en rad per körning. Rader äldre än 90 dagar tas bort.'
    },
    hidden: ({ user }) => !hasRole(user, 'system-user')
  },
  defaultSort: '-ranAt',
  access: {
    read: systemUserAccess,
    create: () => false,
    update: () => false,
    delete: () => false
  },
  labels: {
    singular: { en: 'Idle Cleanup Run', sv: 'Städkörning' },
    plural: { en: 'Idle Cleanup Runs', sv: 'Städkörningar' }
  },
  fields: [
    {
      name: 'ranAt',
      type: 'date',
      required: true,
      index: true,
      label: { en: 'Ran at', sv: 'Tidpunkt' },
      admin: {
        readOnly: true,
        date: { pickerAppearance: 'dayAndTime' }
      }
    },
    {
      name: 'outcome',
      type: 'select',
      required: true,
      enumName: enumName('idle_cleanup_runs_outcome'),
      label: { en: 'Outcome', sv: 'Utfall' },
      options: [
        { label: { en: 'Ran', sv: 'Kördes' }, value: 'ran' },
        { label: { en: 'Switched off', sv: 'Avstängd' }, value: 'off' },
        { label: { en: 'Failed', sv: 'Misslyckades' }, value: 'error' }
      ],
      admin: {
        readOnly: true,
        description: {
          en: 'Switched off means no idle days are set in the platform settings.',
          sv: 'Avstängd betyder att inga dagar för overksamhet är satta i plattformsinställningarna.'
        }
      }
    },
    countField('warned', { en: 'Warned', sv: 'Varnade' }),
    countField('deleted', { en: 'Deleted', sv: 'Raderade' }),
    countField('reported', { en: 'Reported', sv: 'Rapporterade' }),
    countField('unwarned', { en: 'Not warned', sv: 'Ej varnade' }),
    countField('failed', { en: 'Failed', sv: 'Misslyckades' }),
    {
      name: 'summary',
      type: 'select',
      enumName: enumName('idle_cleanup_runs_summary'),
      label: { en: 'Summary mail', sv: 'Sammanfattningsmejl' },
      options: [
        { label: { en: 'Sent', sv: 'Skickat' }, value: 'sent' },
        { label: { en: 'Failed', sv: 'Misslyckades' }, value: 'failed' },
        { label: { en: 'None', sv: 'Inget' }, value: 'none' }
      ],
      admin: { readOnly: true }
    },
    namesField('warnedNames', {
      en: 'Warned workspaces',
      sv: 'Varnade arbetsytor'
    }),
    namesField('deletedNames', {
      en: 'Deleted workspaces',
      sv: 'Raderade arbetsytor'
    }),
    namesField('reportedNames', {
      en: 'Reported workspaces',
      sv: 'Rapporterade arbetsytor'
    }),
    namesField('unwarnedNames', {
      en: 'Workspaces not warned',
      sv: 'Arbetsytor som inte varnades'
    }),
    {
      name: 'failures',
      type: 'array',
      label: { en: 'Failures', sv: 'Fel' },
      admin: { readOnly: true },
      fields: [
        {
          name: 'name',
          type: 'text',
          required: true,
          label: { en: 'Workspace', sv: 'Arbetsyta' }
        },
        {
          name: 'error',
          type: 'textarea',
          label: { en: 'Error', sv: 'Fel' }
        }
      ]
    },
    {
      name: 'error',
      type: 'textarea',
      label: { en: 'Error', sv: 'Fel' },
      admin: {
        readOnly: true,
        description: {
          en: 'Why the run failed before it could finish.',
          sv: 'Varför körningen misslyckades innan den blev klar.'
        }
      }
    }
  ]
};

export default idleCleanupRuns;
