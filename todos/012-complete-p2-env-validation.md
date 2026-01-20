---
status: pending
priority: p2
issue_id: "012"
tags: [code-review, reliability, configuration]
dependencies: []
---

# No Environment Variable Validation

## Problem Statement

The application doesn't validate required environment variables at startup:
- Missing API keys cause cryptic runtime errors
- No early failure for misconfiguration
- Partial configuration can cause inconsistent behavior

## Findings

- `src/index.ts` - No env validation on Worker start
- `src/types.ts:Env` - Types exist but not validated at runtime
- Missing keys discovered only when used

## Proposed Solutions

### Option A: Startup Validation (Recommended)

Validate all required env vars when Worker initializes.

```typescript
function validateEnv(env: Env): void {
  const required = ['ANTHROPIC_API_KEY', 'SLACK_BOT_TOKEN', ...];
  const missing = required.filter(k => !env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required env vars: ${missing.join(', ')}`);
  }
}
```

**Effort:** Low
**Risk:** Low

## Acceptance Criteria

- [ ] All required env vars validated at startup
- [ ] Missing vars cause immediate, clear error
- [ ] Optional vars have documented defaults
- [ ] Health check endpoint verifies configuration
