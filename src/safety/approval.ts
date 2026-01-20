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

export class ApprovalGate {
  private pendingApprovals: Map<string, ApprovalRequest> = new Map();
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

    this.pendingApprovals.set(request.id, request);
    return request;
  }

  /**
   * Approve a pending request
   */
  async approve(requestId: string, userId: string, session: Session): Promise<ApprovalRequest | null> {
    const request = this.pendingApprovals.get(requestId);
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
      this.pendingApprovals.delete(requestId);
      return request;
    }

    request.status = 'approved';
    request.approvedBy = userId;
    this.pendingApprovals.delete(requestId);

    return request;
  }

  /**
   * Reject a pending request
   */
  async reject(requestId: string, userId: string, reason?: string): Promise<ApprovalRequest | null> {
    const request = this.pendingApprovals.get(requestId);
    if (!request) return null;

    request.status = 'rejected';
    request.rejectedBy = userId;
    request.reason = reason;
    this.pendingApprovals.delete(requestId);

    return request;
  }

  /**
   * Get a pending approval request
   */
  getPendingApproval(requestId: string): ApprovalRequest | undefined {
    return this.pendingApprovals.get(requestId);
  }

  /**
   * List all pending approvals for a session
   */
  listPendingApprovals(): ApprovalRequest[] {
    return Array.from(this.pendingApprovals.values()).filter(
      r => r.status === 'pending' && new Date(r.expiresAt) > new Date()
    );
  }

  /**
   * Clean up expired approvals
   */
  cleanupExpired(): number {
    let cleaned = 0;
    const now = new Date();

    for (const [id, request] of this.pendingApprovals) {
      if (new Date(request.expiresAt) < now) {
        request.status = 'expired';
        this.pendingApprovals.delete(id);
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
    for (const request of this.pendingApprovals.values()) {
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
    for (const request of this.pendingApprovals.values()) {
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
