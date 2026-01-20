---
status: pending
priority: p1
issue_id: "006"
tags: [code-review, performance, sumo-logic, blocking]
dependencies: []
---

# Sumo Logic Blocking Polling Pattern

## Problem Statement

The Sumo Logic search implementation at `src/integrations/sumologic.ts:212-254` uses a blocking `while` loop to poll for job completion:
```typescript
while (status.state !== 'DONE GATHERING RESULTS') {
  await new Promise(resolve => setTimeout(resolve, 2000));
  status = await this.getJobStatus(job.id);
}
```

This blocks the Worker for potentially long periods (Sumo searches can take 30-60 seconds), which:
- Blocks the entire request handling
- Can hit Cloudflare's CPU time limits
- Provides poor user experience
- Prevents concurrent request handling

**Impact:** System becomes unresponsive during log searches.

## Findings

- `src/integrations/sumologic.ts:212-254` - Blocking while loop
- 2-second polling interval
- No timeout mechanism
- Cloudflare Workers have 30-second CPU time limit (50ms on free tier)

## Proposed Solutions

### Option A: Async Job Pattern with Durable Objects (Recommended)

**Pros:**
- Non-blocking
- Survives Worker restarts
- Can notify via Slack when complete

**Cons:**
- More complex architecture
- Requires callback mechanism

**Effort:** High
**Risk:** Medium

### Option B: Queues + Scheduled Workers

**Pros:**
- Clean separation of concerns
- Built-in retry logic

**Cons:**
- Additional infrastructure
- More moving parts

**Effort:** High
**Risk:** Medium

### Option C: Return Job ID Immediately, Poll from Client

**Pros:**
- Simple to implement
- No blocking
- User can see "searching..." status

**Cons:**
- Requires client-side polling logic
- More Slack message updates

**Effort:** Medium
**Risk:** Low

## Recommended Action

Option C for MVP - Return job ID immediately and post results when ready.

## Technical Details

**Affected files:**
- `src/integrations/sumologic.ts` - Refactor search to async pattern
- `src/agent/orchestrator.ts` - Handle async tool results
- `src/slack/bot.ts` - Update messages when results arrive

**New pattern:**
1. Start Sumo job, return job ID immediately
2. Post "Searching logs..." message to Slack
3. Use Durable Object alarm to poll job status
4. Update Slack message when results are ready

## Acceptance Criteria

- [ ] Log searches don't block request handling
- [ ] Users see "searching..." status immediately
- [ ] Results are posted when available
- [ ] Timeout after 5 minutes with error message

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during performance review | Never block Workers with long-running operations |

## Resources

- [Durable Object Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/)
- [Sumo Logic Job API](https://help.sumologic.com/APIs/Search-Job-API)
