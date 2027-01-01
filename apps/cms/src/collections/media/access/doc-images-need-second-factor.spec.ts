// @vitest-environment node
import type { Access, AccessArgs } from 'payload';
import { vi } from 'vitest';

import { docImagesNeedSecondFactor } from './doc-images-need-second-factor';

// The misc barrel reaches this ESM-only module, which the specs cannot load
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn(),
  getTenantListFilter: vi.fn()
}));

const notDocImage = { filename: { not_like: 'docs-' } };
const scoped = { tenant: { in: [7] } };

const moonMember = (session: object) => ({
  id: 3,
  role: 'user',
  tenants: [{ tenant: 7, role: 'reader' }],
  ...session
});

const read = (
  inner: Awaited<ReturnType<Access>>,
  user: unknown,
  filename?: string
) =>
  docImagesNeedSecondFactor(() => inner)({
    req: { user },
    ...(filename ? { isReadingStaticFile: true, data: { filename } } : {})
  } as unknown as AccessArgs);

describe('docImagesNeedSecondFactor', () => {
  it('keeps doc images from a member signed in with a password only', async () => {
    await expect(
      read(scoped, moonMember({ _strategy: 'local-jwt' }))
    ).resolves.toEqual({ and: [scoped, notDocImage] });
  });

  it('keeps doc images from a tenant key', async () => {
    await expect(
      read(true, { id: 7, collection: 'tenants', slug: 'moon' })
    ).resolves.toEqual(notDocImage);
  });

  it('gives a member past the code every image in scope', async () => {
    await expect(
      read(scoped, moonMember({ _strategy: 'totp', hasTotp: true }))
    ).resolves.toEqual(scoped);
  });

  it('leaves a visitor to the external check for other files', async () => {
    await expect(read(true, null, 'hero.png')).resolves.toBe(true);
    await expect(read(false, null, 'hero.png')).resolves.toBe(false);
  });

  it('never serves a visitor a doc image, even one left external', async () => {
    await expect(read(true, null, 'docs-1a2b3c4d-map.svg')).resolves.toBe(
      false
    );
  });

  it('never widens a refusal', async () => {
    await expect(
      read(false, moonMember({ _strategy: 'local-jwt' }))
    ).resolves.toBe(false);
  });
});
