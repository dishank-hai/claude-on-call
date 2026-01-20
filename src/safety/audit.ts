/**
 * Audit Logging
 * Immutable, tamper-evident logging for all agent actions
 */

import type { AuditEntry, Actor, ApprovalRecord } from '../types';

const SENSITIVE_PATTERNS = [
  /api[_-]?key/i,
  /secret/i,
  /password/i,
  /token/i,
  /auth/i,
  /credential/i,
  /private[_-]?key/i,
];

export class AuditLogger {
  private r2Bucket: R2Bucket;
  private db: D1Database;
  private sessionId: string;
  private incidentId: string;
  private buffer: AuditEntry[] = [];
  private flushIntervalMs = 5_000; // 5 seconds
  private maxBufferSize = 100;
  private lastFlush: number = Date.now();

  constructor(r2Bucket: R2Bucket, db: D1Database, sessionId: string, incidentId: string) {
    this.r2Bucket = r2Bucket;
    this.db = db;
    this.sessionId = sessionId;
    this.incidentId = incidentId;
  }

  /**
   * Log an action
   */
  async log(entry: Omit<AuditEntry, 'id' | 'timestamp' | 'sessionId' | 'incidentId' | 'checksum'>): Promise<AuditEntry> {
    const fullEntry: AuditEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      sessionId: this.sessionId,
      incidentId: this.incidentId,
      ...entry,
      input: entry.input ? this.sanitize(entry.input) : undefined,
    };

    // Compute checksum for tamper detection
    fullEntry.checksum = await this.computeChecksum(fullEntry);

    // Add to buffer
    this.buffer.push(fullEntry);

    // Flush if buffer is full or time threshold reached
    if (this.buffer.length >= this.maxBufferSize || Date.now() - this.lastFlush >= this.flushIntervalMs) {
      await this.flush();
    }

    // Alert on sensitive actions
    if (this.isSensitiveAction(entry.action)) {
      await this.alertSecurityTeam(fullEntry);
    }

    return fullEntry;
  }

  /**
   * Log a tool execution
   */
  async logToolExecution(
    actor: Actor,
    toolName: string,
    input: Record<string, unknown>,
    output: unknown,
    outcome: 'success' | 'failure',
    approvalChain: ApprovalRecord[],
    reasoning?: string
  ): Promise<AuditEntry> {
    return this.log({
      actor,
      action: `tool:${toolName}`,
      input,
      output: outcome === 'success' ? output : undefined,
      outcome,
      approvalChain,
      reasoning,
    });
  }

  /**
   * Log an approval decision
   */
  async logApproval(
    actor: Actor,
    toolName: string,
    decision: 'approved' | 'rejected',
    reason?: string
  ): Promise<AuditEntry> {
    return this.log({
      actor,
      action: `approval:${decision}`,
      target: toolName,
      outcome: 'success',
      approvalChain: [{
        userId: actor.id,
        timestamp: new Date().toISOString(),
        decision,
        reason,
      }],
    });
  }

  /**
   * Log a session event
   */
  async logSessionEvent(
    actor: Actor,
    event: 'join' | 'leave' | 'handoff' | 'pause' | 'resume',
    metadata?: Record<string, unknown>
  ): Promise<AuditEntry> {
    return this.log({
      actor,
      action: `session:${event}`,
      input: metadata,
      outcome: 'success',
      approvalChain: [],
    });
  }

  /**
   * Flush buffered entries to storage
   */
  async flush(): Promise<void> {
    if (this.buffer.length === 0) return;

    const entries = [...this.buffer];
    this.buffer = [];
    this.lastFlush = Date.now();

    // Store in R2 for durability
    const key = `audit/${this.incidentId}/${Date.now()}.jsonl`;
    const content = entries.map(e => JSON.stringify(e)).join('\n');

    await this.r2Bucket.put(key, content, {
      httpMetadata: {
        contentType: 'application/jsonl',
      },
      customMetadata: {
        sessionId: this.sessionId,
        incidentId: this.incidentId,
        entryCount: String(entries.length),
      },
    });

    // Also store in D1 for fast querying
    for (const entry of entries) {
      await this.db.prepare(`
        INSERT INTO audit_log (id, timestamp, session_id, incident_id, actor_id, actor_type, action, outcome, checksum)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(
        entry.id,
        entry.timestamp,
        entry.sessionId,
        entry.incidentId,
        entry.actor.id,
        entry.actor.type,
        entry.action,
        entry.outcome,
        entry.checksum ?? null
      ).run();
    }
  }

  /**
   * Query audit entries
   */
  async query(options: {
    since?: string;
    until?: string;
    actor?: string;
    action?: string;
    limit?: number;
  } = {}): Promise<AuditEntry[]> {
    let query = 'SELECT * FROM audit_log WHERE incident_id = ?';
    const params: (string | number)[] = [this.incidentId];

    if (options.since) {
      query += ' AND timestamp >= ?';
      params.push(options.since);
    }

    if (options.until) {
      query += ' AND timestamp <= ?';
      params.push(options.until);
    }

    if (options.actor) {
      query += ' AND actor_id = ?';
      params.push(options.actor);
    }

    if (options.action) {
      query += ' AND action LIKE ?';
      params.push(`%${options.action}%`);
    }

    query += ' ORDER BY timestamp DESC';

    if (options.limit) {
      query += ' LIMIT ?';
      params.push(options.limit);
    }

    const result = await this.db.prepare(query).bind(...params).all<{
      id: string;
      timestamp: string;
      session_id: string;
      incident_id: string;
      actor_id: string;
      actor_type: string;
      action: string;
      outcome: string;
      checksum: string | null;
    }>();

    return result.results.map(r => ({
      id: r.id,
      timestamp: r.timestamp,
      sessionId: r.session_id,
      incidentId: r.incident_id,
      actor: {
        id: r.actor_id,
        type: r.actor_type as 'human' | 'agent',
        name: r.actor_id, // Would need to fetch from elsewhere
      },
      action: r.action,
      outcome: r.outcome as 'success' | 'failure' | 'pending',
      approvalChain: [],
      checksum: r.checksum ?? undefined,
    }));
  }

  /**
   * Verify integrity of audit entries
   */
  async verifyIntegrity(entries: AuditEntry[]): Promise<{ valid: boolean; invalidEntries: string[] }> {
    const invalidEntries: string[] = [];

    for (const entry of entries) {
      if (!entry.checksum) {
        invalidEntries.push(entry.id);
        continue;
      }

      const computed = await this.computeChecksum(entry);
      if (computed !== entry.checksum) {
        invalidEntries.push(entry.id);
      }
    }

    return {
      valid: invalidEntries.length === 0,
      invalidEntries,
    };
  }

  // Private methods

  private sanitize(input: Record<string, unknown>): Record<string, unknown> {
    const sanitized: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(input)) {
      if (SENSITIVE_PATTERNS.some(pattern => pattern.test(key))) {
        sanitized[key] = '[REDACTED]';
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitize(value as Record<string, unknown>);
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  private async computeChecksum(entry: AuditEntry): Promise<string> {
    const data = JSON.stringify({
      id: entry.id,
      timestamp: entry.timestamp,
      actor: entry.actor,
      action: entry.action,
      outcome: entry.outcome,
      sessionId: entry.sessionId,
      incidentId: entry.incidentId,
    });

    const encoder = new TextEncoder();
    const dataBuffer = encoder.encode(data);
    const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  private isSensitiveAction(action: string): boolean {
    const sensitiveActions = [
      'github_create_pr',
      'pagerduty_resolve',
      'pagerduty_escalate',
      'sentry_resolve_issue',
    ];

    return sensitiveActions.some(sa => action.includes(sa));
  }

  private async alertSecurityTeam(entry: AuditEntry): Promise<void> {
    // In a real implementation, this would send an alert
    // via PagerDuty, Slack, or another alerting system
    console.log(`[SECURITY ALERT] Sensitive action performed: ${entry.action} by ${entry.actor.name}`);
  }
}

/**
 * D1 schema for audit log table
 */
export const AUDIT_LOG_SCHEMA = `
CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  session_id TEXT NOT NULL,
  incident_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  checksum TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_audit_log_incident ON audit_log(incident_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_session ON audit_log(session_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp ON audit_log(timestamp);
CREATE INDEX IF NOT EXISTS idx_audit_log_action ON audit_log(action);
`;
