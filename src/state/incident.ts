/**
 * Durable Object for incident session state management
 * Maintains session state across agent restarts with multiplayer support
 */

import type {
  Session,
  Participant,
  AgentAction,
  AuditEntry,
  Command,
  HandoffSummary,
  ApprovalRequest,
} from '../types';

interface IncidentStateData {
  session: Session | null;
  actions: AgentAction[];
  timeline: TimelineEntry[];
  hypotheses: Hypothesis[];
  context: Map<string, unknown>;
  auditLog: AuditEntry[];
  botSession: BotSessionData | null;
  approvals: Map<string, ApprovalRequest>;
}

interface BotSessionData {
  session: Session;
  threadTs: string;
}

interface TimelineEntry {
  id: string;
  timestamp: string;
  type: 'event' | 'action' | 'discovery' | 'decision';
  description: string;
  actor: string;
  metadata?: Record<string, unknown>;
}

interface Hypothesis {
  id: string;
  description: string;
  confidence: number; // 0-1
  evidence: string[];
  status: 'pending' | 'confirmed' | 'rejected';
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export class IncidentState implements DurableObject {
  private state: DurableObjectState;
  private data: IncidentStateData;
  private initialized: boolean = false;

  constructor(state: DurableObjectState) {
    this.state = state;
    this.data = {
      session: null,
      actions: [],
      timeline: [],
      hypotheses: [],
      context: new Map(),
      auditLog: [],
      botSession: null,
      approvals: new Map(),
    };
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;

    const stored = await this.state.storage.get<IncidentStateData>('data');
    if (stored) {
      this.data = {
        ...stored,
        context: new Map(Object.entries(stored.context || {})),
        approvals: new Map(Object.entries(stored.approvals || {})),
      };
    }
    this.initialized = true;
  }

  private async persist(): Promise<void> {
    await this.state.storage.put('data', {
      ...this.data,
      context: Object.fromEntries(this.data.context),
      approvals: Object.fromEntries(this.data.approvals),
    });
  }

  async fetch(request: Request): Promise<Response> {
    await this.initialize();

    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      // Session management
      if (path === '/session' && method === 'GET') {
        return this.jsonResponse(this.data.session);
      }

      if (path === '/session' && method === 'POST') {
        const body = await request.json() as Partial<Session>;
        return this.jsonResponse(await this.createSession(body));
      }

      if (path === '/session' && method === 'PATCH') {
        const body = await request.json() as Partial<Session>;
        return this.jsonResponse(await this.updateSession(body));
      }

      // Participant management
      if (path === '/participants' && method === 'POST') {
        const body = await request.json() as { userId: string; name: string; role: Participant['role'] };
        return this.jsonResponse(await this.addParticipant(body.userId, body.name, body.role));
      }

      if (path.startsWith('/participants/') && method === 'DELETE') {
        const userId = path.split('/')[2];
        if (!userId) {
          return this.errorResponse('User ID required', 400);
        }
        return this.jsonResponse(await this.removeParticipant(userId));
      }

      // Actions
      if (path === '/actions' && method === 'GET') {
        return this.jsonResponse(this.data.actions);
      }

      if (path === '/actions' && method === 'POST') {
        const body = await request.json() as AgentAction;
        return this.jsonResponse(await this.addAction(body));
      }

      if (path.startsWith('/actions/') && method === 'PATCH') {
        const actionId = path.split('/')[2];
        const body = await request.json() as Partial<AgentAction>;
        if (!actionId) {
          return this.errorResponse('Action ID required', 400);
        }
        return this.jsonResponse(await this.updateAction(actionId, body));
      }

      // Timeline
      if (path === '/timeline' && method === 'GET') {
        return this.jsonResponse(this.data.timeline);
      }

      if (path === '/timeline' && method === 'POST') {
        const body = await request.json() as Omit<TimelineEntry, 'id'>;
        return this.jsonResponse(await this.addTimelineEntry(body));
      }

      // Hypotheses
      if (path === '/hypotheses' && method === 'GET') {
        return this.jsonResponse(this.data.hypotheses);
      }

      if (path === '/hypotheses' && method === 'POST') {
        const body = await request.json() as Omit<Hypothesis, 'id' | 'createdAt' | 'updatedAt'>;
        return this.jsonResponse(await this.addHypothesis(body));
      }

      if (path.startsWith('/hypotheses/') && method === 'PATCH') {
        const hypothesisId = path.split('/')[2];
        const body = await request.json() as Partial<Hypothesis>;
        if (!hypothesisId) {
          return this.errorResponse('Hypothesis ID required', 400);
        }
        return this.jsonResponse(await this.updateHypothesis(hypothesisId, body));
      }

      // Context
      if (path === '/context' && method === 'GET') {
        return this.jsonResponse(Object.fromEntries(this.data.context));
      }

      if (path === '/context' && method === 'POST') {
        const body = await request.json() as { key: string; value: unknown };
        return this.jsonResponse(await this.setContext(body.key, body.value));
      }

      // Audit log
      if (path === '/audit' && method === 'GET') {
        return this.jsonResponse(this.data.auditLog);
      }

      if (path === '/audit' && method === 'POST') {
        const body = await request.json() as AuditEntry;
        return this.jsonResponse(await this.addAuditEntry(body));
      }

      // Handoff
      if (path === '/handoff' && method === 'POST') {
        const body = await request.json() as { from: string; to: string };
        return this.jsonResponse(await this.generateHandoff(body.from, body.to));
      }

      // Full state dump (for debugging)
      if (path === '/dump' && method === 'GET') {
        return this.jsonResponse({
          session: this.data.session,
          actions: this.data.actions,
          timeline: this.data.timeline,
          hypotheses: this.data.hypotheses,
          context: Object.fromEntries(this.data.context),
          auditLogCount: this.data.auditLog.length,
        });
      }

      // Bot session state (for Slack bot session persistence)
      if (path === '/bot-session' && method === 'GET') {
        return this.jsonResponse(await this.getBotSession());
      }

      if (path === '/bot-session' && method === 'PUT') {
        const body = await request.json() as { session: Session; threadTs: string };
        return this.jsonResponse(await this.saveBotSession(body.session, body.threadTs));
      }

      if (path === '/bot-session' && method === 'DELETE') {
        return this.jsonResponse(await this.deleteBotSession());
      }

      // Approval management
      if (path === '/approvals' && method === 'GET') {
        return this.jsonResponse(await this.listApprovals());
      }

      if (path === '/approvals' && method === 'POST') {
        const body = await request.json() as ApprovalRequest;
        return this.jsonResponse(await this.saveApproval(body));
      }

      if (path.startsWith('/approvals/') && method === 'GET') {
        const approvalId = path.split('/')[2];
        if (!approvalId) {
          return this.errorResponse('Approval ID required', 400);
        }
        return this.jsonResponse(await this.getApproval(approvalId));
      }

      if (path.startsWith('/approvals/') && method === 'PATCH') {
        const approvalId = path.split('/')[2];
        const body = await request.json() as Partial<ApprovalRequest>;
        if (!approvalId) {
          return this.errorResponse('Approval ID required', 400);
        }
        return this.jsonResponse(await this.updateApproval(approvalId, body));
      }

      if (path.startsWith('/approvals/') && method === 'DELETE') {
        const approvalId = path.split('/')[2];
        if (!approvalId) {
          return this.errorResponse('Approval ID required', 400);
        }
        return this.jsonResponse(await this.deleteApproval(approvalId));
      }

      return this.errorResponse('Not found', 404);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      return this.errorResponse(message, 500);
    }
  }

  // Session management
  private async createSession(data: Partial<Session>): Promise<Session> {
    const session: Session = {
      id: crypto.randomUUID(),
      incidentId: data.incidentId ?? '',
      channelId: data.channelId ?? '',
      threadTs: data.threadTs ?? '',
      participants: new Map(),
      commander: data.commander ?? null,
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.data.session = session;
    await this.persist();
    return session;
  }

  private async updateSession(updates: Partial<Session>): Promise<Session | null> {
    if (!this.data.session) return null;

    this.data.session = {
      ...this.data.session,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return this.data.session;
  }

  // Participant management
  private async addParticipant(userId: string, name: string, role: Participant['role']): Promise<Participant | null> {
    if (!this.data.session) return null;

    const participant: Participant = {
      userId,
      name,
      role,
      joinedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };

    this.data.session.participants.set(userId, participant);
    this.data.session.updatedAt = new Date().toISOString();

    // Add timeline entry
    await this.addTimelineEntry({
      timestamp: new Date().toISOString(),
      type: 'event',
      description: `${name} joined as ${role}`,
      actor: userId,
    });

    await this.persist();
    return participant;
  }

  private async removeParticipant(userId: string): Promise<boolean> {
    if (!this.data.session) return false;

    const participant = this.data.session.participants.get(userId);
    if (!participant) return false;

    this.data.session.participants.delete(userId);
    this.data.session.updatedAt = new Date().toISOString();

    await this.addTimelineEntry({
      timestamp: new Date().toISOString(),
      type: 'event',
      description: `${participant.name} left the session`,
      actor: userId,
    });

    await this.persist();
    return true;
  }

  // Actions
  private async addAction(action: AgentAction): Promise<AgentAction> {
    this.data.actions.push(action);
    await this.persist();
    return action;
  }

  private async updateAction(actionId: string, updates: Partial<AgentAction>): Promise<AgentAction | null> {
    const index = this.data.actions.findIndex(a => a.id === actionId);
    if (index === -1) return null;

    const existing = this.data.actions[index];
    if (!existing) return null;

    this.data.actions[index] = { ...existing, ...updates };
    await this.persist();
    return this.data.actions[index] ?? null;
  }

  // Timeline
  private async addTimelineEntry(entry: Omit<TimelineEntry, 'id'>): Promise<TimelineEntry> {
    const timelineEntry: TimelineEntry = {
      id: crypto.randomUUID(),
      ...entry,
    };

    this.data.timeline.push(timelineEntry);
    await this.persist();
    return timelineEntry;
  }

  // Hypotheses
  private async addHypothesis(data: Omit<Hypothesis, 'id' | 'createdAt' | 'updatedAt'>): Promise<Hypothesis> {
    const hypothesis: Hypothesis = {
      id: crypto.randomUUID(),
      ...data,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.data.hypotheses.push(hypothesis);
    await this.persist();
    return hypothesis;
  }

  private async updateHypothesis(hypothesisId: string, updates: Partial<Hypothesis>): Promise<Hypothesis | null> {
    const index = this.data.hypotheses.findIndex(h => h.id === hypothesisId);
    if (index === -1) return null;

    const existing = this.data.hypotheses[index];
    if (!existing) return null;

    this.data.hypotheses[index] = {
      ...existing,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    await this.persist();
    return this.data.hypotheses[index] ?? null;
  }

  // Context
  private async setContext(key: string, value: unknown): Promise<{ key: string; value: unknown }> {
    this.data.context.set(key, value);
    await this.persist();
    return { key, value };
  }

  // Audit log
  private async addAuditEntry(entry: AuditEntry): Promise<AuditEntry> {
    // Add checksum for tamper detection
    const entryWithChecksum: AuditEntry = {
      ...entry,
      checksum: await this.computeChecksum(entry),
    };

    this.data.auditLog.push(entryWithChecksum);
    await this.persist();
    return entryWithChecksum;
  }

  private async computeChecksum(entry: AuditEntry): Promise<string> {
    const data = JSON.stringify({
      id: entry.id,
      timestamp: entry.timestamp,
      actor: entry.actor,
      action: entry.action,
      outcome: entry.outcome,
    });

    const encoder = new TextEncoder();
    const dataBuffer = encoder.encode(data);
    const hashBuffer = await crypto.subtle.digest('SHA-256', dataBuffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // Handoff generation
  private async generateHandoff(from: string, to: string): Promise<HandoffSummary> {
    const session = this.data.session;
    if (!session) {
      throw new Error('No active session');
    }

    const testedHypotheses = this.data.hypotheses
      .filter(h => h.status !== 'pending')
      .map(h => `${h.description} (${h.status}, confidence: ${Math.round(h.confidence * 100)}%)`);

    const pendingHypotheses = this.data.hypotheses
      .filter(h => h.status === 'pending')
      .map(h => h.description);

    const recentTimeline = this.data.timeline
      .slice(-10)
      .map(t => `[${t.timestamp}] ${t.description}`)
      .join('\n');

    const handoff: HandoffSummary = {
      incidentId: session.incidentId,
      from,
      to,
      timestamp: new Date().toISOString(),
      summary: {
        incidentDetails: `Incident ${session.incidentId} - Status: ${session.status}`,
        timelineSummary: recentTimeline,
        hypotheses: {
          tested: testedHypotheses,
          pending: pendingHypotheses,
        },
        nextSteps: this.extractNextSteps(),
        blockers: this.extractBlockers(),
        keyDecisions: this.extractKeyDecisions(),
      },
    };

    // Add timeline entry for handoff
    await this.addTimelineEntry({
      timestamp: new Date().toISOString(),
      type: 'event',
      description: `Handoff from ${from} to ${to}`,
      actor: from,
      metadata: { handoffTo: to },
    });

    // Update commander
    if (this.data.session) {
      this.data.session.commander = to;
      await this.persist();
    }

    return handoff;
  }

  private extractNextSteps(): string[] {
    // Extract from recent actions that are pending
    return this.data.actions
      .filter(a => a.status === 'pending')
      .slice(-5)
      .map(a => `[${a.type}] ${JSON.stringify(a.input).slice(0, 100)}`);
  }

  private extractBlockers(): string[] {
    // Extract from rejected/failed actions
    return this.data.actions
      .filter(a => a.status === 'rejected' || a.status === 'failed')
      .slice(-3)
      .map(a => `${a.type} failed: ${a.status}`);
  }

  private extractKeyDecisions(): string[] {
    // Extract from timeline entries marked as decisions
    return this.data.timeline
      .filter(t => t.type === 'decision')
      .slice(-5)
      .map(t => t.description);
  }

  // Bot session management (for Slack bot session persistence)
  private async getBotSession(): Promise<BotSessionData | null> {
    return this.data.botSession;
  }

  private async saveBotSession(session: Session, threadTs: string): Promise<BotSessionData> {
    // Serialize the participants Map to an array for storage
    const sessionToStore = {
      ...session,
      participants: Array.from(session.participants.entries()),
    };

    this.data.botSession = {
      session: sessionToStore as unknown as Session,
      threadTs,
    };
    await this.persist();
    return this.data.botSession;
  }

  private async deleteBotSession(): Promise<{ deleted: boolean }> {
    this.data.botSession = null;
    await this.persist();
    return { deleted: true };
  }

  // Approval management
  private async listApprovals(): Promise<ApprovalRequest[]> {
    return Array.from(this.data.approvals.values());
  }

  private async getApproval(approvalId: string): Promise<ApprovalRequest | null> {
    return this.data.approvals.get(approvalId) ?? null;
  }

  private async saveApproval(approval: ApprovalRequest): Promise<ApprovalRequest> {
    this.data.approvals.set(approval.id, approval);
    await this.persist();
    return approval;
  }

  private async updateApproval(approvalId: string, updates: Partial<ApprovalRequest>): Promise<ApprovalRequest | null> {
    const existing = this.data.approvals.get(approvalId);
    if (!existing) return null;

    const updated: ApprovalRequest = { ...existing, ...updates };
    this.data.approvals.set(approvalId, updated);
    await this.persist();
    return updated;
  }

  private async deleteApproval(approvalId: string): Promise<{ deleted: boolean }> {
    const existed = this.data.approvals.delete(approvalId);
    if (existed) {
      await this.persist();
    }
    return { deleted: existed };
  }

  // Response helpers
  private jsonResponse(data: unknown, status: number = 200): Response {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  private errorResponse(message: string, status: number): Response {
    return this.jsonResponse({ error: message }, status);
  }
}
