/**
 * Core type definitions for Claude on Call
 */

// ============================================================================
// Environment & Bindings
// ============================================================================

export interface Env {
  // Durable Objects
  INCIDENT_STATE: DurableObjectNamespace;

  // D1 Database (caching)
  DB: D1Database;

  // R2 Bucket (audit logs)
  AUDIT_LOGS: R2Bucket;

  // Secrets (set via wrangler secret put)
  ANTHROPIC_API_KEY: string;
  SLACK_BOT_TOKEN: string;
  SLACK_SIGNING_SECRET: string;
  SLACK_APP_TOKEN: string;
  PAGERDUTY_API_KEY: string;
  SUMO_ACCESS_ID: string;
  SUMO_ACCESS_KEY: string;
  SENTRY_AUTH_TOKEN: string;
  GITHUB_APP_ID: string;
  GITHUB_PRIVATE_KEY: string;

  // Variables
  ENVIRONMENT: 'development' | 'production';
  USE_MOCKS: string;

  // API Authentication
  API_KEY: string;
}

// ============================================================================
// Incident & Session Types
// ============================================================================

export interface Incident {
  id: string;
  externalId: string; // PagerDuty incident ID
  title: string;
  description: string;
  severity: 'P1' | 'P2' | 'P3' | 'P4';
  status: 'triggered' | 'acknowledged' | 'resolved';
  service: string;
  createdAt: string;
  updatedAt: string;
  assignees: string[];
  urgency: 'high' | 'low';
}

export interface Session {
  id: string;
  incidentId: string;
  channelId: string;
  threadTs: string;
  participants: Map<string, Participant>;
  commander: string | null;
  status: 'active' | 'paused' | 'closed';
  createdAt: string;
  updatedAt: string;
}

export interface Participant {
  userId: string;
  name: string;
  role: 'commander' | 'responder' | 'observer';
  joinedAt: string;
  lastActiveAt: string;
}

// ============================================================================
// Agent Types
// ============================================================================

export interface AgentRequest {
  session: Session;
  message: string;
  userId: string;
  threadTs: string;
  channelId: string;
}

export interface AgentResponse {
  message: string;
  actions: AgentAction[];
  status: 'complete' | 'pending_approval' | 'error';
  metadata?: Record<string, unknown>;
}

export interface AgentAction {
  id: string;
  type: string;
  input: Record<string, unknown>;
  output?: unknown;
  status: 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';
  attribution: ActionAttribution;
  timestamp: string;
}

export interface ActionAttribution {
  primaryActor: Actor;
  approvers: string[];
  witnesses: string[];
  timestamp: string;
  sessionId: string;
  incidentId: string;
}

export interface Actor {
  id: string;
  type: 'human' | 'agent';
  name: string;
}

// ============================================================================
// Tool Types
// ============================================================================

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolResult {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

// ============================================================================
// Approval Types
// ============================================================================

export type ApprovalLevel =
  | 'AUTONOMOUS'      // No approval needed
  | 'NOTIFY'          // Inform, don't block
  | 'SINGLE_APPROVAL' // One human approval
  | 'COMMANDER_APPROVAL' // Incident commander approval
  | 'PROHIBITED';     // Agent cannot perform

export interface ApprovalRequest {
  id: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  level: ApprovalLevel;
  requestedBy: Actor;
  requestedAt: string;
  expiresAt: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired';
  approvedBy?: string;
  rejectedBy?: string;
  reason?: string;
}

export interface ApprovalGateResult {
  required: boolean;
  level: ApprovalLevel;
  granted: boolean;
  reason?: string;
}

// ============================================================================
// Integration Types
// ============================================================================

export interface IntegrationContext {
  db: D1Database;
  apiKeys: {
    pagerduty: string;
    sumo: { accessId: string; accessKey: string };
    sentry: string;
    github: { appId: string; privateKey: string };
  };
  incidentId: string;
  userId: string;
  useMocks: boolean;
}

// PagerDuty
export interface PagerDutyIncident {
  id: string;
  incident_number: number;
  title: string;
  description: string;
  status: 'triggered' | 'acknowledged' | 'resolved';
  urgency: 'high' | 'low';
  service: {
    id: string;
    summary: string;
  };
  created_at: string;
  updated_at: string;
  assignments: Array<{
    assignee: { id: string; summary: string };
  }>;
}

export interface PagerDutyAlert {
  id: string;
  incident_id: string;
  summary: string;
  severity: string;
  created_at: string;
  body?: {
    details?: Record<string, unknown>;
  };
}

// Sumo Logic
export interface SumoLogEntry {
  _messagetime: string;
  _raw: string;
  _sourcehost?: string;
  _sourcename?: string;
  _collector?: string;
  [key: string]: unknown;
}

export interface SumoSearchJob {
  id: string;
  status: 'NOT STARTED' | 'GATHERING RESULTS' | 'FORCE PAUSED' | 'DONE GATHERING RESULTS';
  messageCount?: number;
  recordCount?: number;
}

// Sentry
export interface SentryIssue {
  id: string;
  shortId: string;
  title: string;
  culprit: string;
  count: number;
  userCount: number;
  firstSeen: string;
  lastSeen: string;
  level: 'fatal' | 'error' | 'warning' | 'info' | 'debug';
  status: 'unresolved' | 'resolved' | 'ignored';
  project: {
    id: string;
    slug: string;
  };
  metadata: {
    type?: string;
    value?: string;
    filename?: string;
    function?: string;
  };
}

export interface SentryEvent {
  eventID: string;
  message?: string;
  timestamp: string;
  tags: Array<{ key: string; value: string }>;
  context?: Record<string, unknown>;
  entries?: Array<{
    type: string;
    data: unknown;
  }>;
}

// GitHub
export interface GitHubPullRequest {
  number: number;
  html_url: string;
  title: string;
  body: string;
  state: 'open' | 'closed';
  merged: boolean;
  head: {
    ref: string;
    sha: string;
  };
  base: {
    ref: string;
  };
}

export interface GitHubDeployment {
  id: number;
  sha: string;
  ref: string;
  environment: string;
  created_at: string;
  updated_at: string;
  statuses_url: string;
}

// ============================================================================
// Audit Types
// ============================================================================

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: Actor;
  action: string;
  target?: string;
  input?: Record<string, unknown>;
  output?: unknown;
  outcome: 'success' | 'failure' | 'pending';
  approvalChain: ApprovalRecord[];
  reasoning?: string;
  sessionId: string;
  incidentId: string;
  checksum?: string;
}

export interface ApprovalRecord {
  userId: string;
  timestamp: string;
  decision: 'approved' | 'rejected';
  reason?: string;
}

// ============================================================================
// Multiplayer Types
// ============================================================================

export interface Command {
  id: string;
  userId: string;
  type: string;
  payload: Record<string, unknown>;
  priority: number;
  timestamp: string;
}

export interface HandoffSummary {
  incidentId: string;
  from: string;
  to: string;
  timestamp: string;
  summary: {
    incidentDetails: string;
    timelineSummary: string;
    hypotheses: {
      tested: string[];
      pending: string[];
    };
    nextSteps: string[];
    blockers: string[];
    keyDecisions: string[];
  };
}

// ============================================================================
// Circuit Breaker Types
// ============================================================================

export interface CircuitBreakerState {
  state: 'closed' | 'open' | 'half-open';
  failureCount: number;
  rollbackCount: number;
  rejectionCount: number;
  totalCount: number;
  lastFailureAt?: string;
  openedAt?: string;
  lastCheckAt: string;
}

export interface CircuitBreakerConfig {
  failureThreshold: number;
  rollbackThreshold: number;
  rejectionRateThreshold: number;
  windowMs: number;
  cooldownMs: number;
}
