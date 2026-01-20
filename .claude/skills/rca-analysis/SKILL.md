# Root Cause Analysis (RCA) Skill

## Trigger
Use this skill when:
- User asks for "root cause analysis" or "RCA"
- After initial triage, deeper investigation is needed
- Incident is resolved and post-mortem analysis is required

## Workflow

### 1. Timeline Construction
Build a minute-by-minute timeline:

```
sumo_search_logs(query="*", from=incident_start-30min, to=incident_end+10min, limit=500)
```

Organize events chronologically:
- First anomaly detection
- Alert triggers
- User reports
- System responses
- Recovery steps

### 2. Hypothesis Generation
Generate 3-5 ranked hypotheses:

For each hypothesis:
1. **Description**: What could have caused this?
2. **Supporting Evidence**: What points to this cause?
3. **Refuting Evidence**: What argues against it?
4. **Testability**: How can we verify/disprove?

### 3. Evidence Collection
For each hypothesis, gather targeted evidence:

**Code Changes:**
```
github_get_blame(owner, repo, path, start_line, end_line)
github_search_code(owner, repo, query="function_name")
```

**Error Patterns:**
```
sentry_get_stacktrace(issue_id)
sumo_get_context(message_id, lines_before=20, lines_after=20)
```

**System Metrics:**
```
sumo_get_metrics(query="cpu OR memory", from, to, aggregation="avg", group_by="host")
```

### 4. Root Cause Determination
Apply the "5 Whys" technique:

1. **Why** did the service fail? → OOM error
2. **Why** was there an OOM error? → Memory leak in batch processing
3. **Why** was there a memory leak? → ArrayList grows unbounded
4. **Why** wasn't this caught? → No memory tests, missed in code review
5. **Why** wasn't there memory testing? → Not part of CI pipeline

### 5. Generate RCA Report

```markdown
# Root Cause Analysis: [Incident ID]

## Executive Summary
[1-2 paragraphs summarizing incident and root cause]

## Timeline

| Time (UTC) | Event | Source |
|------------|-------|--------|
| HH:MM | [Event description] | [Log/Alert/User] |

## Impact
- **Duration:** X hours Y minutes
- **Users Affected:** N users
- **Revenue Impact:** $X (if applicable)
- **SLA Impact:** [Description]

## Root Cause
### Primary Cause
[Detailed description of the root cause]

### Contributing Factors
1. [Factor 1]
2. [Factor 2]

### Evidence
- [Evidence 1 with source]
- [Evidence 2 with source]

## 5 Whys Analysis
1. Why...? Because...
2. Why...? Because...
3. Why...? Because...
4. Why...? Because...
5. Why...? Because...

## Hypotheses Considered

### Hypothesis 1: [Name] ✓ CONFIRMED
- Evidence for: [List]
- Evidence against: [List]
- Conclusion: [Description]

### Hypothesis 2: [Name] ✗ REJECTED
- Evidence for: [List]
- Evidence against: [List]
- Conclusion: [Description]

## Remediation
### Immediate Actions Taken
- [Action 1]
- [Action 2]

### Short-term Fixes (1-2 weeks)
- [ ] [Fix 1]
- [ ] [Fix 2]

### Long-term Improvements (1-3 months)
- [ ] [Improvement 1]
- [ ] [Improvement 2]

## Prevention
### How to prevent recurrence
1. [Prevention measure 1]
2. [Prevention measure 2]

### Monitoring improvements
1. [New alert/dashboard]
2. [New alert/dashboard]

## Lessons Learned
1. [Lesson 1]
2. [Lesson 2]

## Appendix
### Relevant Logs
[Log snippets]

### Relevant Code
[Code snippets with file:line references]

### Related Issues
- Sentry: [Links]
- GitHub: [Links]
```

## Output
Provide:
1. Confirmed root cause with evidence
2. Clear timeline of events
3. Actionable remediation steps
4. Prevention recommendations

## Example

**User:** Run RCA on incident P123456

**Agent Response:**
> 📋 **Root Cause Analysis Complete**
>
> **Root Cause:** Memory leak in `DataProcessor.process()` caused by unbounded ArrayList growth when processing large batches. Introduced in commit abc123 deployed 2 hours before incident.
>
> **5 Whys:**
> 1. Service crashed → OOM error
> 2. OOM error → Memory leak in batch processing
> 3. Memory leak → ArrayList not cleared between batches
> 4. Not cleared → Missing `list.clear()` after processing
> 5. Missing code → Rushed PR, skipped thorough review
>
> **Key Evidence:**
> - Heap dump shows 2.3GB in DataProcessor ArrayList
> - Git blame shows line 142 changed in abc123
> - No unit tests for memory in batch processing
>
> **Remediation:**
> 1. ✅ Rolled back to previous version
> 2. 🔲 Add `list.clear()` in fix PR
> 3. 🔲 Add memory profiling to CI
> 4. 🔲 Create runbook for memory issues
>
> Should I create the fix PR or generate a full RCA document?
