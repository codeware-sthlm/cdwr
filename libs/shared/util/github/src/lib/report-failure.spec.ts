import * as core from '@actions/core';
import { vi } from 'vitest';

import {
  ANNOTATION_MAX_LENGTH,
  failureTail,
  reportFailure
} from './report-failure';

vi.mock('@actions/core', () => ({ info: vi.fn(), setFailed: vi.fn() }));

/** A buildkit log shaped like run 47549658665: flyctl's `Error` comes last */
const buildLog = [
  'Command failed: flyctl deploy --build-only --app cdwr-builder',
  '==> Building image',
  ...Array.from(
    { length: 200 },
    (_, i) => `#5 extracting sha256:${String(i).padStart(64, '0')}`
  ),
  'Error: failed to fetch an image or build from source: error building: exit code 1'
].join('\n');

describe('failureTail', () => {
  it('keeps the first line and the last Error line of a long log', () => {
    expect(failureTail(buildLog)).toBe(
      [
        'Command failed: flyctl deploy --build-only --app cdwr-builder',
        '…',
        'Error: failed to fetch an image or build from source: error building: exit code 1'
      ].join('\n')
    );
  });

  it('keeps the lines after the last Error line', () => {
    const message = ['head', 'a', 'Error: first', 'b', 'Error: last', 'hint'];

    expect(failureTail(message.join('\n'))).toBe(
      ['head', '…', 'Error: last', 'hint'].join('\n')
    );
  });

  it('keeps the last 5 lines when there is no Error line', () => {
    const lines = Array.from({ length: 10 }, (_, i) => `line ${i}`);

    expect(failureTail(lines.join('\n'))).toBe(
      ['line 0', '…', ...lines.slice(5)].join('\n')
    );
  });

  it('leaves a short message as it is', () => {
    expect(failureTail('Something failed')).toBe('Something failed');
    expect(failureTail('Command failed\nError: boom')).toBe(
      'Command failed\nError: boom'
    );
  });

  it('cuts a long tail from the end, keeping its Error line', () => {
    const hints = Array.from(
      { length: 50 },
      (_, i) => `hint ${i} ${'x'.repeat(40)}`
    );
    const tail = failureTail(
      ['head', 'more', 'Error: the cause', ...hints].join('\n')
    );

    expect(tail).toHaveLength(ANNOTATION_MAX_LENGTH);
    expect(tail.startsWith('head\n…\nError: the cause\n')).toBe(true);
    expect(tail.endsWith('…')).toBe(true);
  });

  it('cuts a long tail without an Error line from the front, keeping its end', () => {
    const tail = failureTail(`head\nmore\n${'x'.repeat(2000)} the end`);

    expect(tail).toHaveLength(ANNOTATION_MAX_LENGTH);
    expect(tail.startsWith('…')).toBe(true);
    expect(tail.endsWith('x the end')).toBe(true);
  });
});

describe('reportFailure', () => {
  beforeEach(() => {
    vi.mocked(core.info).mockClear();
    vi.mocked(core.setFailed).mockClear();
  });

  it('logs a long message in full and annotates its Error line', () => {
    reportFailure(buildLog);

    expect(core.info).toHaveBeenCalledWith(buildLog);
    expect(core.setFailed).toHaveBeenCalledWith(failureTail(buildLog));
    expect(vi.mocked(core.setFailed).mock.calls[0][0]).toContain(
      'Error: failed to fetch an image or build from source'
    );
  });

  it('annotates a short message once without logging it again', () => {
    reportFailure('Something failed\r\n');

    expect(core.info).not.toHaveBeenCalled();
    expect(core.setFailed).toHaveBeenCalledWith('Something failed');
  });

  it('annotates through the given function', () => {
    const annotate = vi.fn();
    reportFailure(buildLog, { annotate });

    expect(annotate).toHaveBeenCalledWith(failureTail(buildLog));
    expect(core.setFailed).not.toHaveBeenCalled();
  });
});
