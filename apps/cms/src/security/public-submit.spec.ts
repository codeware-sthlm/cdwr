/** @jest-environment node */
import { getHumanCheckRateLimit } from '@codeware/app-cms/data-access';
import { getEnv } from '@codeware/app-cms/feature/env-loader';
import { guardSubmit } from '@codeware/shared/util/human-check';
import { NextRequest } from 'next/server';
import { getPayload } from 'payload';

import { refuseUnlessHuman } from './public-submit';

jest.mock('@codeware/app-cms/data-access', () => ({
  HUMAN_CHECK_RATE_LIMIT_DEFAULT: 60,
  getHumanCheckRateLimit: jest.fn()
}));
jest.mock('@codeware/app-cms/feature/env-loader', () => ({
  getEnv: jest.fn()
}));
jest.mock('@codeware/shared/util/human-check', () => ({
  guardSubmit: jest.fn(),
  guardHeaders: jest.fn(() => ({}))
}));
jest.mock('payload', () => ({
  getPayload: jest.fn()
}));
jest.mock('../payload.config', () => ({
  __esModule: true,
  default: Promise.resolve({})
}));

const request = () => new NextRequest('http://localhost/api/anything');

describe('refuseUnlessHuman rate limit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getEnv).mockReturnValue({
      APP_MODE: { type: 'tenant' }
    } as unknown as ReturnType<typeof getEnv>);
    jest.mocked(guardSubmit).mockResolvedValue({ ok: true });
    jest.mocked(getPayload).mockResolvedValue({} as never);
    jest.mocked(getHumanCheckRateLimit).mockResolvedValue(250);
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
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => 0);
    jest.mocked(getPayload).mockRejectedValue(new Error('no database'));

    await refuseUnlessHuman(request(), 'tour-signup', undefined);

    expect(guardSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ rateLimit: { limit: 60 } })
    );
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
