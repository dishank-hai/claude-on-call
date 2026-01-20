const SENSITIVE_PATTERNS = [
  /api[_-]?key/i,
  /token/i,
  /secret/i,
  /password/i,
  /authorization/i,
  /bearer/i,
];

const SENSITIVE_KEYS = new Set([
  'apiKey',
  'api_key',
  'token',
  'accessToken',
  'access_token',
  'secret',
  'password',
  'authorization',
  'privateKey',
  'private_key',
]);

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string' && value.length > 10) {
    // Redact long strings that might be tokens
    for (const pattern of SENSITIVE_PATTERNS) {
      if (pattern.test(value)) {
        return '[REDACTED]';
      }
    }
  }
  return value;
}

function sanitizeObject(obj: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(key)) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeObject(value as Record<string, unknown>);
    } else {
      sanitized[key] = sanitizeValue(value);
    }
  }
  return sanitized;
}

export const logger = {
  info: (message: string, data?: Record<string, unknown>) => {
    console.log(JSON.stringify({ level: 'info', message, ...(data ? { data: sanitizeObject(data) } : {}) }));
  },
  error: (message: string, error?: Error, data?: Record<string, unknown>) => {
    console.error(JSON.stringify({
      level: 'error',
      message,
      error: error ? { name: error.name, message: error.message } : undefined,
      ...(data ? { data: sanitizeObject(data) } : {}),
    }));
  },
  warn: (message: string, data?: Record<string, unknown>) => {
    console.warn(JSON.stringify({ level: 'warn', message, ...(data ? { data: sanitizeObject(data) } : {}) }));
  },
  debug: (message: string, data?: Record<string, unknown>) => {
    if (process.env.NODE_ENV === 'development') {
      console.debug(JSON.stringify({ level: 'debug', message, ...(data ? { data: sanitizeObject(data) } : {}) }));
    }
  },
};
