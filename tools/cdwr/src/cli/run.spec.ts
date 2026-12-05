import { type Answer, fakeUi } from '../testing/fake-ui';

import { type Danger, defineCommand } from './command';
import { EXIT } from './errors';
import type { HistoryEntry } from './history';
import { input } from './inputs';
import { memoryPrefs } from './prefs';
import { runCommand } from './run';

const command = (danger: Danger, applied: string[] = [], planDanger?: Danger) =>
  defineCommand({
    summary: 'Test command',
    description: 'Test command',
    danger,
    inputs: {
      environment: input.enum(['preview', 'production'], {
        prompt: 'Which environment?',
        description: 'Test input',
        short: 'a'
      }),
      note: input.string({
        prompt: 'Note?',
        description: 'Test input',
        short: 'b',
        default: ''
      })
    },
    plan: async (_ctx, inputs) => ({
      steps: ['Do the thing'],
      target: { environment: inputs.environment, name: 'demo' },
      danger: planDanger,
      data: { env: inputs.environment }
    }),
    apply: async (_ctx, data) => {
      applied.push(data.env);
      return { summary: `Did it on ${data.env}` };
    }
  });

const run = (
  danger: Danger,
  argv: string[],
  answers: Answer[] = [],
  interactive = true,
  planDanger?: Danger
) => {
  const applied: string[] = [];
  const history: HistoryEntry[] = [];
  const stdout: string[] = [];
  const ui = fakeUi(answers, interactive);
  const exit = runCommand({
    name: 'test run',
    command: command(danger, applied, planDanger),
    argv,
    root: '/repo',
    env: {},
    prefs: memoryPrefs(),
    interactive,
    ui,
    history: (entry) => history.push(entry),
    stdout: (text) => stdout.push(text)
  });
  return { exit, applied, history, stdout, ui };
};

describe('runCommand', () => {
  it('applies a read command without confirming and records no history', async () => {
    const r = run('read', ['--environment', 'production']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.applied).toEqual(['production']);
    expect(r.ui.asked).toEqual([]);
    expect(r.history).toEqual([]);
    expect(r.ui.printed.outro[0]).toContain('Did it on production');
  });

  it('confirms a mutating command wherever it runs', async () => {
    // It prints a plan first, and a plan reads as a question — applying one
    // unasked in development surprised someone into writing a site
    const preview = run('mutate', ['--environment', 'preview', '-i'], [true]);
    expect(await preview.exit).toBe(EXIT.ok);
    expect(preview.ui.asked).toEqual(['Continue?']);

    const production = run(
      'mutate',
      ['--environment', 'production', '-i'],
      [true]
    );
    expect(await production.exit).toBe(EXIT.ok);
    expect(production.ui.asked).toEqual(['Continue on production?']);
  });

  it('applies nothing when a mutating command is declined', async () => {
    const r = run('mutate', ['--environment', 'preview', '-i'], [false]);
    expect(await r.exit).toBe(EXIT.cancelled);
    expect(r.applied).toEqual([]);
  });

  it('asks for the typed name before a destructive production change', async () => {
    const wrong = run(
      'destructive',
      ['--environment', 'production', '-i'],
      ['nope']
    );
    expect(await wrong.exit).toBe(EXIT.cancelled);
    expect(wrong.applied).toEqual([]);

    const right = run(
      'destructive',
      ['--environment', 'production', '-i'],
      ['demo']
    );
    expect(await right.exit).toBe(EXIT.ok);
    expect(right.ui.asked[0]).toContain('Type');
    expect(right.applied).toEqual(['production']);
  });

  it('confirms destructive changes elsewhere with a plain question', async () => {
    const r = run('destructive', ['--environment', 'preview', '-i'], [false]);
    expect(await r.exit).toBe(EXIT.cancelled);
    expect(r.ui.asked).toEqual(['This cannot be undone. Continue?']);
  });

  it('lets a plan raise a mutating command to destructive', async () => {
    const production = run(
      'mutate',
      ['--environment', 'production', '-i'],
      ['demo'],
      true,
      'destructive'
    );
    expect(await production.exit).toBe(EXIT.ok);
    expect(production.ui.asked[0]).toContain('Type');

    const preview = run(
      'mutate',
      ['--environment', 'preview', '-i'],
      [true],
      true,
      'destructive'
    );
    expect(await preview.exit).toBe(EXIT.ok);
    expect(preview.ui.asked).toEqual(['This cannot be undone. Continue?']);
  });

  it('never lets a plan lower the danger its command declares', async () => {
    const r = run(
      'destructive',
      ['--environment', 'production', '-i'],
      ['demo'],
      true,
      'mutate'
    );
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.ui.asked[0]).toContain('Type');
  });

  it('skips every confirmation with --yes', async () => {
    const r = run('destructive', ['--environment', 'production', '--yes']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.ui.asked).toEqual([]);
  });

  it('refuses to confirm without a terminal unless --yes is given', async () => {
    const r = run('destructive', ['--environment', 'preview'], [], false);
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.applied).toEqual([]);
  });

  it('never prompts for a confirmation once arguments are given', async () => {
    const r = run('destructive', ['--environment', 'preview'], [true]);
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.ui.asked).toEqual([]);
  });

  it('still prompts for a missing input with only global flags', async () => {
    const dry = run('read', ['--dry-run'], ['preview']);
    expect(await dry.exit).toBe(EXIT.ok);
    expect(dry.ui.asked).toEqual(['Which environment?']);
    const verbose = run('read', ['--verbose'], ['preview']);
    expect(await verbose.exit).toBe(EXIT.ok);
    expect(verbose.ui.asked).toEqual(['Which environment?']);
  });

  it('prompts again with --interactive', async () => {
    const r = run('destructive', ['--environment', 'preview', '-i'], [true]);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.ui.asked).not.toEqual([]);
  });

  it('never prompts under --json, even with --interactive', async () => {
    const r = run(
      'destructive',
      ['--environment', 'preview', '-i', '-j'],
      [true]
    );
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.ui.asked).toEqual([]);
  });

  it('stops after the plan with --dry-run', async () => {
    const r = run('destructive', ['--environment', 'production', '--dry-run']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.applied).toEqual([]);
    expect(r.ui.printed.note[0]).toContain('Do the thing');
    expect(r.history).toEqual([]);
  });

  it('records history for anything that changes something', async () => {
    const r = run(
      'mutate',
      ['--environment', 'preview', '--note', 'hi', '-i'],
      [true]
    );
    await r.exit;
    expect(r.history).toHaveLength(1);
    expect(r.history[0]).toMatchObject({
      command: 'test run',
      inputs: { environment: 'preview', note: 'hi' },
      target: { environment: 'preview', name: 'demo' },
      outcome: 'done'
    });
  });

  it('keeps a command with history: false out of the history, applied or failed', async () => {
    for (const fail of [false, true]) {
      const history: HistoryEntry[] = [];
      const exit = await runCommand({
        name: 'test quiet',
        command: defineCommand({
          summary: 'Quiet',
          description: 'Quiet',
          danger: 'mutate',
          history: false,
          inputs: {},
          plan: async () => ({ steps: ['x'], data: {} }),
          apply: async () => {
            if (fail) throw new Error('boom');
            return { summary: 'done' };
          }
        }),
        argv: ['--yes'],
        root: '/repo',
        env: {},
        prefs: memoryPrefs(),
        interactive: false,
        ui: fakeUi([], false),
        history: (entry) => history.push(entry),
        stdout: () => undefined
      });
      expect(exit).toBe(fail ? EXIT.failed : EXIT.ok);
      expect(history).toEqual([]);
    }
  });

  it('prints one JSON document with --json', async () => {
    const r = run('read', ['--environment', 'preview', '--json'], [], false);
    expect(await r.exit).toBe(EXIT.ok);
    expect(JSON.parse(r.stdout[0] ?? '')).toEqual({
      ok: true,
      command: 'test run',
      plan: {
        steps: [{ label: 'Do the thing' }],
        target: { environment: 'preview', name: 'demo' }
      },
      result: { summary: 'Did it on preview' }
    });
  });

  it('puts the plan json in a --dry-run --json document, and omits the key without one', async () => {
    const dry = async (json?: unknown) => {
      const stdout: string[] = [];
      const exit = await runCommand({
        name: 'test dry',
        command: defineCommand({
          summary: 'Dry',
          description: 'Dry',
          danger: 'mutate',
          inputs: {},
          plan: async () => ({ steps: ['x'], json, data: {} }),
          apply: async () => ({ summary: 'done' })
        }),
        argv: ['--dry-run', '--json'],
        root: '/repo',
        env: {},
        prefs: memoryPrefs(),
        interactive: false,
        ui: fakeUi([], false),
        history: () => undefined,
        stdout: (text) => stdout.push(text)
      });
      expect(exit).toBe(EXIT.ok);
      return JSON.parse(stdout[0] ?? '');
    };

    expect((await dry({ machines: [{ id: 'm1' }] })).plan).toEqual({
      steps: [{ label: 'x' }],
      json: { machines: [{ id: 'm1' }] }
    });
    expect(await dry()).toEqual({
      ok: true,
      command: 'test dry',
      dryRun: true,
      plan: { steps: [{ label: 'x' }] }
    });
  });

  it('reports a usage error as JSON too', async () => {
    const r = run('read', ['--json'], [], false);
    expect(await r.exit).toBe(EXIT.usage);
    expect(JSON.parse(r.stdout[0] ?? '')).toMatchObject({
      ok: false,
      error: { message: 'Missing --environment', exitCode: 2 }
    });
  });

  it('prints help and stops', async () => {
    const r = run('read', ['--help']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.stdout[0]).toContain('cdwr test run');
    expect(r.stdout[0]).toContain('--environment <preview|production>');
  });

  it('ends after the plan when there is nothing to do', async () => {
    const stdout: string[] = [];
    const exit = await runCommand({
      name: 'noop',
      command: defineCommand({
        summary: '',
        description: 'Test command',
        danger: 'mutate',
        inputs: {},
        plan: async () => ({ steps: [], nothing: 'Already done', data: null }),
        apply: async () => {
          throw new Error('must not run');
        }
      }),
      argv: ['--yes', '--json'],
      root: '/repo',
      env: {},
      prefs: memoryPrefs(),
      interactive: false,
      ui: fakeUi([], false),
      history: () => undefined,
      stdout: (t) => stdout.push(t)
    });
    expect(exit).toBe(EXIT.ok);
    expect(JSON.parse(stdout[0] ?? '')).toEqual({
      ok: true,
      command: 'noop',
      nothing: 'Already done'
    });
  });
});

describe('runCommand stops before the plan', () => {
  const stopCommand = (
    danger: Danger,
    plan: () => void,
    applied: string[],
    options: { confirm?: 'production'; planDanger?: Danger } = {}
  ) =>
    defineCommand({
      summary: 'Test command',
      description: 'Test command',
      danger,
      confirm: options.confirm,
      inputs: {
        environment: input.enum(['preview', 'production'], {
          prompt: 'Which environment?',
          description: 'Test input',
          short: 'a'
        })
      },
      plan: async (_ctx, inputs) => {
        plan();
        return {
          steps: ['Do the thing'],
          target: { environment: inputs.environment, name: 'demo' },
          danger: options.planDanger,
          data: { env: inputs.environment }
        };
      },
      apply: async (_ctx, data) => {
        applied.push(data.env);
        return { summary: `Did it on ${data.env}` };
      }
    });

  const runStop = (
    danger: Danger,
    argv: string[],
    options: {
      confirm?: 'production';
      planDanger?: Danger;
      answers?: Answer[];
      interactive?: boolean;
    } = {}
  ) => {
    const interactive = options.interactive ?? false;
    const plan = vi.fn();
    const applied: string[] = [];
    const ui = fakeUi(options.answers ?? [], interactive);
    const exit = runCommand({
      name: 'test stop',
      command: stopCommand(danger, plan, applied, options),
      argv,
      root: '/repo',
      env: {},
      prefs: memoryPrefs(),
      interactive,
      ui,
      history: () => undefined,
      stdout: () => undefined
    });
    return { exit, plan, applied, ui };
  };

  it('stops a mutating command run without a terminal and without --yes', async () => {
    const r = runStop('mutate', ['--environment', 'preview']);
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.plan).not.toHaveBeenCalled();
    expect(r.applied).toEqual([]);
  });

  it('stops a mutating command given arguments on a terminal without -i', async () => {
    const r = runStop('mutate', ['--environment', 'preview'], {
      interactive: true,
      answers: [true]
    });
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.plan).not.toHaveBeenCalled();
    expect(r.ui.asked).toEqual([]);
  });

  it('stops a confirm: production command only for production', async () => {
    const production = runStop('mutate', ['--environment', 'production'], {
      confirm: 'production'
    });
    expect(await production.exit).toBe(EXIT.usage);
    expect(production.plan).not.toHaveBeenCalled();

    const preview = runStop('mutate', ['--environment', 'preview'], {
      confirm: 'production'
    });
    expect(await preview.exit).toBe(EXIT.ok);
    expect(preview.plan).toHaveBeenCalled();
    expect(preview.applied).toEqual(['preview']);
  });

  it('does not stop with --dry-run', async () => {
    const r = runStop('mutate', ['--environment', 'preview', '--dry-run']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.plan).toHaveBeenCalled();
    expect(r.applied).toEqual([]);
  });

  it('does not stop with --yes', async () => {
    const r = runStop('mutate', ['--environment', 'production', '--yes']);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.applied).toEqual(['production']);
  });

  it('does not stop with -i on a terminal', async () => {
    const r = runStop('mutate', ['--environment', 'preview', '-i'], {
      interactive: true,
      answers: [true]
    });
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.applied).toEqual(['preview']);
  });

  it('offers -i only where it can prompt', async () => {
    const terminal = run('mutate', ['--environment', 'preview']);
    expect(await terminal.exit).toBe(EXIT.usage);
    expect(terminal.ui.printed.info).toEqual([
      'Add -i to be asked here, or pass --yes to confirm it up front'
    ]);

    for (const interactive of [true, false]) {
      const json = run(
        'mutate',
        ['--environment', 'preview', '--json'],
        [],
        interactive
      );
      expect(await json.exit).toBe(EXIT.usage);
      expect(JSON.parse(json.stdout[0] ?? '')).toMatchObject({
        error: { hint: 'Pass --yes to confirm it up front' }
      });
    }
  });

  it('leaves danger a plan raises to the check after the plan', async () => {
    const r = runStop('read', ['--environment', 'preview'], {
      planDanger: 'mutate'
    });
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.plan).toHaveBeenCalled();
    expect(r.applied).toEqual([]);
  });
});

describe('runCommand with rest arguments', () => {
  const restCommand = (seen: string[][], rest?: true) =>
    defineCommand({
      summary: 'Test command',
      description: 'Test command',
      danger: 'read',
      rest,
      inputs: {},
      plan: async (ctx) => ({ steps: [], data: ctx.rest ?? [] }),
      apply: async (_ctx, data) => {
        seen.push(data);
        return { summary: 'Done' };
      }
    });

  const runRest = (argv: string[], rest?: true) => {
    const seen: string[][] = [];
    const stdout: string[] = [];
    const exit = runCommand({
      name: 'test rest',
      command: restCommand(seen, rest),
      argv,
      root: '/repo',
      env: {},
      prefs: memoryPrefs(),
      interactive: false,
      ui: fakeUi([], false),
      history: () => undefined,
      stdout: (text) => stdout.push(text)
    });
    return { exit, seen, stdout };
  };

  it('hands everything after -- to a rest command, global flags included', async () => {
    const r = runRest(['--', 'agent', 'status', '--dry-run', '--json'], true);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.seen).toEqual([['agent', 'status', '--dry-run', '--json']]);
  });

  it('keeps the global flags before -- for the command itself', async () => {
    const r = runRest(['--dry-run', '--', 'agent', 'pause'], true);
    expect(await r.exit).toBe(EXIT.ok);
    // A dry run stops after the plan
    expect(r.seen).toEqual([]);
  });

  it('refuses arguments after -- for a command without rest', async () => {
    const r = runRest(['--', 'agent', 'status']);
    expect(await r.exit).toBe(EXIT.usage);
    expect(r.seen).toEqual([]);
  });

  it('keeps its own plan and summary off stdout, which the rest command owns', async () => {
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    const stdout: string[] = [];
    try {
      const exit = await runCommand({
        name: 'test rest',
        command: defineCommand({
          summary: 'Test command',
          description: 'Test command',
          danger: 'read',
          rest: true,
          inputs: {},
          plan: async () => ({ steps: ['Run it remotely'], data: null }),
          apply: async () => ({ summary: 'Done', details: ['A detail'] })
        }),
        argv: ['--', 'agent', 'status', '--json'],
        root: '/repo',
        env: {},
        prefs: memoryPrefs(),
        interactive: false,
        history: () => undefined,
        stdout: (text) => stdout.push(text)
      });
      expect(exit).toBe(EXIT.ok);
      expect(stdout).toEqual([]);
      const written = stderr.mock.calls.map(([text]) => String(text)).join('');
      expect(written).toContain('Run it remotely');
      expect(written).toContain('A detail');
    } finally {
      stderr.mockRestore();
    }
  });

  it('shows the rest in the usage line', async () => {
    const r = runRest(['--help'], true);
    expect(await r.exit).toBe(EXIT.ok);
    expect(r.stdout[0]).toContain('[flags] [-- <args>]');
  });
});
