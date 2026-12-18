export { clientIp } from './lib/client-ip';
export {
  type GuardOptions,
  type GuardResult,
  guardHeaders,
  guardSubmit
} from './lib/guard-submit';
export {
  DEFAULT_LIMIT as DEFAULT_RATE_LIMIT,
  type RateLimitConfig,
  type RateLimitResult,
  isRateLimited,
  rateLimit,
  resetRateLimits
} from './lib/rate-limit';
export {
  type HumanCheckConfig,
  type HumanCheckFailure,
  type HumanCheckFields,
  type HumanCheckResult,
  verifyHuman
} from './lib/verify-human';
