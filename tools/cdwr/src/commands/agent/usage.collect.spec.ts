import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  type Transcript,
  chatSessionIds,
  findTranscripts,
  parentOf,
  readReplies,
  transcriptHomes
} from './usage.collect';

const BASE = '/work/codeware';
const PLANNER = '-work-codeware-agent';

const reply = (timestamp: string, id: string, gitBranch = 'HEAD') => ({
  type: 'assistant',
  timestamp,
  gitBranch,
  message: {
    id,
    model: 'claude-opus-5-5',
    usage: { input_tokens: 1, output_tokens: 1 }
  }
});

/** A reply that writes to a ticket, as a plan-only run does */
const writes = (
  timestamp: string,
  id: string,
  ticket: string,
  gitBranch = 'HEAD'
) => {
  const line = reply(timestamp, id, gitBranch);
  return {
    ...line,
    message: {
      ...line.message,
      content: [
        {
          type: 'tool_use',
          id: `toolu_${id}`,
          name: 'mcp__agent_linear__save_issue',
          input: { id: ticket }
        }
      ]
    }
  };
};

const marker = (timestamp: string, stdout: string) => ({
  type: 'user',
  timestamp,
  toolUseResult: { stdout, stderr: '' }
});

const jsonl = (lines: unknown[]) =>
  lines.map((l) => JSON.stringify(l)).join('\n');

describe('readReplies', () => {
  let projects: string;

  beforeEach(() => {
    projects = mkdtempSync(join(tmpdir(), 'usage-collect-'));
  });

  afterEach(() => {
    rmSync(projects, { recursive: true, force: true });
  });

  const write = (dirName: string, path: string, lines: unknown[]) => {
    const file = join(projects, dirName, path);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, jsonl(lines));
    return file;
  };

  const read = (transcripts: Transcript[]) =>
    readReplies(BASE, transcripts).records.map((r) => [r.id, r.role, r.ticket]);

  it('reads a queue session in the planner checkout as orchestrating, ticket by ticket', () => {
    const file = write(PLANNER, 's1.jsonl', [
      reply('2026-11-12T07:00:00.000Z', 'a'),
      marker('2026-11-12T07:00:01.000Z', 'registered work-queue session'),
      marker('2026-11-12T07:01:00.000Z', 'work-queue ticket COD-1'),
      reply('2026-11-12T07:02:00.000Z', 'b'),
      marker('2026-11-12T07:03:00.000Z', 'work-queue ticket -'),
      reply('2026-11-12T07:04:00.000Z', 'c'),
      marker('2026-11-12T07:05:00.000Z', 'work-queue ticket COD-2'),
      reply('2026-11-12T07:06:00.000Z', 'd')
    ]);
    expect(read([{ file, dirName: PLANNER, subagent: false }])).toEqual([
      ['a', 'orchestrating', 'unattributed'],
      ['b', 'orchestrating', 'COD-1'],
      ['c', 'orchestrating', 'unattributed'],
      ['d', 'orchestrating', 'COD-2']
    ]);
  });

  it("gives a subagent its parent's ticket at its first reply, as implementing", () => {
    write(PLANNER, 's1.jsonl', [
      marker('2026-11-12T07:00:00.000Z', 'registered work-queue session'),
      marker('2026-11-12T07:01:00.000Z', 'work-queue ticket COD-1'),
      marker('2026-11-12T07:10:00.000Z', 'work-queue ticket COD-2')
    ]);
    // Only the subagent is in the window: the parent is read for its markers
    const file = write(PLANNER, 's1/subagents/agent-x.jsonl', [
      reply('2026-11-12T07:05:00.000Z', 'a'),
      reply('2026-11-12T07:11:00.000Z', 'b')
    ]);
    expect(read([{ file, dirName: PLANNER, subagent: true }])).toEqual([
      ['a', 'implementing', 'COD-1'],
      ['b', 'implementing', 'COD-1']
    ]);
  });

  it('books a chat thread and its subagents as chat, ahead of the planner rule', () => {
    const parent = write(PLANNER, 'thread-1.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'a')
    ]);
    const sub = write(PLANNER, 'thread-1/subagents/agent-c.jsonl', [
      reply('2026-11-12T06:01:00.000Z', 'b')
    ]);
    const other = write(PLANNER, 'thread-2.jsonl', [
      reply('2026-11-12T06:02:00.000Z', 'c')
    ]);
    const transcripts: Transcript[] = [
      { file: parent, dirName: PLANNER, subagent: false },
      { file: sub, dirName: PLANNER, subagent: true },
      { file: other, dirName: PLANNER, subagent: false }
    ];
    expect(
      readReplies(BASE, transcripts, new Set(['thread-1'])).records.map((r) => [
        r.id,
        r.role
      ])
    ).toEqual([
      ['a', 'chat'],
      ['c', 'planning'],
      ['b', 'chat']
    ]);
  });

  it('skips a transcript it cannot read, and still reads the rest', () => {
    const locked = write(PLANNER, 'locked.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'x')
    ]);
    const open = write(PLANNER, 'open.jsonl', [
      reply('2026-11-12T06:01:00.000Z', 'y')
    ]);
    chmodSync(locked, 0o000);
    try {
      expect(
        read([
          { file: locked, dirName: PLANNER, subagent: false },
          { file: open, dirName: PLANNER, subagent: false }
        ]).map((r) => r[0])
      ).toEqual(['y']);
    } finally {
      chmodSync(locked, 0o644);
    }
  });

  it('books a plan-only run and its subagents on the ticket it wrote to, from its start', () => {
    const parent = write(PLANNER, 's2.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'a'),
      writes('2026-11-12T06:02:00.000Z', 'c', 'COD-928'),
      writes('2026-11-12T06:03:00.000Z', 'd', 'COD-5')
    ]);
    const sub = write(PLANNER, 's2/subagents/agent-y.jsonl', [
      reply('2026-11-12T06:01:00.000Z', 'b')
    ]);
    expect(
      read([
        { file: sub, dirName: PLANNER, subagent: true },
        { file: parent, dirName: PLANNER, subagent: false }
      ])
    ).toEqual([
      ['a', 'planning', 'COD-928'],
      ['c', 'planning', 'COD-928'],
      ['d', 'planning', 'COD-928'],
      ['b', 'planning', 'COD-928']
    ]);
  });

  it('books a plan-only run on the ticket whose uuid it wrote to, read earlier', () => {
    const uuid = '0a1b2c3d-1111-4222-8333-444455556666';
    const retrieve = reply('2026-11-12T06:01:00.000Z', 'b');
    const update = reply('2026-11-12T06:03:00.000Z', 'd');
    const parent = write(PLANNER, 's3.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'a'),
      {
        ...retrieve,
        message: {
          ...retrieve.message,
          content: [
            {
              type: 'tool_use',
              id: 'toolu_read',
              name: 'mcp__agent_linear__RetrieveEntities',
              input: { entities: [{ type: 'Issue', id: 'COD-77' }] }
            }
          ]
        }
      },
      {
        type: 'user',
        timestamp: '2026-11-12T06:02:00.000Z',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_read',
              content: [{ type: 'text', text: `{"id":"${uuid}","title":"x"}` }]
            }
          ]
        }
      },
      {
        ...update,
        message: {
          ...update.message,
          content: [
            {
              type: 'tool_use',
              id: 'toolu_update',
              name: 'mcp__agent_linear__UpdateIssue',
              input: { issue: { id: uuid } }
            }
          ]
        }
      }
    ]);
    expect(read([{ file: parent, dirName: PLANNER, subagent: false }])).toEqual(
      [
        ['a', 'planning', 'COD-77'],
        ['b', 'planning', 'COD-77'],
        ['d', 'planning', 'COD-77']
      ]
    );
  });

  it('keeps a planning run that writes no ticket unattributed', () => {
    const parent = write(PLANNER, 's6.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'a')
    ]);
    const sub = write(PLANNER, 's6/subagents/agent-y.jsonl', [
      reply('2026-11-12T06:01:00.000Z', 'b')
    ]);
    expect(
      read([
        { file: sub, dirName: PLANNER, subagent: true },
        { file: parent, dirName: PLANNER, subagent: false }
      ])
    ).toEqual([
      ['a', 'planning', 'unattributed'],
      ['b', 'planning', 'unattributed']
    ]);
  });

  it('keeps the marker and branch rules for a queue session that writes a ticket', () => {
    const file = write(PLANNER, 's7.jsonl', [
      marker('2026-11-12T06:00:00.000Z', 'registered work-queue session'),
      writes('2026-11-12T06:01:00.000Z', 'a', 'COD-3'),
      marker('2026-11-12T06:02:00.000Z', 'work-queue ticket COD-4'),
      reply('2026-11-12T06:03:00.000Z', 'b')
    ]);
    const dirName = '-work-codeware-cod-9';
    const worktree = write(dirName, 's8.jsonl', [
      writes('2026-11-12T06:00:00.000Z', 'c', 'COD-3', 'cod-9-thing')
    ]);
    expect(
      read([
        { file, dirName: PLANNER, subagent: false },
        { file: worktree, dirName, subagent: false }
      ])
    ).toEqual([
      ['a', 'orchestrating', 'unattributed'],
      ['b', 'orchestrating', 'COD-4'],
      ['c', 'orchestrating', 'COD-9']
    ]);
  });

  it('falls back on the git branch in a ticket worktree', () => {
    const dirName = '-work-codeware-cod-9';
    const file = write(dirName, 's3.jsonl', [
      reply('2026-11-12T06:00:00.000Z', 'a', 'cod-9-thing')
    ]);
    const sub = write(dirName, 's3/subagents/agent-z.jsonl', [
      reply('2026-11-12T06:01:00.000Z', 'b', 'cod-9-thing')
    ]);
    expect(
      read([
        { file, dirName, subagent: false },
        { file: sub, dirName, subagent: true }
      ])
    ).toEqual([
      ['a', 'orchestrating', 'COD-9'],
      ['b', 'implementing', 'COD-9']
    ]);
  });

  it('keeps a cleared ticket unattributed in a ticket worktree', () => {
    const dirName = '-work-codeware-cod-9';
    const file = write(dirName, 's5.jsonl', [
      marker('2026-11-12T06:00:00.000Z', 'work-queue ticket COD-9'),
      reply('2026-11-12T06:01:00.000Z', 'a', 'cod-9-thing'),
      marker('2026-11-12T06:02:00.000Z', 'work-queue ticket -'),
      reply('2026-11-12T06:03:00.000Z', 'b', 'cod-9-thing')
    ]);
    expect(read([{ file, dirName, subagent: false }])).toEqual([
      ['a', 'orchestrating', 'COD-9'],
      ['b', 'orchestrating', 'unattributed']
    ]);
  });

  it('reads another project as other, whatever it printed', () => {
    const dirName = '-work-elsewhere';
    const file = write(dirName, 's4.jsonl', [
      marker('2026-11-12T06:00:00.000Z', 'work-queue ticket COD-1'),
      reply('2026-11-12T06:01:00.000Z', 'a')
    ]);
    expect(read([{ file, dirName, subagent: false }])).toEqual([
      ['a', 'other', 'unattributed']
    ]);
  });
});

describe('parentOf', () => {
  it('names the session transcript beside the subagents directory', () => {
    expect(parentOf('/p/-x/abc/subagents/agent-1.jsonl')).toBe(
      '/p/-x/abc.jsonl'
    );
  });
});

describe('transcriptHomes', () => {
  it('adds the session home in the container', () => {
    // In the container the own home may be the session home itself, listed once
    const homes = transcriptHomes({ AGENT_QUEUE_HOST: 'container' });
    expect(homes[0]).toBe(homedir());
    expect(homes).toContain('/home/session');
    expect(
      transcriptHomes({
        AGENT_QUEUE_HOST: 'container',
        AGENT_QUEUE_SESSION_HOME: '/h/s'
      })
    ).toEqual([homedir(), '/h/s']);
  });

  it('is the own home elsewhere', () => {
    expect(transcriptHomes({})).toEqual([homedir()]);
    expect(transcriptHomes({ AGENT_QUEUE_HOST: 'nuc' })).toEqual([homedir()]);
  });

  it('lists a home once', () => {
    expect(
      transcriptHomes({
        AGENT_QUEUE_HOST: 'container',
        AGENT_QUEUE_SESSION_HOME: homedir()
      })
    ).toEqual([homedir()]);
  });
});

describe('findTranscripts', () => {
  let tmp: string;
  const DIR = '-work-codeware-agent';

  beforeEach(() => {
    tmp = mkdtempSync(join(tmpdir(), 'usage-find-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  const session = (home: string, dirName: string, name: string) => {
    const file = join(tmp, home, '.claude', 'projects', dirName, name);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '');
    return file;
  };

  const find = (homes: string[]) =>
    findTranscripts(BASE, 30, { homes: homes.map((h) => join(tmp, h)) });

  it('merges the transcripts of two homes', () => {
    const a = session('agent', DIR, 'a.jsonl');
    const b = session('session', DIR, 'b.jsonl');
    const { dirs, transcripts } = find(['agent', 'session']);
    expect(dirs).toEqual([DIR]);
    expect(transcripts.map((t) => t.file).sort()).toEqual([a, b]);
  });

  it('skips a home that does not exist', () => {
    const a = session('agent', DIR, 'a.jsonl');
    const { transcripts } = find(['agent', 'missing']);
    expect(transcripts.map((t) => t.file)).toEqual([a]);
  });

  it('skips an unreadable project directory', () => {
    const a = session('agent', DIR, 'a.jsonl');
    session('session', '-work-codeware-agent-x', 'b.jsonl');
    const locked = join(
      tmp,
      'session',
      '.claude',
      'projects',
      '-work-codeware-agent-x'
    );
    chmodSync(locked, 0o000);
    try {
      const { transcripts } = find(['agent', 'session']);
      expect(transcripts.map((t) => t.file)).toEqual([a]);
    } finally {
      chmodSync(locked, 0o755);
    }
  });
});

describe('chatSessionIds', () => {
  let home: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'usage-chat-'));
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  it('lists the marker files of the chat sessions folder', () => {
    mkdirSync(join(home, 'chat', 'sessions'), { recursive: true });
    writeFileSync(join(home, 'chat', 'sessions', 'aaa-111'), '');
    writeFileSync(join(home, 'chat', 'sessions', 'bbb-222'), '');
    expect(chatSessionIds({ AGENT_QUEUE_HOME: home })).toEqual(
      new Set(['aaa-111', 'bbb-222'])
    );
  });

  it('gives none for a missing folder or without a queue home', () => {
    expect(chatSessionIds({ AGENT_QUEUE_HOME: home })).toEqual(new Set());
    expect(chatSessionIds({})).toEqual(new Set());
  });
});
