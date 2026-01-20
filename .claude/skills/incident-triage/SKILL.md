# Incident Triage Skill

## Trigger
Use this skill when triaging a new incident alert. Activate when:
- A PagerDuty alert is received
- User asks to "investigate" or "triage" an incident
- An incident ID is mentioned

## Workflow

### 1. Gather Context (AUTONOMOUS)
Execute these tools to collect information:

1. **PagerDuty Alert Details**
   ```
   pagerduty_get_incident(incident_id)
   pagerduty_list_alerts(service_id, since=incident_time-15min)
   ```

2. **Log Analysis**
   ```
   sumo_search_errors(incident_time, window_minutes=15, services=[affected_services])
   sumo_search_logs(query="error OR exception", from=incident_time-15min, to=incident_time+5min)
   ```

3. **Error Correlation**
   ```
   sentry_correlate_incident(incident_time, project_slugs=[affected_projects])
   sentry_get_issue(issue_id) // For top correlated issues
   ```

4. **Recent Changes**
   ```
   github_get_deployments(owner, repo, environment="production", limit=5)
   github_get_commit(sha) // For recent deployment commits
   ```

### 2. Correlate & Analyze
Build a mental model:
- What services are affected?
- When did symptoms start?
- What changed recently (deployments)?
- Are there related errors in Sentry?
- What patterns appear in logs?

### 3. Classify Severity
Determine severity based on:

| Severity | Criteria |
|----------|----------|
| P1 | Customer-facing impact, data loss risk, complete outage |
| P2 | Partial degradation, specific feature broken |
| P3 | Internal tooling, non-critical service |
| P4 | Cosmetic, logging issues, minor bugs |

### 4. Generate Triage Report
Output format:

```
## Incident Triage: [Incident Title]

### Summary
[2-3 sentence executive summary]

### Affected Services
- [Service 1]: [Impact description]
- [Service 2]: [Impact description]

### Timeline
- [Time]: First alert triggered
- [Time]: [Key event]
- [Time]: [Key event]

### Root Cause Hypothesis
**Primary hypothesis:** [Description]
- Evidence: [List supporting evidence]
- Confidence: [High/Medium/Low]

**Alternative hypotheses:**
1. [Alternative 1]
2. [Alternative 2]

### Recent Changes
- [Deployment 1]: [Description]
- [Deployment 2]: [Description]

### Correlated Errors
- Sentry [Issue ID]: [Title] (X occurrences)

### Recommended Actions
1. [Action 1]
2. [Action 2]
3. [Action 3]

### Suggested Owner
[Team/Person] - [Reason]
```

## Output
Always provide:
1. A brief summary (for Slack)
2. Severity classification
3. Root cause hypothesis with evidence
4. Clear next steps

## Example

**User:** Investigate P123456

**Agent Response:**
> 🔍 **Triage Complete for P123456**
>
> **Summary:** High CPU on production-api-1 caused by memory leak in DataProcessor introduced in deploy abc123 (2 hours ago).
>
> **Severity:** P2 - Service degraded but not fully down
>
> **Root Cause:** OutOfMemoryError in DataProcessor.process() correlates with deploy of commit abc123 which modified batch processing logic.
>
> **Evidence:**
> - Sumo logs show 156 OOM errors since 14:30
> - Sentry issue API-1234 has 89 affected users
> - Deploy abc123 touched DataProcessor.java
>
> **Next Steps:**
> 1. Acknowledge incident
> 2. Consider rollback to previous version
> 3. If not rolling back, scale up instances
>
> Want me to create a fix PR or rollback?
