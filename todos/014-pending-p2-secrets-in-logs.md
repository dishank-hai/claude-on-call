---
status: pending
priority: p2
issue_id: "014"
tags: [code-review, security, logging]
dependencies: []
---

# Potential Secrets Exposure in Logs

## Problem Statement

Console.log statements throughout the codebase could leak sensitive data:
- API responses might contain tokens
- Error objects might include request details
- Debug logging not disabled in production

## Findings

- Multiple `console.log` statements in production code
- No log sanitization
- Error messages might contain sensitive data

## Proposed Solutions

### Option A: Structured Logging with Sanitization (Recommended)

Replace console.log with a structured logger that redacts sensitive fields.

**Effort:** Medium
**Risk:** Low

## Acceptance Criteria

- [ ] All logging goes through sanitized logger
- [ ] Sensitive fields (tokens, keys) are redacted
- [ ] Log levels configurable by environment
- [ ] Debug logs disabled in production
