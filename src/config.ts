import type { Env } from './types';

const REQUIRED_ENV_VARS = [
  'ANTHROPIC_API_KEY',
  'SLACK_BOT_TOKEN',
  'SLACK_SIGNING_SECRET',
] as const;

const OPTIONAL_ENV_VARS = [
  'SLACK_APP_TOKEN',
  'PAGERDUTY_API_KEY',
  'SUMO_ACCESS_ID',
  'SUMO_ACCESS_KEY',
  'SENTRY_AUTH_TOKEN',
  'GITHUB_APP_ID',
  'GITHUB_PRIVATE_KEY',
  'USE_MOCKS',
] as const;

export function validateEnv(env: Env): void {
  const missing: string[] = [];

  for (const key of REQUIRED_ENV_VARS) {
    if (!env[key]) {
      missing.push(key);
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

export function isConfigured(env: Env, key: keyof Env): boolean {
  return Boolean(env[key]);
}
