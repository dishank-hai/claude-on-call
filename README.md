# Claude on Call 🤖🚨

An AI-powered on-call incident triage agent built on the Claude Agent SDK. Inspired by [Ramp's Inspect Agent](https://builders.ramp.com/post/why-we-built-our-background-agent).

## Features

- **🔍 Automated Triage**: Automatically gathers context from PagerDuty, Sumo Logic, Sentry, and GitHub
- **🤝 Multiplayer**: Real-time collaboration with multiple engineers, individual attribution
- **🔐 Approval Gates**: Human-in-the-loop for destructive actions
- **📊 Audit Trail**: Tamper-evident logging of all actions
- **🔄 Handoffs**: Automated shift handoff summaries
- **💬 Slack Native**: Lives as a Slackbot in your incident channels

## Architecture

```
Slack App → Cloudflare Worker → Durable Object (Session State)
                ↓
           Claude Agent SDK
                ↓
    ┌───────────┬───────────┬───────────┬───────────┐
    │ PagerDuty │ Sumo Logic│  Sentry   │  GitHub   │
    │    SDK    │    SDK    │    SDK    │    SDK    │
    └───────────┴───────────┴───────────┴───────────┘
```

## Quick Start

### Prerequisites

- Node.js 20+
- Cloudflare account with Workers, D1, R2, and Durable Objects
- Slack App with appropriate permissions
- API keys for PagerDuty, Sumo Logic, Sentry, GitHub
- Anthropic API key

### Installation

```bash
# Clone and install
cd claude-on-call
npm install

# Configure secrets
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put SLACK_BOT_TOKEN
wrangler secret put SLACK_SIGNING_SECRET
wrangler secret put SLACK_APP_TOKEN
wrangler secret put PAGERDUTY_API_KEY
wrangler secret put SUMO_ACCESS_ID
wrangler secret put SUMO_ACCESS_KEY
wrangler secret put SENTRY_AUTH_TOKEN
wrangler secret put GITHUB_APP_ID
wrangler secret put GITHUB_PRIVATE_KEY

# Create D1 database
wrangler d1 create claude-on-call-cache
# Update wrangler.toml with database_id

# Create R2 bucket
wrangler r2 bucket create claude-on-call-audit

# Deploy
wrangler deploy
```

### Local Development

```bash
# Use mock implementations
npm run dev

# The worker will start on localhost:8787
```

## Usage

### Slack Commands

Mention the bot in any channel:

```
@Claude on Call investigate P123456
@Claude on Call status
@Claude on Call search logs "OutOfMemoryError"
@Claude on Call check sentry
@Claude on Call handoff @engineer
@Claude on Call summarize
```

### Approval Workflow

When Claude wants to perform a write action:

1. Claude posts an approval request
2. Click "Approve" or "Reject"
3. Or reply with `approve` / `reject`

### Approval Levels

| Level | Actions | Who Can Approve |
|-------|---------|-----------------|
| AUTONOMOUS | Read operations | No approval needed |
| NOTIFY | Acknowledge, add note | Notified, not blocked |
| SINGLE_APPROVAL | Create PR, escalate | Any team member |
| COMMANDER_APPROVAL | Resolve, merge PR | Incident commander only |
| PROHIBITED | Delete, disable | Cannot be performed |

## Project Structure

```
claude-on-call/
├── src/
│   ├── index.ts              # Worker entry point
│   ├── types.ts              # TypeScript types
│   ├── agent/
│   │   └── orchestrator.ts   # Claude agent loop
│   ├── integrations/
│   │   ├── index.ts          # Tool definitions
│   │   ├── pagerduty.ts      # PagerDuty SDK
│   │   ├── sumologic.ts      # Sumo Logic SDK
│   │   ├── sentry.ts         # Sentry SDK
│   │   └── github.ts         # GitHub SDK
│   ├── slack/
│   │   ├── bot.ts            # Slack Bolt app
│   │   └── blocks.ts         # Block Kit UI
│   ├── state/
│   │   └── incident.ts       # Durable Object
│   ├── multiplayer/
│   │   ├── session.ts        # Session management
│   │   └── handoff.ts        # Handoff automation
│   └── safety/
│       ├── approval.ts       # Approval gates
│       ├── circuit-breaker.ts
│       └── audit.ts          # Audit logging
├── .claude/
│   └── skills/
│       ├── incident-triage/
│       ├── rca-analysis/
│       └── fix-generation/
├── wrangler.toml
└── package.json
```

## Skills

### incident-triage
Automated incident triage workflow:
1. Gather context from all sources
2. Correlate errors and deployments
3. Classify severity
4. Generate triage report

### rca-analysis
Root cause analysis workflow:
1. Build timeline
2. Generate hypotheses
3. Collect evidence
4. Apply 5 Whys
5. Generate RCA document

### fix-generation
Code fix generation workflow:
1. Understand the bug
2. Design minimal fix
3. Present for approval
4. Create PR

## Configuration

### Environment Variables

| Variable | Description |
|----------|-------------|
| `ANTHROPIC_API_KEY` | Claude API key |
| `SLACK_BOT_TOKEN` | Slack bot OAuth token |
| `SLACK_SIGNING_SECRET` | Slack request signing secret |
| `SLACK_APP_TOKEN` | Slack app-level token (for Socket Mode) |
| `PAGERDUTY_API_KEY` | PagerDuty API token |
| `SUMO_ACCESS_ID` | Sumo Logic access ID |
| `SUMO_ACCESS_KEY` | Sumo Logic access key |
| `SENTRY_AUTH_TOKEN` | Sentry auth token |
| `GITHUB_APP_ID` | GitHub App ID |
| `GITHUB_PRIVATE_KEY` | GitHub App private key |

### wrangler.toml

```toml
name = "claude-on-call"
main = "src/index.ts"
compatibility_date = "2024-12-01"

[[durable_objects.bindings]]
name = "INCIDENT_STATE"
class_name = "IncidentState"

[[d1_databases]]
binding = "DB"
database_name = "claude-on-call-cache"
database_id = "your-database-id"

[[r2_buckets]]
binding = "AUDIT_LOGS"
bucket_name = "claude-on-call-audit"
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check |
| `/slack/events` | POST | Slack events webhook |
| `/slack/interactions` | POST | Slack interactions webhook |
| `/api/incidents/:id` | GET | Get incident state |
| `/api/incidents/:id/session` | POST | Create/update session |
| `/api/incidents/:id/timeline` | GET/POST | Timeline management |
| `/api/incidents/:id/handoff` | POST | Execute handoff |
| `/api/incidents/:id/audit` | GET | Get audit log |
| `/api/admin/init-db` | POST | Initialize D1 schema |

## Safety Features

### Circuit Breaker
Automatically pauses agent operations when:
- >10 failures in 30 seconds
- >3 rollbacks in 30 seconds
- >50% rejection rate

### Audit Logging
- All actions logged with checksums
- Stored in R2 for durability
- Queryable via D1 for fast access
- 90-day retention

### Approval Gates
- Configurable per-tool approval levels
- 5-minute expiration on approval requests
- Commander-only actions for critical operations

## Development

```bash
# Type checking
npm run typecheck

# Linting
npm run lint

# Testing
npm run test

# Format
npm run format
```

## License

MIT

---

Built with ❤️ using [Claude Agent SDK](https://docs.anthropic.com/en/docs/agents) and [Cloudflare Workers](https://workers.cloudflare.com)
