---
status: pending
priority: p1
issue_id: "003"
tags: [code-review, security, api, authentication]
dependencies: []
---

# Unauthenticated API Endpoints

## Problem Statement

All API endpoints at `/api/*` (`src/index.ts:67-187`) are accessible without any authentication:
- `/api/incidents/:id` - Read incident state
- `/api/incidents/:id/session` - Create/update sessions
- `/api/incidents/:id/timeline` - Read/write timeline
- `/api/incidents/:id/handoff` - Execute handoffs
- `/api/incidents/:id/audit` - Read audit logs
- `/api/admin/init-db` - Initialize database schema

**Impact:** Anyone can read sensitive incident data, manipulate sessions, and trigger handoffs.

## Findings

- `src/index.ts:67-187` - No authentication middleware
- Sensitive operations exposed without access control
- Admin endpoint (`init-db`) is publicly accessible

## Proposed Solutions

### Option A: API Key Authentication (Recommended for MVP)

**Pros:**
- Simple to implement
- Works well for internal tools
- Can be rotated easily

**Cons:**
- Not user-specific
- Must be kept secret

**Effort:** Low
**Risk:** Low

### Option B: JWT Authentication

**Pros:**
- User-specific access
- Can encode roles/permissions
- Stateless verification

**Cons:**
- More complex setup
- Need key management

**Effort:** Medium
**Risk:** Low

### Option C: Slack OAuth Integration

**Pros:**
- Reuses Slack identity
- Natural for Slack-native app
- Per-user attribution

**Cons:**
- More complex OAuth flow
- Only works for Slack users

**Effort:** High
**Risk:** Medium

## Recommended Action

Option A for MVP, then migrate to Option C for production.

## Technical Details

**Affected files:**
- `src/index.ts` - Add authentication middleware
- `wrangler.toml` - Add API_KEY secret

**Implementation:**
```typescript
function requireAuth(request: Request, env: Env): boolean {
  const apiKey = request.headers.get('X-API-Key');
  return apiKey === env.API_KEY;
}
```

## Acceptance Criteria

- [ ] All `/api/*` endpoints require authentication
- [ ] Invalid credentials return 401 Unauthorized
- [ ] Admin endpoints have additional authorization
- [ ] API keys can be rotated without downtime

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during security review | Always authenticate API endpoints |

## Resources

- [Cloudflare Workers Authentication](https://developers.cloudflare.com/workers/examples/auth-with-headers/)
