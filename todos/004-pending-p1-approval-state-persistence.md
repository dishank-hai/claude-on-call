---
status: pending
priority: p1
issue_id: "004"
tags: [code-review, security, approval-gates, data-loss]
dependencies: ["001"]
---

# Approval Gate State Not Persisted

## Problem Statement

Pending approval requests are stored in an in-memory `Map` at `src/safety/approval.ts:16`:
```typescript
const pendingApprovals = new Map<string, ApprovalRequest>();
```

This means:
- Pending approvals are lost on Worker restart
- Users could bypass approval gates by waiting for restart
- Critical safety mechanism is unreliable

**Impact:** Safety controls can be bypassed, allowing unapproved destructive actions.

## Findings

- `src/safety/approval.ts:16` - In-memory storage
- Approval requests have 5-minute expiry but don't survive restarts
- No persistence mechanism for pending approvals
- Related to Issue #001 (session state persistence)

## Proposed Solutions

### Option A: Store in Durable Object (Recommended)

**Pros:**
- Consistent with session state fix
- Survives restarts
- Can be co-located with incident state

**Cons:**
- Requires passing Durable Object stub

**Effort:** Low (if #001 is done first)
**Risk:** Low

### Option B: Store in D1

**Pros:**
- Queryable
- Can audit all approvals

**Cons:**
- More complex schema
- Slower than Durable Objects

**Effort:** Medium
**Risk:** Low

## Recommended Action

Option A - Store in the same Durable Object as session state.

## Technical Details

**Affected files:**
- `src/safety/approval.ts` - Refactor to use persistent storage
- `src/state/incident.ts` - Add approval storage methods

**New Durable Object methods:**
```typescript
async createApprovalRequest(request: ApprovalRequest): Promise<void>
async getApprovalRequest(requestId: string): Promise<ApprovalRequest | null>
async resolveApprovalRequest(requestId: string, approved: boolean, approvedBy: string): Promise<void>
```

## Acceptance Criteria

- [ ] Pending approvals survive Worker restarts
- [ ] Expired approvals are cleaned up
- [ ] Approval resolution is atomic
- [ ] Audit trail maintained for all approvals

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during security review | Safety-critical state must be persisted |

## Resources

- Related: #001 (Session State Persistence)
