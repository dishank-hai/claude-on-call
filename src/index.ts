/**
 * Claude on Call - Main Entry Point
 * Cloudflare Worker handling Slack events and API routes
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Context, Next } from 'hono';
import type { Env } from './types';
import { IncidentState } from './state/incident';
import { validateEnv } from './config';

// Re-export Durable Object
export { IncidentState };

// Simple in-memory rate limiter
// Note: This is per-isolate and will be improved with Durable Objects later
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 100; // 100 requests per minute per IP

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

function getClientIP(c: Context<{ Bindings: Env }>): string {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp) return cfIp;

  const forwardedFor = c.req.header('x-forwarded-for');
  if (forwardedFor) {
    const first = forwardedFor.split(',')[0];
    if (first) return first.trim();
  }

  return 'unknown';
}

function checkRateLimit(ip: string): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(ip);

  // Clean up expired entry
  if (entry && now >= entry.resetAt) {
    rateLimitStore.delete(ip);
  }

  const currentEntry = rateLimitStore.get(ip);

  if (!currentEntry) {
    // First request in this window
    const resetAt = now + RATE_LIMIT_WINDOW_MS;
    rateLimitStore.set(ip, { count: 1, resetAt });
    return { allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - 1, resetAt };
  }

  if (currentEntry.count >= RATE_LIMIT_MAX_REQUESTS) {
    return { allowed: false, remaining: 0, resetAt: currentEntry.resetAt };
  }

  currentEntry.count++;
  return { allowed: true, remaining: RATE_LIMIT_MAX_REQUESTS - currentEntry.count, resetAt: currentEntry.resetAt };
}

// Rate limiting middleware
async function rateLimitMiddleware(c: Context<{ Bindings: Env }>, next: Next) {
  const ip = getClientIP(c);
  const result = checkRateLimit(ip);

  // Set rate limit headers
  c.header('X-RateLimit-Limit', RATE_LIMIT_MAX_REQUESTS.toString());
  c.header('X-RateLimit-Remaining', result.remaining.toString());
  c.header('X-RateLimit-Reset', Math.ceil(result.resetAt / 1000).toString());

  if (!result.allowed) {
    return c.json(
      { error: 'Too Many Requests', message: 'Rate limit exceeded. Please try again later.' },
      429
    );
  }

  return next();
}

// Create Hono app
const app = new Hono<{ Bindings: Env }>();

// Middleware
app.use('*', cors());

// Validate environment variables on every request
app.use('*', async (c, next) => {
  validateEnv(c.env);
  await next();
});

// Apply rate limiting to API and Slack routes
app.use('/api/*', rateLimitMiddleware);
app.use('/slack/*', rateLimitMiddleware);

// Authentication middleware for API routes
function requireAuth(request: Request, env: Env): Response | null {
  const apiKey = request.headers.get('X-API-Key');
  if (!apiKey || apiKey !== env.API_KEY) {
    return new Response('Unauthorized', { status: 401 });
  }
  return null; // Auth passed
}

// Apply authentication to all /api/* routes
app.use('/api/*', async (c, next) => {
  const authError = requireAuth(c.req.raw, c.env);
  if (authError) {
    return authError;
  }
  return next();
});

// Health check
app.get('/health', (c) => {
  return c.json({
    status: 'healthy',
    version: '0.1.0',
    environment: c.env.ENVIRONMENT,
  });
});

// Slack events endpoint (for HTTP mode, not socket mode)
app.post('/slack/events', async (c) => {
  const body = await c.req.json();

  // Handle Slack URL verification
  if (body.type === 'url_verification') {
    return c.json({ challenge: body.challenge });
  }

  // For actual events, would process through Bolt
  // In socket mode, this endpoint isn't used
  return c.json({ ok: true });
});

// Slack interactions endpoint
app.post('/slack/interactions', async (c) => {
  const body = await c.req.parseBody();
  const payload = JSON.parse(body.payload as string);

  // Handle different interaction types
  switch (payload.type) {
    case 'block_actions':
      // Handle button clicks
      return c.json({ ok: true });

    case 'view_submission':
      // Handle modal submissions
      return c.json({ ok: true });

    default:
      return c.json({ ok: true });
  }
});

// API routes for direct access

// Get incident state
app.get('/api/incidents/:id', async (c) => {
  const incidentId = c.req.param('id');
  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/dump'));
  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Create/update session
app.post('/api/incidents/:id/session', async (c) => {
  const incidentId = c.req.param('id');
  const body = await c.req.json();

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/session', {
    method: 'POST',
    body: JSON.stringify(body),
  }));

  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Add participant
app.post('/api/incidents/:id/participants', async (c) => {
  const incidentId = c.req.param('id');
  const body = await c.req.json();

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/participants', {
    method: 'POST',
    body: JSON.stringify(body),
  }));

  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Get timeline
app.get('/api/incidents/:id/timeline', async (c) => {
  const incidentId = c.req.param('id');

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/timeline'));
  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Add timeline entry
app.post('/api/incidents/:id/timeline', async (c) => {
  const incidentId = c.req.param('id');
  const body = await c.req.json();

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/timeline', {
    method: 'POST',
    body: JSON.stringify(body),
  }));

  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Get hypotheses
app.get('/api/incidents/:id/hypotheses', async (c) => {
  const incidentId = c.req.param('id');

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/hypotheses'));
  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Execute handoff
app.post('/api/incidents/:id/handoff', async (c) => {
  const incidentId = c.req.param('id');
  const body = await c.req.json();

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/handoff', {
    method: 'POST',
    body: JSON.stringify(body),
  }));

  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// Get audit log
app.get('/api/incidents/:id/audit', async (c) => {
  const incidentId = c.req.param('id');

  const id = c.env.INCIDENT_STATE.idFromName(incidentId);
  const stub = c.env.INCIDENT_STATE.get(id);

  const response = await stub.fetch(new Request('http://internal/audit'));
  return new Response(response.body, {
    headers: { 'Content-Type': 'application/json' },
  });
});

// D1 schema initialization endpoint (run once)
app.post('/api/admin/init-db', async (c) => {
  const schemas = [
    // PagerDuty cache
    `CREATE TABLE IF NOT EXISTS pd_incidents (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    )`,
    // Audit log
    `CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      session_id TEXT NOT NULL,
      incident_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_type TEXT NOT NULL,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      checksum TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_incident ON audit_log(incident_id)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_session ON audit_log(session_id)`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp)`,
  ];

  const results = [];
  for (const schema of schemas) {
    try {
      await c.env.DB.prepare(schema).run();
      results.push({ schema: schema.slice(0, 50), status: 'ok' });
    } catch (error) {
      results.push({
        schema: schema.slice(0, 50),
        status: 'error',
        error: error instanceof Error ? error.message : 'Unknown',
      });
    }
  }

  return c.json({ results });
});

// Export the Hono app as the default export
export default app;
