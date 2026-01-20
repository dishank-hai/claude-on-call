---
status: pending
priority: p2
issue_id: "013"
tags: [code-review, reliability, retry]
dependencies: ["011"]
---

# Missing Retry Logic for External APIs

## Problem Statement

External API calls don't have retry logic:
- Transient failures cause immediate errors
- No exponential backoff
- Rate limit responses not handled

## Findings

- `src/integrations/*.ts` - No retry wrappers
- Rate limit responses (429) not specially handled
- Network errors cause immediate failure

## Proposed Solutions

### Option A: Retry Utility with Exponential Backoff (Recommended)

Create a reusable retry wrapper.

```typescript
async function withRetry<T>(
  fn: () => Promise<T>,
  options: { maxRetries: number; backoff: 'exponential' | 'linear' }
): Promise<T> {
  // Implementation
}
```

**Effort:** Medium
**Risk:** Low

## Acceptance Criteria

- [ ] All external API calls use retry wrapper
- [ ] Exponential backoff with jitter
- [ ] 429 responses trigger longer backoff
- [ ] Max retry limit prevents infinite loops
- [ ] Non-retryable errors fail immediately
