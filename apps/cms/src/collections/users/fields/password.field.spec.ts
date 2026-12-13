import { readFileSync } from 'fs';
import { join, resolve } from 'path';

import type { FieldAccess, TextField } from 'payload';

import { demoLoginLocked } from '../access/demo-login-locked';

import { passwordField } from './password.field';

type Args = Parameters<FieldAccess>[0];

describe('passwordField', () => {
  const field = passwordField() as TextField;

  it('is virtual, so no password is ever stored or read from it', () => {
    expect(field.virtual).toBe(true);
  });

  it('allows read, so its permission entry survives sanitizing', () => {
    expect(field.access?.read?.({} as Args)).toBe(true);
  });

  it('leaves update to the demo login lock', () => {
    expect(field.access?.update).toBe(demoLoginLocked);
  });
});

// Read off disk: what the field relies on in Payload's own code, so a bump
// that changes it fails here instead of showing the button again
const nodeModules = join(
  resolve(__dirname, '../../../../../..'),
  'node_modules'
);
const source = (file: string) => readFileSync(join(nodeModules, file), 'utf8');

describe("payload's Auth view reads the password permission", () => {
  const auth = source('@payloadcms/ui/dist/views/Edit/Auth/index.js');

  it('looks for a password entry in the field permissions', () => {
    expect(auth).toContain('"password" in docPermissions.fields');
  });

  it('shows "Change password" from that entry\'s update', () => {
    expect(auth).toContain(
      'passwordPermissions === "object" && passwordPermissions.update'
    );
  });
});
