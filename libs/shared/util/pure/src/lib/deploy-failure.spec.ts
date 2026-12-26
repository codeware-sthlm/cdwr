import { describe, expect, it } from 'vitest';

import {
  DEPLOY_ERROR_LINE_MAX,
  deployErrorLine,
  deployFailureClass
} from './deploy-failure';

describe('deployFailureClass', () => {
  it.each([
    [
      'a broken stream from the machines API',
      'stream error: stream ID 5; INTERNAL_ERROR; received from peer on GET /v1/apps/cdwr-cms-ks-vininfo/machines'
    ],
    ['a 502 from the API', 'Error: failed to list machines: 502 Bad Gateway'],
    ['a 503 status', 'request failed with status code 503'],
    ['a reset connection', 'read tcp 10.0.0.1:443: ECONNRESET'],
    ['a timeout', 'Error: timeout reached waiting for machine to be started']
  ])('takes %s as transient', (_, error) => {
    expect(deployFailureClass(error)).toBe('transient');
  });

  it.each([
    [
      'a build error',
      'Error: failed to fetch an image or build from source: error building: exit code 1'
    ],
    [
      'a failed health probe, even one that timed out',
      'Deployed, but the health probe failed: no answer within 60s (timeout)'
    ],
    [
      'a missing secret',
      'Secret DATABASE_URL could not be read from /tenants/moon/apps/cms'
    ],
    ['a tenant skipped after its host', 'Skipped: host deployment failed'],
    ['a 404 from the API', 'Error: app not found (status 404)']
  ])('takes %s as needs-fix', (_, error) => {
    expect(deployFailureClass(error)).toBe('needs-fix');
  });
});

describe('deployErrorLine', () => {
  it('keeps the last Error line', () => {
    expect(
      deployErrorLine(
        'Command failed: flyctl deploy\n==> Building\nError: first\nmore\nError: the cause\nhint\n'
      )
    ).toBe('Error: the cause');
  });

  it('keeps the last non-blank line without an Error line', () => {
    expect(deployErrorLine('one\n  two  \n\n')).toBe('two');
  });

  it('cuts a long line', () => {
    const line = deployErrorLine(`Error: ${'x'.repeat(400)}`);
    expect(line).toHaveLength(DEPLOY_ERROR_LINE_MAX);
    expect(line.endsWith('…')).toBe(true);
  });

  it('gives an empty line for an empty error', () => {
    expect(deployErrorLine('')).toBe('');
  });
});
