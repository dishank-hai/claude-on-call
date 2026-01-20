# Claude on Call

An AI-powered on-call incident triage agent built on the Claude Agent SDK. Inspired by [Ramp's Inspect Agent](https://builders.ramp.com/post/why-we-built-our-background-agent).

## Table of Contents

- [Features](#features)
- [Architecture](#architecture)
- [Current Status](#current-status)
- [Prerequisites](#prerequisites)
- [Slack App Setup](#slack-app-setup)
- [Cloudflare Setup](#cloudflare-setup)
- [Configuration](#configuration)
- [Local Development](#local-development)
- [Deployment](#deployment)
- [Usage](#usage)
- [Project Structure](#project-structure)
- [API Reference](#api-reference)
- [Safety Features](#safety-features)
- [What's Left to Build](#whats-left-to-build)
- [Known Limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

---

## Features

### Implemented

- **Automated Triage**: Gathers context from PagerDuty, Sumo Logic, Sentry, and GitHub
- **Multiplayer Sessions**: Real-time collaboration with multiple engineers, individual attribution
- **Approval Gates**: Human-in-the-loop for destructive actions (5-level approval matrix)
- **Audit Trail**: Tamper-evident logging with checksums stored in R2
- **Handoff Summaries**: Automated shift handoff with context preservation
- **Slack Native**: Lives as a Slackbot in your incident channels
- **Session Persistence**: Sessions survive Worker restarts via Durable Objects
- **Rate Limiting**: Protection against abuse (100 req/min, 50 turns/session)
- **Circuit Breaker**: Auto-pauses on repeated failures

### Integration SDKs

| Integration | Read | Write | Status |
|-------------|------|-------|--------|
| PagerDuty | Get incidents, alerts, services | Acknowledge, resolve, add notes | Mock ready |
| Sumo Logic | Search logs, get metrics | - | Mock ready |
| Sentry | Get issues, events, stacktraces | Resolve, assign | Mock ready |
| GitHub | Get files, PRs, commits, blame | Create PRs, branches | Mock ready |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              Slack Workspace                              │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐                       │
│  │ #incidents  │  │ #oncall     │  │ #alerts     │                       │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘                       │
└─────────┼────────────────┼────────────────┼─────────────────────────────┘
          │                │                │
          └────────────────┼────────────────┘
                           │ @Claude on Call
                           ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                        Cloudflare Edge Network                           │
│  ┌─────────────────────────────────────────────────────────────────┐    │
│  │                     Cloudflare Worker                            │    │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐           │    │
│  │  │ Rate Limiter │  │  API Auth    │  │ Env Validator│           │    │
│  │  └──────────────┘  └──────────────┘  └──────────────┘           │    │
│  │                           │                                      │    │
│  │  ┌────────────────────────▼────────────────────────┐            │    │
│  │  │              Slack Bolt SDK (Socket Mode)        │            │    │
│  │  │  • Event handlers (app_mention)                  │            │    │
│  │  │  • Button actions (approve/reject)               │            │    │
│  │  │  • Command parsing                               │            │    │
│  │  └────────────────────────┬────────────────────────┘            │    │
│  │                           │                                      │    │
│  │  ┌────────────────────────▼────────────────────────┐            │    │
│  │  │              Agent Orchestrator                  │            │    │
│  │  │  • Claude API (claude-sonnet-4-20250514)               │            │    │
│  │  │  • Tool execution loop                           │            │    │
│  │  │  • Approval gate checks                          │            │    │
│  │  │  • Circuit breaker                               │            │    │
│  │  └──────┬─────────────────┬─────────────────┬──────┘            │    │
│  │         │                 │                 │                    │    │
│  │  ┌──────▼──────┐  ┌───────▼───────┐  ┌─────▼─────┐              │    │
│  │  │  PagerDuty  │  │  Sumo Logic   │  │  Sentry   │              │    │
│  │  │     SDK     │  │     SDK       │  │    SDK    │              │    │
│  │  └─────────────┘  └───────────────┘  └───────────┘              │    │
│  │         │                                    │                   │    │
│  │  ┌──────▼──────┐                     ┌──────▼──────┐            │    │
│  │  │   GitHub    │                     │   Audit     │            │    │
│  │  │     SDK     │                     │   Logger    │            │    │
│  │  └─────────────┘                     └─────────────┘            │    │
│  └─────────────────────────────────────────────────────────────────┘    │
│                                                                          │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐       │
│  │  Durable Object  │  │    D1 Database   │  │    R2 Bucket     │       │
│  │  (Session State) │  │  (Cache/Audit)   │  │  (Audit Logs)    │       │
│  └──────────────────┘  └──────────────────┘  └──────────────────┘       │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## Current Status

**Version**: 0.1.0 (MVP)

| Component | Status | Notes |
|-----------|--------|-------|
| Core Agent Loop | Complete | Agentic loop with tool execution |
| Slack Integration | Complete | Socket Mode, Block Kit UI |
| Session Management | Complete | Persisted in Durable Objects |
| Approval Gates | Complete | 5-level matrix, button actions |
| PagerDuty SDK | Mock Only | Real API integration needed |
| Sumo Logic SDK | Mock Only | Real API integration needed |
| Sentry SDK | Mock Only | Real API integration needed |
| GitHub SDK | Mock Only | Real API integration needed |
| Audit Logging | Complete | R2 storage with checksums |
| Circuit Breaker | Complete | Auto-pause on failures |
| Rate Limiting | Complete | Per-IP and per-session limits |
| Test Coverage | Minimal | Infrastructure ready, tests needed |

---

## Prerequisites

### Required Accounts

1. **Cloudflare Account** (free tier works)
   - Workers (serverless compute)
   - D1 (SQLite database)
   - R2 (object storage)
   - Durable Objects (stateful coordination)

2. **Slack Workspace** (admin access to create apps)

3. **Anthropic Account** for Claude API access

### Optional Integration Accounts

4. **PagerDuty** - Incident management
5. **Sumo Logic** - Log aggregation
6. **Sentry** - Error tracking
7. **GitHub** - Code repository access

### Local Development

- Node.js 20+
- npm or yarn
- Wrangler CLI (`npm install -g wrangler`)

---

## Slack App Setup

### Step 1: Create the App

1. Go to [api.slack.com/apps](https://api.slack.com/apps)
2. Click **Create New App** → **From scratch**
3. **App Name**: `Claude on Call` (or your choice)
4. **Workspace**: Select your workspace
5. Click **Create App**

### Step 2: Configure Bot Permissions

Navigate to **OAuth & Permissions** → **Scopes** → **Bot Token Scopes**

Add these scopes:

| Scope | Purpose |
|-------|---------|
| `app_mentions:read` | React when someone @mentions the bot |
| `chat:write` | Send messages to channels |
| `channels:history` | Read messages in public channels |
| `groups:history` | Read messages in private channels |
| `im:history` | Read direct messages |
| `users:read` | Get user information for attribution |
| `reactions:write` | Add emoji reactions (for status indicators) |
| `files:write` | Upload files (for reports) |

### Step 3: Enable Socket Mode

1. Navigate to **Socket Mode** in the left sidebar
2. Toggle **Enable Socket Mode** to ON
3. Click **Generate** to create an App-Level Token
4. **Token Name**: `socket-mode`
5. **Scopes**: Add `connections:write`
6. Click **Generate**
7. **Copy the token** → This is your `SLACK_APP_TOKEN` (starts with `xapp-`)

### Step 4: Subscribe to Events

1. Navigate to **Event Subscriptions**
2. Toggle **Enable Events** to ON
3. Under **Subscribe to bot events**, add:
   - `app_mention` - When someone @mentions the bot
   - `message.channels` (optional) - All channel messages
   - `message.groups` (optional) - All private channel messages

### Step 5: Enable Interactivity

1. Navigate to **Interactivity & Shortcuts**
2. Toggle **Interactivity** to ON
3. **Request URL**: Leave blank (Socket Mode handles this)

### Step 6: Install to Workspace

1. Navigate to **Install App**
2. Click **Install to Workspace**
3. Review permissions and click **Allow**
4. **Copy the Bot User OAuth Token** → This is your `SLACK_BOT_TOKEN` (starts with `xoxb-`)

### Step 7: Get Signing Secret

1. Navigate to **Basic Information**
2. Scroll to **App Credentials**
3. **Copy the Signing Secret** → This is your `SLACK_SIGNING_SECRET`

### Summary of Slack Tokens

| Token | Starts With | Where to Find |
|-------|-------------|---------------|
| `SLACK_BOT_TOKEN` | `xoxb-` | OAuth & Permissions → Bot User OAuth Token |
| `SLACK_APP_TOKEN` | `xapp-` | Basic Information → App-Level Tokens |
| `SLACK_SIGNING_SECRET` | (hex string) | Basic Information → Signing Secret |

---

## Cloudflare Setup

### Step 1: Install Wrangler

```bash
npm install -g wrangler
```

### Step 2: Login to Cloudflare

```bash
wrangler login
```

This opens a browser to authenticate with your Cloudflare account.

### Step 3: Create D1 Database

```bash
wrangler d1 create claude-on-call-db
```

Output will show:
```
✅ Successfully created DB 'claude-on-call-db'

[[d1_databases]]
binding = "DB"
database_name = "claude-on-call-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

**Copy the `database_id`** and update `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "claude-on-call-db"
database_id = "YOUR_DATABASE_ID_HERE"
```

### Step 4: Create R2 Bucket

```bash
wrangler r2 bucket create claude-on-call-audit
```

### Step 5: Add Secrets

```bash
# Required
wrangler secret put ANTHROPIC_API_KEY
wrangler secret put SLACK_BOT_TOKEN
wrangler secret put SLACK_SIGNING_SECRET
wrangler secret put SLACK_APP_TOKEN
wrangler secret put API_KEY  # Generate any secure random string

# Optional (for real integrations)
wrangler secret put PAGERDUTY_API_KEY
wrangler secret put SUMO_ACCESS_ID
wrangler secret put SUMO_ACCESS_KEY
wrangler secret put SENTRY_AUTH_TOKEN
wrangler secret put GITHUB_APP_ID
wrangler secret put GITHUB_PRIVATE_KEY
```

### Step 6: Initialize Database Schema

After deploying, initialize the D1 schema:

```bash
curl -X POST https://your-worker.your-subdomain.workers.dev/api/admin/init-db \
  -H "X-API-Key: YOUR_API_KEY"
```

---

## Configuration

### Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | Yes | Claude API key from console.anthropic.com |
| `SLACK_BOT_TOKEN` | Yes | Bot User OAuth Token (xoxb-...) |
| `SLACK_SIGNING_SECRET` | Yes | Request signing secret |
| `SLACK_APP_TOKEN` | Yes | App-level token for Socket Mode (xapp-...) |
| `API_KEY` | Yes | Your API key for /api/* endpoints |
| `PAGERDUTY_API_KEY` | No | PagerDuty API token |
| `SUMO_ACCESS_ID` | No | Sumo Logic access ID |
| `SUMO_ACCESS_KEY` | No | Sumo Logic access key |
| `SENTRY_AUTH_TOKEN` | No | Sentry auth token |
| `GITHUB_APP_ID` | No | GitHub App ID |
| `GITHUB_PRIVATE_KEY` | No | GitHub App private key (PEM format) |
| `USE_MOCKS` | No | Set to "true" to use mock implementations |
| `ENVIRONMENT` | No | "development" or "production" |

### wrangler.toml

```toml
name = "claude-on-call"
main = "src/index.ts"
compatibility_date = "2024-12-01"

[vars]
ENVIRONMENT = "production"
USE_MOCKS = "false"

[[durable_objects.bindings]]
name = "INCIDENT_STATE"
class_name = "IncidentState"

[[migrations]]
tag = "v1"
new_classes = ["IncidentState"]

[[d1_databases]]
binding = "DB"
database_name = "claude-on-call-db"
database_id = "YOUR_DATABASE_ID"

[[r2_buckets]]
binding = "AUDIT_LOGS"
bucket_name = "claude-on-call-audit"
```

---

## Local Development

### Setup

```bash
# Clone the repository
git clone <your-repo-url>
cd claude-on-call

# Install dependencies
npm install

# Create local secrets file
cat > .dev.vars << 'EOF'
ANTHROPIC_API_KEY=sk-ant-api03-...
SLACK_BOT_TOKEN=xoxb-...
SLACK_SIGNING_SECRET=...
SLACK_APP_TOKEN=xapp-...
API_KEY=local-dev-key
USE_MOCKS=true
ENVIRONMENT=development
EOF
```

### Run Locally

```bash
# Start the development server
npm run dev

# The worker runs at http://localhost:8787
```

### Development Commands

```bash
# Type checking
npm run typecheck

# Linting
npm run lint

# Fix lint errors
npm run lint:fix

# Run tests
npm test

# Format code
npm run format
```

### Testing with Mock Data

Set `USE_MOCKS=true` in `.dev.vars` to use mock implementations for all integrations. This lets you develop without real API keys.

---

## Deployment

### First Deployment

```bash
# Ensure wrangler.toml has your database_id
# Ensure all secrets are set

# Deploy to Cloudflare
wrangler deploy

# Initialize the database
curl -X POST https://claude-on-call.YOUR_SUBDOMAIN.workers.dev/api/admin/init-db \
  -H "X-API-Key: YOUR_API_KEY"
```

### Subsequent Deployments

```bash
wrangler deploy
```

### Verify Deployment

```bash
# Health check
curl https://claude-on-call.YOUR_SUBDOMAIN.workers.dev/health

# Should return:
# {"status":"healthy","version":"0.1.0","environment":"production"}
```

---

## Usage

### Invite Bot to Channel

In any Slack channel:
```
/invite @Claude on Call
```

### Commands

| Command | Description |
|---------|-------------|
| `@Claude on Call help` | Show available commands |
| `@Claude on Call investigate INC-12345` | Start investigating an incident |
| `@Claude on Call status` | Show current investigation status |
| `@Claude on Call handoff @engineer` | Hand off to another engineer |
| `@Claude on Call approve` | Approve pending action |
| `@Claude on Call reject` | Reject pending action |

### Example Conversation

```
You: @Claude on Call investigate INC-12345

Claude on Call: 🔍 Starting investigation for INC-12345...

I'm gathering context from your systems:
• Fetching incident details from PagerDuty
• Searching logs in Sumo Logic
• Checking for related Sentry errors
• Looking for recent deployments in GitHub

📊 Initial Findings:
**Incident**: API latency spike affecting /api/users endpoint
**Triggered**: 5 minutes ago
**Service**: user-service
**Severity**: P2

**Log Analysis**:
Found 847 errors in the last 10 minutes matching "connection timeout"

**Sentry Issues**:
• SENTRY-4521: "Redis connection pool exhausted" (342 events)

**Recent Deployments**:
• PR #1234 merged 15 minutes ago: "Update Redis connection settings"

🎯 **Hypothesis**: The recent deployment changed Redis connection pool settings,
causing connection exhaustion under load.

**Recommended Actions**:
1. Check Redis connection pool metrics
2. Consider rolling back PR #1234
3. Scale Redis cluster if needed

Would you like me to create a rollback PR? (requires approval)
```

### Approval Workflow

When Claude wants to perform a write action:

1. Claude posts an approval request with details
2. Click the **Approve** or **Reject** button
3. Or reply with `@Claude on Call approve` or `reject`

### Approval Levels

| Level | Actions | Who Can Approve |
|-------|---------|-----------------|
| AUTONOMOUS | Read data, search logs | No approval needed |
| NOTIFY | Add notes, acknowledge | Notified but not blocked |
| SINGLE_APPROVAL | Create PR, escalate | Any session participant |
| COMMANDER_APPROVAL | Resolve incident, merge PR | Incident commander only |
| PROHIBITED | Delete resources, disable services | Cannot be performed |

---

## Project Structure

```
claude-on-call/
├── src/
│   ├── index.ts                 # Worker entry point, routes, middleware
│   ├── types.ts                 # TypeScript type definitions
│   ├── errors.ts                # Custom error classes
│   ├── config.ts                # Environment validation
│   ├── validation.ts            # Zod input schemas
│   │
│   ├── agent/
│   │   └── orchestrator.ts      # Claude agent loop (590 lines)
│   │                            # - Message handling
│   │                            # - Tool execution
│   │                            # - Approval integration
│   │                            # - Circuit breaker checks
│   │
│   ├── integrations/
│   │   ├── index.ts             # Tool definitions, integration factory
│   │   ├── pagerduty.ts         # PagerDuty SDK (422 lines)
│   │   ├── sumologic.ts         # Sumo Logic SDK (438 lines)
│   │   ├── sentry.ts            # Sentry SDK (477 lines)
│   │   └── github.ts            # GitHub SDK (652 lines)
│   │
│   ├── slack/
│   │   ├── bot.ts               # Slack Bolt app (577 lines)
│   │   │                        # - Event handlers
│   │   │                        # - Button actions
│   │   │                        # - Session management
│   │   └── blocks.ts            # Block Kit UI components (474 lines)
│   │                            # - Incident cards
│   │                            # - Approval requests
│   │                            # - Status indicators
│   │
│   ├── state/
│   │   └── incident.ts          # Durable Object (477 lines)
│   │                            # - Session storage
│   │                            # - Timeline tracking
│   │                            # - Hypothesis management
│   │                            # - Approval persistence
│   │
│   ├── multiplayer/
│   │   ├── session.ts           # Session management (398 lines)
│   │   └── handoff.ts           # Handoff automation (250 lines)
│   │
│   ├── safety/
│   │   ├── approval.ts          # Approval gates (246 lines)
│   │   ├── circuit-breaker.ts   # Failure protection (247 lines)
│   │   └── audit.ts             # Audit logging (342 lines)
│   │
│   └── utils/
│       ├── fetch.ts             # Timeout + retry utilities
│       └── logger.ts            # Sanitized logging
│
├── test/
│   └── unit/
│       └── safety/
│           └── approval.test.ts # Approval gate tests
│
├── .claude/
│   └── skills/
│       ├── incident-triage/     # Triage workflow skill
│       │   └── SKILL.md
│       ├── rca-analysis/        # RCA workflow skill
│       │   └── SKILL.md
│       └── fix-generation/      # Fix generation skill
│           └── SKILL.md
│
├── todos/                       # Completed review items
│   └── *.md
│
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── wrangler.toml
└── README.md
```

---

## API Reference

All `/api/*` endpoints require the `X-API-Key` header.

### Health Check

```
GET /health
```

No authentication required.

**Response**:
```json
{
  "status": "healthy",
  "version": "0.1.0",
  "environment": "production"
}
```

### Incidents

```
GET /api/incidents/:id
```

Get incident state including session, timeline, and hypotheses.

```
POST /api/incidents/:id/session
Content-Type: application/json

{
  "commander": "U12345",
  "channelId": "C12345"
}
```

Create or update session.

```
GET /api/incidents/:id/timeline
POST /api/incidents/:id/timeline
```

Get or add timeline entries.

```
POST /api/incidents/:id/handoff

{
  "from": "U12345",
  "to": "U67890"
}
```

Execute handoff between engineers.

```
GET /api/incidents/:id/audit
```

Get audit log for incident.

### Admin

```
POST /api/admin/init-db
```

Initialize D1 database schema. Run once after deployment.

---

## Safety Features

### Rate Limiting

- **API endpoints**: 100 requests per minute per IP
- **Agent turns**: 50 turns maximum per session
- **Headers**: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`

### Circuit Breaker

Automatically pauses agent operations when:
- More than 10 failures in 30 seconds
- More than 3 tool rejections in 30 seconds
- Rejection rate exceeds 50%

States: `CLOSED` (normal) → `OPEN` (paused) → `HALF_OPEN` (testing)

### Audit Logging

Every action is logged with:
- Timestamp
- Session ID
- Incident ID
- Actor (user or agent)
- Action type
- Outcome
- SHA-256 checksum for tamper detection

Stored in both D1 (queryable) and R2 (durable).

### Approval Gates

Tools are classified by risk level:
- Approval requests expire after 5 minutes
- Commander-only actions require the incident commander
- Rejected actions are logged with reason

---

## What's Left to Build

### High Priority

| Item | Description | Effort |
|------|-------------|--------|
| **Real PagerDuty Integration** | Replace mock with real API calls | Medium |
| **Real Sumo Logic Integration** | Replace mock with real API calls | Medium |
| **Real Sentry Integration** | Replace mock with real API calls | Medium |
| **Real GitHub Integration** | Replace mock with real API calls, OAuth | High |
| **Comprehensive Tests** | Unit tests for all modules, integration tests | High |
| **Slack Modals** | Interactive dialogs for approvals, incident details | Medium |

### Medium Priority

| Item | Description | Effort |
|------|-------------|--------|
| **Distributed Rate Limiting** | Use Durable Objects instead of in-memory | Medium |
| **Webhook Mode** | Support HTTP webhooks in addition to Socket Mode | Low |
| **User Settings** | Per-user preferences (notification level, etc.) | Medium |
| **Scheduled Jobs** | Periodic health checks, stale session cleanup | Medium |
| **Metrics Dashboard** | Usage stats, response times, success rates | High |

### Low Priority / Nice to Have

| Item | Description | Effort |
|------|-------------|--------|
| **Additional Integrations** | Datadog, New Relic, OpsGenie, Linear | Varies |
| **Custom Tool Definitions** | Let users define their own tools | High |
| **Multi-workspace Support** | Single deployment serving multiple Slack workspaces | High |
| **Conversation Memory** | Long-term memory across incidents | Medium |
| **Runbook Integration** | Execute predefined runbooks | Medium |

### Integration Checklist

To complete a real integration, you need to:

1. **Replace mock client** in `src/integrations/<service>.ts`
2. **Add authentication** (API key, OAuth, etc.)
3. **Handle rate limits** from the service
4. **Add error handling** for service-specific errors
5. **Update tests** to cover real API scenarios
6. **Document** any service-specific setup

---

## Known Limitations

### Current Limitations

1. **Mock Integrations**: All external services use mock data. Real API calls are not implemented.

2. **Socket Mode Only**: Currently requires Slack Socket Mode. HTTP webhook mode is not implemented.

3. **Single Session per Thread**: One incident session per Slack thread. Can't have multiple investigations in the same thread.

4. **No Conversation Persistence**: Agent conversation history is rebuilt on each request. Long conversations may lose context.

5. **In-Memory Rate Limiting**: Rate limits are per-isolate, not distributed. May not be consistent across Workers.

6. **No Retry on External APIs**: The retry utility exists but isn't wired into all integration clients yet.

7. **Minimal Test Coverage**: Test infrastructure is ready but comprehensive tests are not written.

### Platform Constraints

1. **Cloudflare Workers CPU Limit**: 30 seconds max CPU time (50ms on free tier). Long-running operations must be async.

2. **Durable Object Limitations**: Single-threaded, one instance per ID. Can become a bottleneck for high-traffic incidents.

3. **D1 Limitations**: SQLite-based, not suitable for high-write workloads. Consider external database for scale.

4. **R2 Eventual Consistency**: Audit logs may have slight delays in global availability.

---

## Troubleshooting

### Bot Not Responding

1. **Check Socket Mode**: Ensure `SLACK_APP_TOKEN` is correct and Socket Mode is enabled
2. **Check Bot Token**: Ensure `SLACK_BOT_TOKEN` has correct scopes
3. **Check Logs**: `wrangler tail` to see Worker logs
4. **Verify Installation**: Bot must be invited to the channel with `/invite @Claude on Call`

### Authentication Errors

1. **401 on /api/***: Ensure `X-API-Key` header matches your `API_KEY` secret
2. **Slack Signature Failed**: Ensure `SLACK_SIGNING_SECRET` is correct
3. **Anthropic Error**: Check `ANTHROPIC_API_KEY` is valid and has credits

### Rate Limit Errors

1. **429 Too Many Requests**: Wait for rate limit window to reset (1 minute)
2. **Session Turn Limit**: Start a new investigation thread

### Database Errors

1. **Table Not Found**: Run `/api/admin/init-db` to initialize schema
2. **D1 Connection Error**: Check `database_id` in `wrangler.toml` matches your D1 database

### Common Error Messages

| Error | Cause | Solution |
|-------|-------|----------|
| `Missing required environment variables` | Env vars not set | Add missing secrets with `wrangler secret put` |
| `Session turn limit exceeded` | Too many turns | Start a new thread |
| `No active session in this thread` | No investigation started | Run `investigate <id>` first |
| `Circuit breaker is OPEN` | Too many failures | Wait for automatic reset (30s) |

### Debug Mode

Set `ENVIRONMENT=development` and `USE_MOCKS=true` for verbose logging and mock data.

---

## Contributing

### Getting Started

1. Fork the repository
2. Clone your fork
3. Install dependencies: `npm install`
4. Create `.dev.vars` with test credentials
5. Run locally: `npm run dev`

### Code Style

- TypeScript strict mode
- ESLint + Prettier
- No `any` types (use `unknown` and type guards)
- JSDoc for public APIs

### Pull Request Process

1. Create a feature branch
2. Make your changes
3. Run `npm run typecheck && npm run lint && npm test`
4. Submit a PR with a clear description

### Adding a New Integration

1. Create `src/integrations/<service>.ts`
2. Implement the client class with mock support
3. Add tool definitions to `src/integrations/index.ts`
4. Add environment variables to `src/types.ts`
5. Document in README

---

## License

MIT

---

## Acknowledgments

- Inspired by [Ramp's Inspect Agent](https://builders.ramp.com/post/why-we-built-our-background-agent)
- Built with [Claude](https://anthropic.com) by Anthropic
- Powered by [Cloudflare Workers](https://workers.cloudflare.com)
- Slack integration via [Bolt SDK](https://slack.dev/bolt-js)

---

## Support

- **Issues**: Open a GitHub issue
- **Questions**: Start a discussion
- **Security**: Email security@yourcompany.com for security issues

---

Built with Claude Code
