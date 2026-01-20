---
status: pending
priority: p1
issue_id: "002"
tags: [code-review, security, slack, authentication]
dependencies: []
---

# Missing Slack Request Signature Verification

## Problem Statement

The Slack endpoints at `/slack/events` and `/slack/interactions` do not verify the request signature from Slack. This allows:
- Attackers to forge Slack events
- Unauthorized access to incident investigation commands
- Potential for triggering destructive actions without authorization

**Impact:** Critical security vulnerability - anyone can impersonate Slack.

## Findings

- `src/index.ts` - Slack endpoints accept requests without signature verification
- Slack Bolt SDK handles this automatically when configured correctly, but current implementation bypasses it
- `SLACK_SIGNING_SECRET` is defined in env but not used for verification

## Proposed Solutions

### Option A: Use Bolt SDK's Built-in Verification (Recommended)

**Pros:**
- Bolt SDK handles signature verification automatically
- Already have `signingSecret` configured in app creation
- Most secure and maintained approach

**Cons:**
- Need to ensure Bolt is receiving raw request body

**Effort:** Low
**Risk:** Low

### Option B: Manual Signature Verification

**Pros:**
- Full control over verification process
- Can add custom logging

**Cons:**
- More code to maintain
- Risk of implementation bugs

**Effort:** Medium
**Risk:** Medium

## Recommended Action

Option A - Ensure Bolt SDK's built-in verification is working correctly.

## Technical Details

**Affected files:**
- `src/index.ts` - Verify Bolt is receiving requests correctly
- May need to adjust how requests are passed to Bolt app

**Verification process:**
1. Extract `X-Slack-Signature` and `X-Slack-Request-Timestamp` headers
2. Verify timestamp is within 5 minutes
3. Compute HMAC-SHA256 of `v0:{timestamp}:{body}`
4. Compare with provided signature

## Acceptance Criteria

- [ ] Invalid signatures are rejected with 401
- [ ] Stale requests (>5min) are rejected
- [ ] All Slack endpoints verify signatures
- [ ] Verification errors are logged for monitoring

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-01-20 | Identified during security review | Always verify webhook signatures |

## Resources

- [Slack Request Verification](https://api.slack.com/authentication/verifying-requests-from-slack)
- [Bolt SDK Request Verification](https://slack.dev/bolt-js/concepts#request-verification)
