---
status: pending
priority: p1
issue_id: "001"
tags: [code-review, architecture, data-loss, cloudflare]
dependencies: []
---

# Session State Persistence

## Problem Statement

Session state is stored in an in-memory `Map<string, SessionState>` at `src/slack/bot.ts:25`. This means:
- All active sessions are lost when the Worker restarts
- Cloudflare Workers are ephemeral and can restart at any time
- Users will lose their investigation context mid-incident
- This defeats the purpose of Durable Objects which were designed to solve this exact problem

**Impact:** Critical data loss during incident response - the most critical time.

## Findings

- `src/slack/bot.ts:25` - `const sessions = new Map<string, SessionState>();`
- The `IncidentState` Durable Object exists at `src/state/incident.ts` but is not being used for session storage
- Session state includes: `session`, `orchestrator`, `threadTs`

## Proposed Solutions

### Option A: Use Durable Objects for Session Storage (Recommended)

**Pros:**
- Matches the architectural intent
- Durable Objects persist state across Worker restarts
- Already have `IncidentState` Durable Object infrastructure

**Cons:**
- Requires refactoring how sessions are accessed
- Orchestrator state serialization is complex

**Effort:** Medium
**Risk:** Low

### Option B: Store Session State in D1

**Pros:**
- Simple key-value storage
- Already have D1 configured

**Cons:**
- Need to serialize/deserialize complex objects
- Slower than Durable Objects for real-time access

**Effort:** Medium
**Risk:** Low

### Option C: Use KV Storage

**Pros:**
- Simplest implementation
- Fast reads

**Cons:**
- Eventually consistent (could cause race conditions)
- 25MB value limit

**Effort:** Low
**Risk:** Medium (consistency issues)

## Recommended Action

Option A - Use Durable Objects. This is what they're designed for.

## Technical Details

**Affected files:**
- `src/slack/bot.ts` - Remove in-memory map, use Durable Object
- `src/state/incident.ts` - Add session state storage methods
- `src/index.ts` - Pass Durable Object stub to Slack handlers

## Acceptance Criteria

- [ ] Sessions survive Worker restarts
- [ ] Sessions are isolated per incident thread
- [ ] Session state is accessible from any Worker instance
- [ ] No data loss during normal operation

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during code review | In-memory state is a critical anti-pattern for Cloudflare Workers |

## Resources

- [Durable Objects documentation](https://developers.cloudflare.com/durable-objects/)
- `src/state/incident.ts` - Existing Durable Object implementation
