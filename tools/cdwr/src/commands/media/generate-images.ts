import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { z } from 'zod';

import { defineCommand } from '../../cli/command';
import { input } from '../../cli/inputs';
import { stamp } from '../../services/backups';
import { readSecret } from '../../services/infisical';
import {
  type Prediction,
  createPrediction,
  downloadOutput,
  pollPrediction
} from '../../services/replicate';

import { CUSTOM_MODEL, MODELS } from './showcase-manifest';
import { SETS, SET_NAMES, type SetName } from './showcase-sets';

const isSetName = (value: unknown): value is SetName =>
  SET_NAMES.some((name) => name === value);

/** Folder tag: the model's own name, without its owner */
export const tierOf = (model: string): string =>
  model.split('/').at(-1) ?? model;

/** The set the resolved inputs name; `set` resolves before the inputs that read it */
const setOf = (resolved: Record<string, unknown>) => {
  const name = resolved['set'];
  if (!isSetName(name))
    throw new Error(`Unknown showcase set: ${String(name)}`);
  return SETS[name];
};

const MODEL_PATTERN = /^[\w.-]+\/[\w.-]+(:[\w]+)?$/;

export default defineCommand({
  summary: 'Generate showcase imagery with Replicate',
  description:
    'Draws the shots of a chosen set (--set, cdwr-io by default) from showcase-sets through a Replicate model and writes them to disk.',
  danger: 'spends-money',
  needs: ['infisical'],
  inputs: {
    set: input.select<SetName>({
      prompt: 'Which set?',
      description: 'Showcase whose shots to generate',
      short: 'S',
      initial: 'cdwr-io',
      choices: () => SET_NAMES.map((value) => ({ value }))
    }),
    shots: input.optional(
      input.multiselect<string>({
        prompt: 'Which shots? Each one costs money. None = all.',
        description:
          'Shots to generate, each one billed; every shot in the set when omitted',
        short: 's',
        choices: (_ctx, resolved) =>
          setOf(resolved).shots.map((shot) => ({
            value: shot.name,
            label: shot.name,
            hint: shot.usedBy
          }))
      }),
      // Needed to make it optional
      () => true
    ),
    model: input.select<string>({
      prompt: 'Which tier?',
      description: 'Model tier to generate with',
      short: 'm',
      initial: MODELS[0]?.id,
      choices: () =>
        MODELS.map(({ id, label, hint }) => ({ value: id, label, hint }))
    }),
    customModel: input.optional(
      input.string({
        prompt: 'Model reference',
        description: 'Replicate model reference for the custom tier',
        short: 'c',
        placeholder: 'owner/name or owner/name:version',
        schema: z
          .string()
          .regex(MODEL_PATTERN, 'Expected owner/name, optionally with :version')
      }),
      (r) => r['model'] === CUSTOM_MODEL,
      'applies only to the custom model'
    )
  },

  async plan(ctx, { set, shots: names, model, customModel }) {
    const { style, shots: all } = SETS[set];
    const shots = names?.length
      ? all.filter((shot) => names.includes(shot.name))
      : all;
    const resolvedModel = model === CUSTOM_MODEL ? customModel : model;
    if (!resolvedModel) {
      throw new Error('--custom-model is required when --model is custom');
    }
    const dir = join(
      ctx.root,
      '.showcase-images',
      `${stamp()}-${set}-${tierOf(resolvedModel)}`
    );

    return {
      steps: shots.map(
        (shot) =>
          `Generate ${shot.name} (${shot.aspectRatio}) with ${resolvedModel}`
      ),
      notes: [
        `${shots.length} image${shots.length === 1 ? '' : 's'} from ${resolvedModel}. Every other command here only touches infrastructure you already pay for; this one bills per image.`
      ],
      data: { set, style, shots, model: resolvedModel, dir }
    };
  },

  async apply(ctx, { set, style, shots, model, dir }) {
    const token = await readSecret(
      'development',
      '/integrations',
      'REPLICATE_API_TOKEN'
    );
    mkdirSync(dir, { recursive: true });

    const files: string[] = [];
    const failures: string[] = [];

    for (const shot of shots) {
      try {
        const file = await ctx.ui.task(
          shot.name,
          async () => {
            const started = await createPrediction(token, model, shot, style);
            const finished: Prediction = await pollPrediction(
              token,
              started.id,
              started
            );
            if (finished.status !== 'succeeded') {
              throw new Error(
                `'${shot.name}' ${finished.status}: ${finished.error ?? 'no reason given'}`
              );
            }
            const image = await downloadOutput(finished);
            const target = join(dir, `${shot.name}.jpg`);
            writeFileSync(target, image);
            return target;
          },
          (target) => `${shot.name} -> ${relative(ctx.root, target)}`
        );
        files.push(file);
      } catch {
        failures.push(shot.name);
      }
    }

    if (failures.length)
      ctx.ui.warn(`Did not generate: ${failures.join(', ')}`);

    const where = relative(ctx.root, dir);
    return {
      summary: files.length
        ? `Generated ${files.length} of ${shots.length} image(s) in ${where}`
        : `Generated 0 of ${shots.length} image(s)`,
      // Uploading is deliberately not part of this: cdwr-io's gallery examples
      // land in Chromatic snapshots and showcase images ship as bundled seed
      // media after review, so a person picks the keepers either way.
      next: files.length
        ? [
            set === 'cdwr-io'
              ? 'Look at them, then upload the keepers to the showcase bucket yourself.'
              : "Look at them, then add the keepers to the showcase's bundled media. Upload them to SEED_DATA_URL before a deploy that uses them."
          ]
        : undefined,
      partial: failures.length > 0,
      json: files.map((f) => relative(ctx.root, f))
    };
  }
});
