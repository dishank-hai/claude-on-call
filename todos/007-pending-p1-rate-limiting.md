---
status: pending
priority: p1
issue_id: "007"
tags: [code-review, security, rate-limiting, dos]
dependencies: []
---

# No Rate Limiting

## Problem Statement

No rate limiting is implemented on any endpoints:
- Slack events can be spammed
- API endpoints can be abused
- Claude API calls are unbounded ($$$ cost)
- External integrations (PagerDuty, Sumo, etc.) can be hammered

**Impact:** DoS vulnerability and potential for significant API costs.

## Findings

- No rate limiting middleware in `src/index.ts`
- Claude API calls in `src/agent/orchestrator.ts` have no throttling
- External API calls have no rate limiting
- No per-user or per-session limits

## Proposed Solutions

### Option A: Cloudflare Rate Limiting (Recommended)

**Pros:**
- Built-in Cloudflare feature
- No code changes needed
- IP-based limiting

**Cons:**
- Enterprise feature for advanced rules
- Less granular control

**Effort:** Low
**Risk:** Low

### Option B: Custom Rate Limiting with Durable Objects

**Pros:**
- Fine-grained control
- Per-user/per-session limits
- Can limit Claude API calls specifically

**Cons:**
- More code to maintain
- Adds latency

**Effort:** Medium
**Risk:** Low

### Option C: Hybrid Approach

**Pros:**
- Best of both worlds
- Cloudflare for DDoS, custom for business logic

**Cons:**
- More complex configuration

**Effort:** Medium
**Risk:** Low

## Recommended Action

Option C - Use Cloudflare rate limiting for general protection + custom limits for Claude API.

## Technical Details

**Affected files:**
- `wrangler.toml` - Add rate limiting config
- `src/agent/orchestrator.ts` - Add per-session turn limits
- `src/index.ts` - Add rate limit middleware

**Implementation:**
```typescript
// Per-session Claude API limits
const MAX_TURNS_PER_MINUTE = 10;
const MAX_TURNS_PER_SESSION = 100;

// Check before calling Claude
if (this.currentTurn >= MAX_TURNS_PER_SESSION) {
  throw new Error('Session turn limit exceeded');
}
```

## Acceptance Criteria

- [ ] API endpoints have IP-based rate limiting
- [ ] Claude API calls are limited per session
- [ ] External API calls are throttled
- [ ] Rate limit errors return 429 with retry-after header
- [ ] Monitoring for rate limit hits

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during security review | Always implement rate limiting on APIs |

## Resources

- [Cloudflare Rate Limiting](https://developers.cloudflare.com/waf/rate-limiting-rules/)
- [Workers Rate Limiting](https://developers.cloudflare.com/workers/examples/rate-limiting/)
