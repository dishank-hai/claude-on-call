---
status: pending
priority: p2
issue_id: "011"
tags: [code-review, reliability, timeout]
dependencies: []
---

# Missing Timeout Handling for External APIs

## Problem Statement

External API calls lack timeout configuration:
- PagerDuty, Sentry, GitHub calls can hang indefinitely
- No timeout on Claude API calls
- Worker can hit Cloudflare's time limit unexpectedly

## Findings

- `src/integrations/*.ts` - fetch calls without timeout
- `src/agent/orchestrator.ts` - Claude API call without timeout
- Default fetch has no timeout in Workers

## Proposed Solutions

### Option A: AbortController with Timeouts (Recommended)

Use AbortController to add timeouts to all fetch calls.

```typescript
const controller = new AbortController();
const timeout = setTimeout(() => controller.abort(), 10000);
const response = await fetch(url, { signal: controller.signal });
clearTimeout(timeout);
```

**Effort:** Low
**Risk:** Low

## Acceptance Criteria

- [ ] All external API calls have configurable timeouts
- [ ] Claude API calls timeout after 60 seconds
- [ ] Timeout errors are distinguishable
- [ ] Appropriate retry logic on timeout
