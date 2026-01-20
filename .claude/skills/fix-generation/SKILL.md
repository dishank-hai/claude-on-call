# Fix Generation Skill

## Trigger
Use this skill when:
- Root cause is identified and a code fix is needed
- User asks to "create a fix" or "generate a PR"
- Incident can be resolved with a code change

## Prerequisites
Before generating a fix:
1. ✅ Root cause must be identified
2. ✅ Affected file(s) must be known
3. ✅ Fix approach must be clear
4. ✅ User approval is required before PR creation

## Workflow

### 1. Understand the Bug
Read and analyze the affected code:

```
github_get_file(owner, repo, path)
github_get_blame(owner, repo, path, start_line, end_line)
sentry_get_stacktrace(issue_id)
```

Questions to answer:
- What is the expected behavior?
- What is the actual behavior?
- What code path leads to the bug?
- Are there related tests?

### 2. Design the Fix
Principles:
- **Minimal change**: Only fix the bug, don't refactor
- **Safe**: Consider edge cases and regressions
- **Tested**: Include test updates if possible
- **Documented**: Add comments explaining the fix

Consider:
- Could this fix break other functionality?
- Are there similar bugs elsewhere?
- Should this be a hotfix or go through normal process?

### 3. Present Fix Proposal
Before creating PR, present the plan:

```markdown
## Proposed Fix for [Incident ID]

### Problem
[Brief description of the bug]

### Solution
[Description of the fix approach]

### Files to Change
1. `path/to/file.ext` - [Change description]
2. `path/to/test.ext` - [Test changes]

### Code Changes

**Before:**
```[language]
// Current buggy code
```

**After:**
```[language]
// Fixed code
```

### Risk Assessment
- **Regression risk:** Low/Medium/High
- **Testing coverage:** [Description]
- **Rollback plan:** [Description]

### Approval Required
This will create a PR. Do you want to proceed?
```

### 4. Generate PR (Requires SINGLE_APPROVAL)

Only after explicit approval:

```
github_create_pr(
  owner,
  repo,
  incident_id,
  title="fix: [Brief description]",
  body="[Detailed PR description]",
  files=[
    { path: "path/to/file.ext", content: "..." }
  ]
)
```

PR title format: `fix(scope): description [INCIDENT-ID]`

PR body format:
```markdown
## Summary
[What this PR fixes]

## Root Cause
[Brief explanation of why the bug occurred]

## Solution
[What changes were made and why]

## Testing
- [ ] Unit tests updated
- [ ] Manual testing performed
- [ ] Regression testing considered

## Related
- Incident: [Link to PagerDuty]
- Sentry: [Link to Sentry issue]

---
🤖 *Created by Claude on Call*
Incident: [ID]
```

### 5. Post-PR Actions
After PR creation:

1. **Notify in Slack thread**
   - Link to PR
   - Summary of changes
   - Request reviewer

2. **Update incident**
   ```
   pagerduty_add_note(incident_id, "Fix PR created: [URL]")
   ```

3. **Track in timeline**
   - Add timeline entry for PR creation

## Output
Provide:
1. Clear explanation of the fix
2. Code diff preview
3. Risk assessment
4. PR link (after approval)

## Safety Rules
1. **NEVER** auto-merge PRs
2. **ALWAYS** require human approval before PR creation
3. **NEVER** commit directly to main/master
4. **ALWAYS** create a feature branch
5. **NEVER** include secrets or credentials in commits

## Example

**User:** Create a fix for the memory leak

**Agent Response:**
> 🔧 **Fix Proposal for P123456**
>
> **Problem:** `DataProcessor.process()` doesn't clear the ArrayList between batches, causing memory to grow unbounded.
>
> **Solution:** Add `this.processedItems.clear()` at the end of each batch processing cycle.
>
> **File:** `src/service/DataProcessor.java:142`
>
> **Before:**
> ```java
> public void process(List<Item> batch) {
>     for (Item item : batch) {
>         this.processedItems.add(transform(item));
>     }
>     flush();
> }
> ```
>
> **After:**
> ```java
> public void process(List<Item> batch) {
>     for (Item item : batch) {
>         this.processedItems.add(transform(item));
>     }
>     flush();
>     this.processedItems.clear(); // Fix: prevent memory leak
> }
> ```
>
> **Risk:** Low - single line addition, only affects cleanup
>
> ⚠️ **Approval required** to create PR. Reply "approve" to proceed.

**User:** approve

**Agent Response:**
> ✅ **PR Created**
>
> **PR #1234:** fix(api): clear processedItems after batch flush [P123456]
> https://github.com/example/repo/pull/1234
>
> **Next steps:**
> 1. Review the PR
> 2. Run CI checks
> 3. Merge when ready
> 4. Monitor for issues after deploy
>
> I've added a note to the PagerDuty incident linking to this PR.
