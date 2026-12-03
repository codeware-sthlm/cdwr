export type PayloadPluginOptions = {
  generateTargetName?: string;
  payloadTargetName?: string;
  payloadGraphqlTargetName?: string;
};

type NormalizedOptions = Required<PayloadPluginOptions>;

/**
 * Apply default values to plugin options that are not set.
 */
export const normalizePluginOptions = (
  options?: PayloadPluginOptions
): NormalizedOptions => ({
  generateTargetName: options?.generateTargetName ?? 'gen',
  payloadTargetName: options?.payloadTargetName ?? 'payload',
  payloadGraphqlTargetName:
    options?.payloadGraphqlTargetName ?? 'payload-graphql'
});
