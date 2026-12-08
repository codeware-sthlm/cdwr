import type {
  Tenant,
  TenantRuntimeConfig
} from '@codeware/shared/util/payload-types';
import { describe, expect, it } from 'vitest';

import { isShowcase } from './is-showcase';

const config = (showcase?: boolean | null) =>
  ({ tenant: { showcase } as Tenant }) as TenantRuntimeConfig;

describe('isShowcase', () => {
  it('is true only for a tenant flagged as a showcase', () => {
    expect(isShowcase(config(true))).toBe(true);
    expect(isShowcase(config(false))).toBe(false);
    expect(isShowcase(config(null))).toBe(false);
    expect(isShowcase(config())).toBe(false);
  });

  it('is false without a tenant', () => {
    expect(isShowcase(null)).toBe(false);
  });
});
