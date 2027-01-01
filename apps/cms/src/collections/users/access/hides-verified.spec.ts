import { readFileSync } from 'fs';
import { join, resolve } from 'path';

import type { User } from '@codeware/shared/util/payload-types';
import { vi } from 'vitest';

import { hidesVerified } from './hides-verified';

// ESM-only, and not what is under test
vi.mock('@payloadcms/plugin-multi-tenant/utilities', () => ({
  getTenantFromCookie: vi.fn()
}));

const withRole = (role: User['role']): User => ({
  id: 1,
  name: 'A',
  collection: 'users',
  email: 'a@example.com',
  role,
  tenants: [],
  createdAt: '',
  updatedAt: ''
});

describe('hidesVerified', () => {
  it('keeps the checkbox for a system user', () => {
    expect(hidesVerified(withRole('system-user'))).toBe(false);
  });

  it('hides it from an ordinary user', () => {
    expect(hidesVerified(withRole('user'))).toBe(true);
  });

  it.each([null, undefined])('hides it when there is no user (%s)', (user) => {
    expect(hidesVerified(user)).toBe(true);
  });
});

// Read off disk: what the lock relies on in Payload's own code, so a bump
// that changes it fails here instead of showing the checkbox again
const source = (file: string) =>
  readFileSync(
    join(resolve(__dirname, '../../../../../..'), 'node_modules', file),
    'utf8'
  );

describe("payload's Auth view renders the Verified checkbox the lock hides", () => {
  const auth = source('@payloadcms/ui/dist/views/Edit/Auth/index.js');
  const checkbox = source('@payloadcms/ui/dist/fields/Checkbox/index.js');

  it('wraps the block in .auth-fields', () => {
    expect(auth).toContain("const baseClass = 'auth-fields'");
  });

  it('renders the checkbox as a direct child of that block', () => {
    expect(auth).toContain('name: "_verified"');
    expect(auth).toContain('_jsx(CheckboxField');
  });

  it('classes a checkbox as .field-type.checkbox', () => {
    expect(checkbox).toContain("const baseClass = 'checkbox'");
    expect(checkbox).toContain('[fieldBaseClass, baseClass,');
  });
});
