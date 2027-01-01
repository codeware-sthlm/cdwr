// @vitest-environment node
import { getHumanCheckRateLimit } from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { guardSubmit } from '@codeware/shared/util/human-check';
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';
import { vi } from 'vitest';

import { refuseUnlessHuman } from './public-submit';

vi.mock('@codeware/app-cms/data-access', () => ({
  HUMAN_CHECK_RATE_LIMIT_DEFAULT: 60,
  getHumanCheckRateLimit: vi.fn()
}));
vi.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: vi.fn()
}));
vi.mock('@codeware/shared/util/human-check', () => ({
  guardSubmit: vi.fn(),
  guardHeaders: vi.fn(() => ({}))
}));
vi.mock('payload', () => ({
  getPayload: vi.fn()
}));
vi.mock('../payload.config', () => ({
  __esModule: true,
  default: Promise.resolve({})
}));

const request = () => new NextRequest('http://localhost/api/anything');

describe('refuseUnlessHuman rate limit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);
    vi.mocked(guardSubmit).mockResolvedValue({ ok: true });
    vi.mocked(getPayload).mockResolvedValue({} as never);
    vi.mocked(getHumanCheckRateLimit).mockResolvedValue(250);
  });

  it('uses the platform settings limit by default', async () => {
    await refuseUnlessHuman(request(), 'tour-signup', undefined);

    expect(guardSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ rateLimit: { limit: 250 } })
    );
  });

  it('lets a scope override the limit without reading it', async () => {
    await refuseUnlessHuman(request(), 'signup', undefined, { limit: 5 });

    expect(guardSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ rateLimit: { limit: 5 }, scope: 'signup' })
    );
    expect(getPayload).not.toHaveBeenCalled();
    expect(getHumanCheckRateLimit).not.toHaveBeenCalled();
  });

  it('counts against 60 when Payload cannot start', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => 0);
    vi.mocked(getPayload).mockRejectedValue(new Error('no database'));

    await refuseUnlessHuman(request(), 'tour-signup', undefined);

    expect(guardSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ rateLimit: { limit: 60 } })
    );
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
