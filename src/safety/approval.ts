/**
 * Approval Gates
 * Controls which actions require human approval
 */

import type {
  ApprovalLevel,
  ApprovalRequest,
  ApprovalGateResult,
  Actor,
  Session,
} from '../types';
import { toolApprovalLevels } from '../integrations';

/**
 * Storage interface for approval requests.
 * TODO: Implement DurableObjectApprovalStorage that calls IncidentState DO
 * via the /approvals endpoints added in src/state/incident.ts
 */
export interface ApprovalStorage {
  get(id: string): Promise<ApprovalRequest | undefined>;
  set(id: string, request: ApprovalRequest): Promise<void>;
  delete(id: string): Promise<boolean>;
  list(): Promise<ApprovalRequest[]>;
}

/**
 * In-memory implementation of ApprovalStorage.
 * TODO: Replace with DurableObjectApprovalStorage for persistence across restarts.
 * The IncidentState Durable Object already has approval storage endpoints:
 * - GET /approvals - list all approvals
 * - POST /approvals - save an approval
 * - GET /approvals/:id - get a specific approval
 * - PATCH /approvals/:id - update an approval
 * - DELETE /approvals/:id - delete an approval
 */
class InMemoryApprovalStorage implements ApprovalStorage {
  private approvals: Map<string, ApprovalRequest> = new Map();

  async get(id: string): Promise<ApprovalRequest | undefined> {
    return this.approvals.get(id);
  }

  async set(id: string, request: ApprovalRequest): Promise<void> {
    this.approvals.set(id, request);
  }

  async delete(id: string): Promise<boolean> {
    return this.approvals.delete(id);
  }

  async list(): Promise<ApprovalRequest[]> {
    return Array.from(this.approvals.values());
  }
}

export class ApprovalGate {
  // TODO: Accept ApprovalStorage in constructor for dependency injection
  // e.g., constructor(storage?: ApprovalStorage) { this.storage = storage ?? new InMemoryApprovalStorage(); }
  private storage: ApprovalStorage = new InMemoryApprovalStorage();
  private approvalTimeoutMs = 5 * 60 * 1000; // 5 minutes

  /**
   * Check if a tool call requires approval
   */
  async check(
    toolName: string,
    toolInput: Record<string, unknown>,
    session: Session,
    actor: Actor
  ): Promise<ApprovalGateResult> {
    const level = this.getApprovalLevel(toolName);

    switch (level) {
      case 'AUTONOMOUS':
        return { required: false, level, granted: true };

      case 'NOTIFY':
        // Don't block, but will notify
        return { required: false, level, granted: true };

      case 'SINGLE_APPROVAL':
        return this.checkSingleApproval(toolName, toolInput, session, actor);

      case 'COMMANDER_APPROVAL':
        return this.checkCommanderApproval(toolName, toolInput, session, actor);

      case 'PROHIBITED':
        return {
          required: true,
          level,
          granted: false,
          reason: `Tool '${toolName}' is prohibited for agent execution`,
        };

      default:
        // Default to requiring approval for unknown tools
        return this.checkSingleApproval(toolName, toolInput, session, actor);
    }
  }

  /**
   * Request approval from users
   */
  async requestApproval(
    toolName: string,
    toolInput: Record<string, unknown>,
    session: Session,
    actor: Actor
  ): Promise<ApprovalRequest> {
    const level = this.getApprovalLevel(toolName);
    const request: ApprovalRequest = {
      id: crypto.randomUUID(),
      toolName,
      toolInput,
      level,
      requestedBy: actor,
      requestedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + this.approvalTimeoutMs).toISOString(),
      status: 'pending',
    };

    await this.storage.set(request.id, request);
    return request;
  }

  /**
   * Approve a pending request
   */
  async approve(requestId: string, userId: string, session: Session): Promise<ApprovalRequest | null> {
    const request = await this.storage.get(requestId);
    if (!request) return null;

    // Check if user has authority to approve
    if (request.level === 'COMMANDER_APPROVAL') {
      if (session.commander !== userId) {
        throw new Error('Only the incident commander can approve this action');
      }
    }

    // Check expiration
    if (new Date(request.expiresAt) < new Date()) {
      request.status = 'expired';
      await this.storage.delete(requestId);
      return request;
    }

    request.status = 'approved';
    request.approvedBy = userId;
    await this.storage.delete(requestId);

    return request;
  }

  /**
   * Reject a pending request
   */
  async reject(requestId: string, userId: string, reason?: string): Promise<ApprovalRequest | null> {
    const request = await this.storage.get(requestId);
    if (!request) return null;

    request.status = 'rejected';
    request.rejectedBy = userId;
    request.reason = reason;
    await this.storage.delete(requestId);

    return request;
  }

  /**
   * Get a pending approval request
   */
  async getPendingApproval(requestId: string): Promise<ApprovalRequest | undefined> {
    return this.storage.get(requestId);
  }

  /**
   * List all pending approvals for a session
   */
  async listPendingApprovals(): Promise<ApprovalRequest[]> {
    const all = await this.storage.list();
    return all.filter(
      r => r.status === 'pending' && new Date(r.expiresAt) > new Date()
    );
  }

  /**
   * Clean up expired approvals
   */
  async cleanupExpired(): Promise<number> {
    let cleaned = 0;
    const now = new Date();
    const all = await this.storage.list();

    for (const request of all) {
      if (new Date(request.expiresAt) < now) {
        request.status = 'expired';
        await this.storage.delete(request.id);
        cleaned++;
      }
    }

    return cleaned;
  }

  // Private methods

  private getApprovalLevel(toolName: string): ApprovalLevel {
    return toolApprovalLevels[toolName] ?? 'SINGLE_APPROVAL';
  }

  private async checkSingleApproval(
    toolName: string,
    toolInput: Record<string, unknown>,
    session: Session,
    actor: Actor
  ): Promise<ApprovalGateResult> {
    // Check if there's an existing approval for this exact action
    const all = await this.storage.list();
    for (const request of all) {
      if (
        request.toolName === toolName &&
        JSON.stringify(request.toolInput) === JSON.stringify(toolInput) &&
        request.status === 'approved'
      ) {
        return { required: true, level: 'SINGLE_APPROVAL', granted: true };
      }
    }

    return {
      required: true,
      level: 'SINGLE_APPROVAL',
      granted: false,
      reason: `Action '${toolName}' requires approval from any team member`,
    };
  }

  private async checkCommanderApproval(
    toolName: string,
    toolInput: Record<string, unknown>,
    session: Session,
    actor: Actor
  ): Promise<ApprovalGateResult> {
    if (!session.commander) {
      return {
        required: true,
        level: 'COMMANDER_APPROVAL',
        granted: false,
        reason: 'No incident commander assigned. This action requires commander approval.',
      };
    }

    // Check if commander has pre-approved
    const all = await this.storage.list();
    for (const request of all) {
      if (
        request.toolName === toolName &&
        JSON.stringify(request.toolInput) === JSON.stringify(toolInput) &&
        request.status === 'approved' &&
        request.approvedBy === session.commander
      ) {
        return { required: true, level: 'COMMANDER_APPROVAL', granted: true };
      }
    }

    return {
      required: true,
      level: 'COMMANDER_APPROVAL',
      granted: false,
      reason: `Action '${toolName}' requires approval from the incident commander`,
    };
  }
}

/**
 * Format approval request for display in Slack
 */
export function formatApprovalRequest(request: ApprovalRequest): string {
  const lines = [
    `🔐 *Approval Required*`,
    ``,
    `**Action:** \`${request.toolName}\``,
    `**Level:** ${request.level}`,
    `**Requested by:** ${request.requestedBy.name}`,
    `**Expires:** ${new Date(request.expiresAt).toLocaleTimeString()}`,
    ``,
    `**Parameters:**`,
    '```',
    JSON.stringify(request.toolInput, null, 2),
    '```',
  ];

  return lines.join('\n');
}
