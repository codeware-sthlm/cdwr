import * as Sentry from '@sentry/nextjs';
import type { TaskConfig, TypedJobs } from 'payload';

/**
 * Run `fn` in a Sentry scope with nothing left over from the caller.
 *
 * Payload creates its crons (and `onInit` its timers) inside the first
 * request, so they inherit that request's isolation scope and trace. The
 * scope is cleared of the request's user, data and tags, and a new trace
 * starts. Only `tags` are set on it.
 */
export function inDetachedScope<R>(
  tags: Record<string, string>,
  fn: () => R
): R {
  return Sentry.withIsolationScope((scope) => {
    scope.clear();
    scope.setTags(tags);
    return Sentry.startNewTrace(fn);
  });
}

/**
 * Tag each run of a task with its slug, and detach it from the request that
 * started the server when no person started it.
 *
 * A run without `req.user` comes from Payload's cron or the boot recovery, so
 * it is detached. A run with a user comes from a request and keeps its trace.
 *
 * A task whose handler is a path string is returned unchanged.
 */
export function withJobScope<
  T extends keyof TypedJobs['tasks'] | { input: object; output: object }
>(task: TaskConfig<T>): TaskConfig<T> {
  const { handler } = task;

  if (typeof handler === 'string') {
    return task;
  }

  return {
    ...task,
    handler: (args) => {
      if (args.req.user) {
        return Sentry.withScope((scope) => {
          scope.setTag('job', task.slug);
          return handler(args);
        });
      }

      return inDetachedScope({ job: task.slug }, () => handler(args));
    }
  };
}
