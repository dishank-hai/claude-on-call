---
status: pending
priority: p2
issue_id: "009"
tags: [code-review, quality, error-handling]
dependencies: []
---

# Inconsistent Error Handling

## Problem Statement

Error handling across the codebase is inconsistent:
- Some functions throw, some return null/undefined
- Error messages lack context for debugging
- No error classification (retryable vs permanent)
- Generic catch blocks lose error details

## Findings

- `src/agent/orchestrator.ts` - Generic catch blocks
- `src/integrations/*.ts` - Inconsistent error patterns
- `src/slack/bot.ts:143-149` - Swallows error details

## Proposed Solutions

### Option A: Custom Error Classes + Result Types (Recommended)

Create typed error classes and use Result pattern for expected failures.

**Effort:** Medium
**Risk:** Low

## Acceptance Criteria

- [ ] Custom error classes for each error type
- [ ] Error messages include context (incident ID, user, etc.)
- [ ] Retryable errors are distinguishable
- [ ] Error logging is structured (JSON format)
