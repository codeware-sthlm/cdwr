/** @jest-environment node */
import { resetHumanCheckRateLimitCache } from '@codeware/app-cms/data-access';

import { resetHumanCheckRateLimit } from './reset-human-check-rate-limit';

jest.mock('@codeware/app-cms/data-access', () => ({
  resetHumanCheckRateLimitCache: jest.fn()
}));

describe('resetHumanCheckRateLimit', () => {
  it('forgets the cached limit and returns the doc', async () => {
    const doc = { humanCheckRateLimit: 100 };

    const result = await resetHumanCheckRateLimit({
      doc
    } as unknown as Parameters<typeof resetHumanCheckRateLimit>[0]);

    expect(resetHumanCheckRateLimitCache).toHaveBeenCalledTimes(1);
    expect(result).toBe(doc);
  });
});
