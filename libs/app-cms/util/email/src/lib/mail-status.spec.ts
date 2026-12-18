import type { BasePayload } from 'payload';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  recordMailSend,
  recordMailSender,
  recordMailState
} from './mail-status';

// The statement as text with `?` for each bound value, so a spec can read it
vi.mock('@payloadcms/db-postgres', () => ({
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
    text: strings.join('?').replace(/\s+/g, ' ').trim(),
    values
  })
}));

type Query = { text: string; values: unknown[] };

const table = { name: 'mail_status' };
const execute = vi.fn();
const logger = { warn: vi.fn() };

const payloadWith = (tables: Record<string, unknown>) =>
  ({
    db: { tables, drizzle: 'drizzle', execute },
    logger
  }) as unknown as BasePayload;

const lastQuery = (): Query => execute.mock.calls.at(-1)?.[0].sql;

describe('mail status', () => {
  beforeEach(() => {
    execute.mockReset().mockResolvedValue(undefined);
    logger.warn.mockClear();
    vi.stubEnv('FLY_APP_NAME', 'cdwr-cms-moon');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('recordMailState', () => {
    it('upserts the boot state by app and keeps the counters', async () => {
      await recordMailState(payloadWith({ mail_status: table }), {
        enabled: true,
        relayHost: 'smtp-relay.brevo.com',
        relayPort: 587,
        sender: 'Moon <no-reply@moon.se>'
      });

      const { text, values } = lastQuery();
      expect(execute.mock.calls[0][0].db).toBe('drizzle');
      expect(values).toEqual([
        table,
        'cdwr-cms-moon',
        true,
        'smtp-relay.brevo.com',
        587,
        'Moon <no-reply@moon.se>'
      ]);
      expect(text).toContain('ON CONFLICT (app) DO UPDATE');
      expect(text).not.toMatch(/sent_day|failed_day|last_success|last_failure/);
    });

    it('names the app local outside Fly', async () => {
      vi.stubEnv('FLY_APP_NAME', '');
      await recordMailState(payloadWith({ mail_status: table }), {
        enabled: false,
        relayHost: null,
        relayPort: null,
        sender: null
      });

      expect(lastQuery().values[1]).toBe('local');
    });

    it('warns and never throws when the write fails', async () => {
      execute.mockRejectedValue(new Error('denied'));
      await expect(
        recordMailState(payloadWith({ mail_status: table }), {
          enabled: false,
          relayHost: null,
          relayPort: null,
          sender: null
        })
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('warns when the table is missing', async () => {
      await recordMailState(payloadWith({}), {
        enabled: false,
        relayHost: null,
        relayPort: null,
        sender: null
      });
      expect(execute).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('recordMailSender', () => {
    it('updates the sender of the app row and never inserts', async () => {
      await recordMailSender(
        payloadWith({ mail_status: table }),
        'Moon <no-reply@moon.se>'
      );

      const { text, values } = lastQuery();
      expect(text).toContain('UPDATE');
      expect(text).not.toContain('INSERT');
      expect(values).toEqual([
        table,
        'Moon <no-reply@moon.se>',
        'cdwr-cms-moon'
      ]);
    });

    it('logs a warning instead of throwing when the write fails', async () => {
      execute.mockRejectedValue(new Error('denied'));

      await expect(
        recordMailSender(payloadWith({ mail_status: table }), null)
      ).resolves.toBeUndefined();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('logs a warning when the table is missing', async () => {
      await recordMailSender(payloadWith({}), null);

      expect(execute).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('recordMailSend', () => {
    const now = new Date('2026-12-11T23:59:00Z');

    it('counts a success on the UTC day, starting over on a new one', async () => {
      await recordMailSend(
        payloadWith({ mail_status: table }),
        { ok: true },
        now
      );

      const { text, values } = lastQuery();
      expect(values).toEqual([table, 'cdwr-cms-moon', '2026-12-11', now]);
      expect(text).toContain(
        'sent_day = CASE WHEN m.day = EXCLUDED.day THEN m.sent_day + 1 ELSE 1 END'
      );
      expect(text).toContain('last_success_at = EXCLUDED.last_success_at');
      expect(text).not.toContain('last_failure');
    });

    it('counts a failure with its code', async () => {
      await recordMailSend(
        payloadWith({ mail_status: table }),
        { ok: false, code: 'EAUTH' },
        now
      );

      const { text, values } = lastQuery();
      expect(values).toEqual([
        table,
        'cdwr-cms-moon',
        '2026-12-11',
        now,
        'EAUTH'
      ]);
      expect(text).toContain(
        'failed_day = CASE WHEN m.day = EXCLUDED.day THEN m.failed_day + 1 ELSE 1 END'
      );
      expect(text).toContain('last_failure_code = EXCLUDED.last_failure_code');
      expect(text).not.toContain('last_success');
    });

    it('throws when the table is missing, for the wrapper to log', async () => {
      await expect(
        recordMailSend(payloadWith({}), { ok: true }, now)
      ).rejects.toThrow('mail_status');
    });
  });
});
