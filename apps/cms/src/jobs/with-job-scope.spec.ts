import * as Sentry from '@sentry/nextjs';
import type { TaskConfig } from 'payload';
import { vi } from 'vitest';

import { inDetachedScope, withJobScope } from './with-job-scope';

// The nextjs entry cannot load in the specs. Its scope APIs come from core, a
// transitive dependency, with the async-local-storage strategy the server
// registers at init (the default stack strategy does not fork scopes)
vi.mock('@sentry/nextjs', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const { createRequire } = await import('node:module');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const core = await vi.importActual<any>(
    createRequire(
      createRequire(import.meta.url).resolve('@sentry/nextjs/package.json')
    ).resolve('@sentry/core')
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const storage = new AsyncLocalStorage<{ scope: any; isolationScope: any }>();
  const scopes = () =>
    storage.getStore() ?? {
      scope: core.getDefaultCurrentScope(),
      isolationScope: core.getDefaultIsolationScope()
    };

  core.setAsyncContextStrategy({
    withScope: (callback: (s: unknown) => unknown) => {
      const scope = scopes().scope.clone();
      return storage.run(
        { scope, isolationScope: scopes().isolationScope },
        () => callback(scope)
      );
    },
    withSetScope: (scope: unknown, callback: (s: unknown) => unknown) =>
      storage.run(
        { scope, isolationScope: scopes().isolationScope.clone() },
        () => callback(scope)
      ),
    withIsolationScope: (callback: (s: unknown) => unknown) => {
      const isolationScope = scopes().isolationScope.clone();
      return storage.run(
        { scope: scopes().scope.clone(), isolationScope },
        () => callback(isolationScope)
      );
    },
    withSetIsolationScope: (
      isolationScope: unknown,
      callback: (s: unknown) => unknown
    ) =>
      storage.run({ scope: scopes().scope.clone(), isolationScope }, () =>
        callback(isolationScope)
      ),
    getCurrentScope: () => scopes().scope,
    getIsolationScope: () => scopes().isolationScope
  });

  return core;
});

const task = (handler: TaskConfig['handler']): TaskConfig => ({
  slug: 'nightly-job' as never,
  handler
});

const run = (config: TaskConfig) =>
  (config.handler as (args: never) => unknown)({ req: {} } as never);

const currentTags = () => Sentry.getIsolationScope().getScopeData().tags;

describe('inDetachedScope', () => {
  it('drops what the outer isolation scope holds and sets the given tags', () => {
    Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      outer.setUser({ id: '1' });

      const inside = inDetachedScope({ job: 'x' }, () => ({
        tags: currentTags(),
        user: Sentry.getIsolationScope().getScopeData().user
      }));

      expect(inside.tags).toEqual({ job: 'x' });
      expect(inside.user).toEqual({});
      expect(currentTags()).toEqual({ tenant: 'acme' });
    });
  });

  it('drops the request and the transaction name', () => {
    Sentry.withIsolationScope((outer) => {
      outer.setSDKProcessingMetadata({
        normalizedRequest: { url: '/api/tenant-config' }
      });
      Sentry.getCurrentScope().setTransactionName('GET /api/tenant-config');

      const inside = inDetachedScope({}, () => ({
        request:
          Sentry.getIsolationScope().getScopeData().sdkProcessingMetadata
            .normalizedRequest,
        transactionName: Sentry.getCurrentScope().getScopeData().transactionName
      }));

      expect(inside.request).toBeUndefined();
      expect(inside.transactionName).toBeUndefined();
    });
  });

  it('returns what fn returns', () => {
    expect(inDetachedScope({}, () => 42)).toBe(42);
  });

  it('starts a new trace', () => {
    const outer = Sentry.getCurrentScope().getPropagationContext().traceId;

    const inner = inDetachedScope(
      {},
      () => Sentry.getCurrentScope().getPropagationContext().traceId
    );

    expect(inner).not.toBe(outer);
  });
});

describe('withJobScope', () => {
  const traceId = () =>
    Sentry.getCurrentScope().getPropagationContext().traceId;

  const detachedRun = () =>
    run(
      withJobScope(
        task((() => ({
          output: {
            tags: currentTags(),
            user: Sentry.getIsolationScope().getScopeData().user,
            traceId: traceId()
          }
        })) as never)
      )
    ) as { output: { tags: unknown; user: unknown; traceId: string } };

  const expectDetached = (
    result: ReturnType<typeof detachedRun>,
    outerTraceId: string
  ) => {
    expect(result.output.tags).toEqual({ job: 'nightly-job' });
    expect(result.output.user).toEqual({});
    expect(result.output.traceId).not.toBe(outerTraceId);
  };

  it('detaches a run with no active span', () => {
    Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      outer.setUser({ id: '1' });

      expectDetached(detachedRun(), traceId());
    });
  });

  it('detaches a run inside a live span', () => {
    Sentry.withIsolationScope((outer) => {
      outer.setTag('tenant', 'acme');
      outer.setUser({ id: '1' });

      Sentry.startSpan({ name: 'request' }, (span) => {
        expectDetached(detachedRun(), span.spanContext().traceId);
      });
    });
  });

  it('passes the handler result through', async () => {
    const handler = vi.fn().mockResolvedValue({ output: { done: true } });

    await expect(run(withJobScope(task(handler)))).resolves.toEqual({
      output: { done: true }
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('keeps the rest of the config', () => {
    const handler = vi.fn().mockResolvedValue({ output: {} });
    const wrapped = withJobScope({ ...task(handler), label: 'Nightly' });

    expect(wrapped.slug).toBe('nightly-job');
    expect(wrapped.label).toBe('Nightly');
  });

  it('returns a task with a path handler unchanged', () => {
    const config = task('./handler.js');

    expect(withJobScope(config)).toBe(config);
  });
});
