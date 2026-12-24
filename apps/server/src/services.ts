import type { Config } from './config';
import type { Services } from './context';
import { createPool } from './db/pool';
import { AI_PROVIDERS, HttpAi, type AiUse } from './lib/ai';
import { b64key, FieldCipher } from './lib/crypto';
import { MemoryRateLimiter } from './lib/ratelimit';
import { CaptureSms, ConsoleSms, GchatSms, NoSms, WebhookSms, type SmsProvider } from './lib/sms';
import { TokenService } from './lib/tokens';

function createSms(cfg: Config): SmsProvider {
  switch (cfg.SMS_PROVIDER) {
    case 'console': return new ConsoleSms();
    case 'capture': return new CaptureSms();
    case 'webhook': return new WebhookSms(cfg.SMS_WEBHOOK_URL!, cfg.SMS_WEBHOOK_SECRET!);
    case 'gchat': return new GchatSms(cfg.GCHAT_WEBHOOK_URL!);
    case 'none': return new NoSms();
  }
}

/** Adds one AI call to today's row (India time). A failure here must never break the call itself. */
export function recordAiUse(pool: Services['pool'], u: AiUse): Promise<unknown> {
  return pool.query(
    `insert into ai_usage (day, tokens, requests, requests_left, requests_limit) values ((now() at time zone 'Asia/Kolkata')::date, $1, 1, $2, $3)
     on conflict (day) do update set tokens = ai_usage.tokens + excluded.tokens, requests = ai_usage.requests + 1,
       requests_left = coalesce(excluded.requests_left, ai_usage.requests_left), requests_limit = coalesce(excluded.requests_limit, ai_usage.requests_limit)`,
    [u.tokens, u.requestsLeft, u.requestsLimit],
  ).catch(() => undefined);
}

function createAi(cfg: Config, pool: Services['pool']): Services['ai'] {
  if (cfg.AI_PROVIDER === 'none') return null;
  const p = AI_PROVIDERS[cfg.AI_PROVIDER];
  return new HttpAi({ base: p.base, model: cfg.AI_MODEL || p.model, key: cfg.AI_API_KEY!, extra: cfg.AI_MODEL ? {} : p.extra, onUse: (u) => void recordAiUse(pool, u) });
}

export function createServices(cfg: Config, overrides: Partial<Services> = {}): Services {
  const pool = createPool(cfg.DATABASE_URL);
  return {
    cfg,
    pool,
    tokens: new TokenService(cfg.JWT_PRIVATE_KEY),
    cipher: new FieldCipher(b64key(cfg.FIELD_KEY, 'FIELD_KEY')),
    phonePepper: b64key(cfg.PHONE_PEPPER, 'PHONE_PEPPER'),
    otpPepper: b64key(cfg.OTP_PEPPER, 'OTP_PEPPER'),
    sms: createSms(cfg),
    ai: createAi(cfg, pool),
    limiter: new MemoryRateLimiter(),
    now: () => new Date(),
    ...overrides,
  };
}
