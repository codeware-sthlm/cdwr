/**
 * @jest-environment node
 */
import type { SanitizedConfig } from 'payload';

import {
  adoptedServerURL,
  followAdoptedDomains,
  recordAdoptedDomains
} from './adopted-domains';

type Target = Pick<SanitizedConfig, 'serverURL' | 'cors' | 'csrf'>;

const KEY = Symbol.for('codeware.cms.adoptedDomains');
const held = globalThis as { [KEY]?: unknown };

const target = (overrides: Partial<Target> = {}): Target => ({
  serverURL: 'https://cdwr-cms.fly.dev',
  cors: ['https://cdwr-cms.fly.dev'],
  csrf: ['https://cdwr-cms.fly.dev'],
  ...overrides
});

const record = () =>
  recordAdoptedDomains({
    serverURL: 'https://cms.example',
    cors: ['https://cms.example'],
    csrf: ['https://cms.example']
  });

describe('adopted domains', () => {
  afterEach(() => {
    delete held[KEY];
  });

  it('reads the recorded serverURL', () => {
    expect(adoptedServerURL()).toBeUndefined();
    recordAdoptedDomains({
      serverURL: 'https://cms.cdwr.io',
      cors: [],
      csrf: []
    });
    expect(adoptedServerURL()).toBe('https://cms.cdwr.io');
  });

  it('reads as itself before anything is recorded', () => {
    const config = followAdoptedDomains(target());

    expect(config.serverURL).toBe('https://cdwr-cms.fly.dev');
    expect(config.cors).toEqual(['https://cdwr-cms.fly.dev']);
    expect(config.csrf).toEqual(['https://cdwr-cms.fly.dev']);
  });

  it('reads serverURL, cors and csrf from the record, also when recorded later', () => {
    const config = followAdoptedDomains(target());
    record();

    expect(config.serverURL).toBe('https://cms.example');
    expect(config.cors).toEqual([
      'https://cdwr-cms.fly.dev',
      'https://cms.example'
    ]);
    expect(config.csrf).toEqual([
      'https://cdwr-cms.fly.dev',
      'https://cms.example'
    ]);
  });

  it('keeps serverURL when none was recorded', () => {
    recordAdoptedDomains({ cors: [], csrf: ['https://cms.example'] });
    const config = followAdoptedDomains(target());

    expect(config.serverURL).toBe('https://cdwr-cms.fly.dev');
  });

  it('leaves a wildcard cors alone', () => {
    record();
    const config = followAdoptedDomains(target({ cors: '*' }));

    expect(config.cors).toBe('*');
  });

  it('adopts csrf onto a config without one', () => {
    record();
    const config = followAdoptedDomains(target({ csrf: undefined }));

    expect(config.csrf).toEqual(['https://cms.example']);
  });

  it('lets a setter replace the own value', () => {
    record();
    const config = followAdoptedDomains(target());

    config.cors = ['https://other.example'];
    config.csrf = [];

    expect(config.cors).toEqual([
      'https://other.example',
      'https://cms.example'
    ]);
    expect(config.csrf).toEqual(['https://cms.example']);
  });

  it('keeps list identity between reads until something changes', () => {
    record();
    const config = followAdoptedDomains(target());

    const cors = config.cors;
    const csrf = config.csrf;
    expect(config.cors).toBe(cors);
    expect(config.csrf).toBe(csrf);

    recordAdoptedDomains({ cors: ['https://b.example'], csrf: [] });
    expect(config.cors).not.toBe(cors);
    expect(config.cors).toContain('https://b.example');

    const next = config.cors;
    config.cors = ['https://c.example'];
    expect(config.cors).not.toBe(next);
  });

  it('serves a second config the same record', () => {
    const first = followAdoptedDomains(target());
    const second = followAdoptedDomains(target());
    record();

    expect(second.serverURL).toBe(first.serverURL);
    expect(second.cors).toEqual(first.cors);
    expect(second.csrf).toEqual(first.csrf);
  });

  it('does not stack when followed twice', () => {
    record();
    const config = followAdoptedDomains(target());

    expect(followAdoptedDomains(config)).toBe(config);
    expect(config.csrf).toEqual([
      'https://cdwr-cms.fly.dev',
      'https://cms.example'
    ]);
  });

  it('merges records, the latest serverURL winning', () => {
    recordAdoptedDomains({
      serverURL: 'https://a.example',
      cors: ['https://a.example'],
      csrf: ['https://a.example']
    });
    recordAdoptedDomains({
      serverURL: 'https://b.example',
      cors: ['https://a.example', 'https://b.example'],
      csrf: ['https://b.example']
    });
    recordAdoptedDomains({ cors: [], csrf: [] });
    const config = followAdoptedDomains(target({ cors: [], csrf: [] }));

    expect(config.serverURL).toBe('https://b.example');
    expect(config.cors).toEqual(['https://a.example', 'https://b.example']);
    expect(config.csrf).toEqual(['https://a.example', 'https://b.example']);
  });
});
