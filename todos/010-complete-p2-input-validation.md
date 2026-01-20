---
status: pending
priority: p2
issue_id: "010"
tags: [code-review, security, validation]
dependencies: []
---

# Missing Input Validation

## Problem Statement

User inputs and API parameters lack validation:
- Incident IDs not validated for format
- User IDs not sanitized
- Request bodies not schema-validated
- No length limits on messages

## Findings

- `src/slack/bot.ts:266` - `parseCommand` doesn't validate incident ID format
- `src/index.ts` - API endpoints don't validate request bodies
- No Zod or similar schema validation library

## Proposed Solutions

### Option A: Zod Schema Validation (Recommended)

Add Zod for runtime type checking and validation.

**Effort:** Medium
**Risk:** Low

## Acceptance Criteria

- [ ] All API endpoints validate request bodies
- [ ] Incident IDs match expected format
- [ ] User input has length limits
- [ ] Validation errors return helpful messages
