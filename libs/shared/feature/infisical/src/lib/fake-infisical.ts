import type { InfisicalSDK } from '@infisical/sdk';
import { vi } from 'vitest';

// A spec's stand-in Infisical SDK. The SDK exports no client types, so they are read from its
// methods: a stub passed as an object literal fails to compile when the SDK renames or drops the
// method. Login and the access token are stubbed; a client left out answers nothing, so a call
// the spec didn't expect fails as `undefined is not a function`.

type AuthClient = ReturnType<InfisicalSDK['auth']>;
type SecretsClient = ReturnType<InfisicalSDK['secrets']>;
type FoldersClient = ReturnType<InfisicalSDK['folders']>;

export type FakeInfisicalStubs = {
  auth?: Partial<Pick<AuthClient, 'getAccessToken' | 'accessToken'>> & {
    universalAuth?: Partial<AuthClient['universalAuth']>;
  };
  secrets?: Partial<SecretsClient>;
  folders?: Partial<FoldersClient>;
};

/**
 * An `InfisicalSDK` whose clients are the given stubs, the same object on every call
 */
export const fakeInfisical = ({
  auth = {},
  secrets = {},
  folders = {}
}: FakeInfisicalStubs = {}): InfisicalSDK => {
  const authClient = {
    getAccessToken: () => 'token-1',
    accessToken: vi.fn(),
    ...auth,
    universalAuth: {
      login: vi.fn().mockResolvedValue({}),
      ...auth.universalAuth
    }
  };

  return {
    auth: () => authClient,
    secrets: () => secrets,
    folders: () => folders
  } as unknown as InfisicalSDK;
};
