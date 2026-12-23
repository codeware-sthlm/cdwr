import type { SanitizedConfig } from 'payload';

/** What domain adoption set, shared by every config copy */
type AdoptedDomains = {
  serverURL?: string;
  cors: string[];
  csrf: string[];
  /** Bumped on every record, so merged lists can be reused between reads */
  version: number;
};

/**
 * Next can load `payload.config.ts` more than once, so adoption may write a
 * config copy the admin never reads. The record lives on `globalThis`, which
 * every copy shares, and each copy follows it.
 */
const KEY = Symbol.for('codeware.cms.adoptedDomains');

const store = (): { [KEY]?: AdoptedDomains } =>
  globalThis as { [KEY]?: AdoptedDomains };

const union = (...lists: string[][]): string[] => [...new Set(lists.flat())];

/**
 * Remember what adoption applied. Merges into an earlier record: a given
 * `serverURL` replaces, origins are unioned.
 */
export const recordAdoptedDomains = (
  adopted: Omit<AdoptedDomains, 'version'>
): void => {
  const held = store();
  const current = held[KEY];

  held[KEY] = {
    serverURL: adopted.serverURL ?? current?.serverURL,
    cors: union(current?.cors ?? [], adopted.cors),
    csrf: union(current?.csrf ?? [], adopted.csrf),
    version: (current?.version ?? 0) + 1
  };
};

/** The `serverURL` adoption recorded, if any */
export const adoptedServerURL = (): string | undefined =>
  store()[KEY]?.serverURL;

/**
 * Merge a config's own list with the recorded one. The result keeps its
 * identity until the own list or the record changes.
 */
const mergedList = (
  pick: (adopted: AdoptedDomains) => string[]
): ((own: string[] | undefined) => string[] | undefined) => {
  let cache:
    | { own: string[] | undefined; version: number; merged: string[] }
    | undefined;

  return (own) => {
    const adopted = store()[KEY];
    if (!adopted) {
      return own;
    }

    if (cache && cache.own === own && cache.version === adopted.version) {
      return cache.merged;
    }

    const merged = union(own ?? [], pick(adopted));
    cache = { own, version: adopted.version, merged };
    return merged;
  };
};

const followed = new WeakSet<object>();

/**
 * Make a config read the recorded adoption for `serverURL`, `cors` and
 * `csrf`, whenever it is read and whichever copy it is. The config's own
 * values stay underneath: assigning replaces them, and a wildcard `cors`
 * stays as it is. Before adoption has recorded anything it reads as itself.
 */
export const followAdoptedDomains = <
  T extends Pick<SanitizedConfig, 'serverURL' | 'cors' | 'csrf'>
>(
  config: T
): T => {
  if (followed.has(config)) {
    return config;
  }
  followed.add(config);

  let serverURL = config.serverURL;
  let cors = config.cors;
  let csrf = config.csrf;
  const mergeCors = mergedList((adopted) => adopted.cors);
  const mergeCsrf = mergedList((adopted) => adopted.csrf);

  Object.defineProperty(config, 'serverURL', {
    enumerable: true,
    configurable: true,
    get: () => store()[KEY]?.serverURL ?? serverURL,
    set: (value: typeof serverURL) => {
      serverURL = value;
    }
  });

  Object.defineProperty(config, 'cors', {
    enumerable: true,
    configurable: true,
    // A wildcard already allows what was adopted
    get: () => (Array.isArray(cors) ? mergeCors(cors) : cors),
    set: (value: typeof cors) => {
      cors = value;
    }
  });

  Object.defineProperty(config, 'csrf', {
    enumerable: true,
    configurable: true,
    get: () => mergeCsrf(csrf),
    set: (value: typeof csrf) => {
      csrf = value;
    }
  });

  return config;
};
