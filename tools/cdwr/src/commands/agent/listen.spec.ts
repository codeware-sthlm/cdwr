import { resolve } from 'node:path';

import type { Context } from '../../cli/context';
import { CliError } from '../../cli/errors';

import type { QueuePaths } from './agent.logic';

vi.mock('../../cli/preflight', () => ({ preflight: vi.fn() }));

const requireHost = vi.fn();
vi.mock('../../services/agent-queue', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../services/agent-queue')>();
  return {
    ...actual,
    requireHost: (...args: unknown[]) => requireHost(...args),
    paths: () => ({ home: '/queue/home' }) as QueuePaths
  };
});

const env = {
  AGENT_SUPABASE_URL: 'https://example.supabase.co',
  AGENT_SUPABASE_ANON_KEY: 'anon'
};

async function plan(
  envVars: Record<string, string>,
  stateFile = '',
  chat = false
) {
  const command = (await import('./listen')).default;
  return command.plan({ env: envVars } as unknown as Context, {
    notifyPid: 42,
    stateFile,
    chat
  });
}

describe('agent listen plan', () => {
  beforeEach(() => requireHost.mockReset());

  it('defaults the state file to listener.json in the queue home', async () => {
    const result = await plan(env);
    expect(result.data.stateFile).toBe('/queue/home/listener.json');
  });

  it('uses the given state file, resolved', async () => {
    const result = await plan(env, '/some/where/state.json');
    expect(result.data.stateFile).toBe('/some/where/state.json');
    const relative = await plan(env, 'state.json');
    expect(relative.data.stateFile).toBe(resolve('state.json'));
  });

  it('fails without the publishable key', async () => {
    await expect(
      plan({ AGENT_SUPABASE_URL: env.AGENT_SUPABASE_URL })
    ).rejects.toThrow(new CliError('AGENT_SUPABASE_ANON_KEY is not set'));
  });

  it('runs in the container and under launchd', async () => {
    await plan(env);
    expect(requireHost).toHaveBeenCalledWith(
      ['container', 'launchd'],
      expect.anything()
    );
  });

  it('has no chat step and no chat script without --chat', async () => {
    const result = await plan(env);
    expect(result.data.chatScript).toBeNull();
    expect(result.steps).toHaveLength(1);
    expect(requireHost).toHaveBeenCalledTimes(1);
  });

  it('with --chat adds the step and the chat script in the queue home, container only', async () => {
    const result = await plan(env, '', true);
    expect(result.data.chatScript).toBe('/queue/home/chat.sh');
    expect(result.steps).toHaveLength(2);
    expect(requireHost).toHaveBeenCalledWith(['container'], expect.anything());
  });

  it('refuses --chat on a launchd host', async () => {
    const refusal = new CliError('not here');
    // The first check allows launchd; the container-only check for --chat refuses it
    requireHost.mockReturnValueOnce(undefined).mockImplementationOnce(() => {
      throw refusal;
    });
    await expect(plan(env, '', true)).rejects.toThrow(refusal);
    expect(requireHost).toHaveBeenLastCalledWith(
      ['container'],
      expect.anything()
    );
  });
});

// apply needs a live Realtime channel, so the chat subscription and the spawn are not exercised here
