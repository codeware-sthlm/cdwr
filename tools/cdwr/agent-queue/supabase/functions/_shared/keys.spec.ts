import { hostKeys, keyHeaders, serviceKey } from './keys';

const envOf =
  (vars: Record<string, string>) =>
  (name: string): string | undefined =>
    vars[name];

describe('serviceKey', () => {
  it('prefers the default entry of SUPABASE_SECRET_KEYS', () => {
    const env = envOf({
      SUPABASE_SECRET_KEYS: '{"default":"sb_secret_new","other":"sb_secret_x"}',
      SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy'
    });
    expect(serviceKey(env)).toBe('sb_secret_new');
  });

  it('falls back to the legacy key when there is no secret keys entry', () => {
    expect(
      serviceKey(
        envOf({
          SUPABASE_SECRET_KEYS: '{"other":"sb_secret_x"}',
          SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy'
        })
      )
    ).toBe('eyJlegacy');
    expect(serviceKey(envOf({ SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy' }))).toBe(
      'eyJlegacy'
    );
  });

  it.each(['not json', 'null', '[]', '{"default":5}', ''])(
    'ignores SUPABASE_SECRET_KEYS %j',
    (raw) => {
      const env = envOf({
        SUPABASE_SECRET_KEYS: raw,
        SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy'
      });
      expect(serviceKey(env)).toBe('eyJlegacy');
    }
  );

  it('is undefined when neither is set', () => {
    expect(serviceKey(envOf({}))).toBeUndefined();
  });
});

describe('hostKeys', () => {
  it('takes default, every host key and the legacy key', () => {
    const env = envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({
        default: 'sb_secret_default',
        agent_host_20261121_2240: 'sb_secret_nuc',
        mac_20261201_0900: 'sb_secret_mac'
      }),
      SUPABASE_SERVICE_ROLE_KEY: 'eyJlegacy'
    });
    expect(hostKeys(env)).toEqual([
      'sb_secret_default',
      'sb_secret_nuc',
      'sb_secret_mac',
      'eyJlegacy'
    ]);
  });

  // A key made for any other integration never proves a host
  it('leaves out a key not named default or as a host key', () => {
    const env = envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({
        default: 'sb_secret_default',
        backup: 'sb_secret_backup',
        'agent-host': 'sb_secret_dashed',
        agent_host_2026: 'sb_secret_short'
      })
    });
    expect(hostKeys(env)).toEqual(['sb_secret_default']);
  });

  it('skips empty and non-string entries', () => {
    const env = envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({
        default: '',
        a_20261121_2240: 7,
        b_20261121_2240: null,
        c_20261121_2240: 'sb_secret_c'
      })
    });
    expect(hostKeys(env)).toEqual(['sb_secret_c']);
  });

  it('falls back to the legacy key on bad JSON or a non-object', () => {
    expect(
      hostKeys(
        envOf({
          SUPABASE_SECRET_KEYS: 'not json',
          SUPABASE_SERVICE_ROLE_KEY: 'eyJx'
        })
      )
    ).toEqual(['eyJx']);
    expect(
      hostKeys(envOf({ SUPABASE_SECRET_KEYS: '["sb_secret_a"]' }))
    ).toEqual([]);
  });

  it('is empty without any key', () => {
    expect(hostKeys(envOf({}))).toEqual([]);
  });
});

describe('keyHeaders', () => {
  it('sends a legacy JWT key as apikey and Bearer', () => {
    expect(keyHeaders('eyJabc')).toEqual({
      apikey: 'eyJabc',
      Authorization: 'Bearer eyJabc'
    });
  });

  it('sends an sb_secret_ key as apikey alone', () => {
    expect(keyHeaders('sb_secret_x')).toEqual({ apikey: 'sb_secret_x' });
  });
});
