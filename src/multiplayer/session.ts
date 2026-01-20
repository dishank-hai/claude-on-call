/**
 * Multiplayer Session Management
 * Handles concurrent participants with conflict detection
 */

import type { Session, Participant, Command } from '../types';

interface ConflictResult {
  hasConflict: boolean;
  conflictingCommand?: Command;
  reason?: string;
}

/**
 * Priority queue for commands
 */
class PriorityQueue<T extends { priority: number }> {
  private items: T[] = [];

  enqueue(item: T): void {
    let added = false;
    for (let i = 0; i < this.items.length; i++) {
      if (item.priority > (this.items[i]?.priority ?? 0)) {
        this.items.splice(i, 0, item);
        added = true;
        break;
      }
    }
    if (!added) {
      this.items.push(item);
    }
  }

  dequeue(): T | undefined {
    return this.items.shift();
  }

  peek(): T | undefined {
    return this.items[0];
  }

  isEmpty(): boolean {
    return this.items.length === 0;
  }

  toArray(): T[] {
    return [...this.items];
  }

  clear(): void {
    this.items = [];
  }
}

/**
 * Conflict detection between commands
 */
class ConflictResolver {
  // Commands that conflict with each other
  private conflictMatrix: Map<string, Set<string>> = new Map([
    ['pagerduty_resolve', new Set(['pagerduty_escalate', 'pagerduty_acknowledge'])],
    ['pagerduty_escalate', new Set(['pagerduty_resolve'])],
    ['github_create_pr', new Set(['github_create_pr'])], // Same PR creation conflicts
    ['sentry_resolve_issue', new Set(['sentry_resolve_issue'])],
  ]);

  /**
   * Check if two commands conflict
   */
  checkConflict(newCommand: Command, existingCommands: Command[]): ConflictResult {
    const conflictingTypes = this.conflictMatrix.get(newCommand.type);

    if (!conflictingTypes) {
      return { hasConflict: false };
    }

    for (const existing of existingCommands) {
      if (conflictingTypes.has(existing.type)) {
        // Check if they're targeting the same resource
        if (this.sameTarget(newCommand, existing)) {
          return {
            hasConflict: true,
            conflictingCommand: existing,
            reason: `Command '${newCommand.type}' conflicts with pending '${existing.type}' from user ${existing.userId}`,
          };
        }
      }
    }

    return { hasConflict: false };
  }

  private sameTarget(a: Command, b: Command): boolean {
    // Check common target identifiers
    const targetKeys = ['incident_id', 'issue_id', 'repo', 'pr_number'];

    for (const key of targetKeys) {
      if (a.payload[key] && b.payload[key] && a.payload[key] === b.payload[key]) {
        return true;
      }
    }

    return false;
  }
}

/**
 * Session manager for multiplayer collaboration
 */
export class SessionManager {
  private session: Session;
  private commandQueue: PriorityQueue<Command>;
  private conflictResolver: ConflictResolver;
  private pendingCommands: Command[] = [];
  private commandHistory: Command[] = [];
  private maxHistorySize = 100;

  constructor(session: Session) {
    this.session = session;
    this.commandQueue = new PriorityQueue();
    this.conflictResolver = new ConflictResolver();
  }

  /**
   * Add a participant to the session
   */
  addParticipant(userId: string, name: string, role: Participant['role']): Participant {
    const participant: Participant = {
      userId,
      name,
      role,
      joinedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };

    this.session.participants.set(userId, participant);
    this.session.updatedAt = new Date().toISOString();

    return participant;
  }

  /**
   * Remove a participant from the session
   */
  removeParticipant(userId: string): boolean {
    const removed = this.session.participants.delete(userId);
    if (removed) {
      this.session.updatedAt = new Date().toISOString();

      // If commander left, reassign
      if (this.session.commander === userId) {
        this.reassignCommander();
      }
    }
    return removed;
  }

  /**
   * Update participant's last active time
   */
  touchParticipant(userId: string): void {
    const participant = this.session.participants.get(userId);
    if (participant) {
      participant.lastActiveAt = new Date().toISOString();
    }
  }

  /**
   * Promote a participant to commander
   */
  promoteToCommander(userId: string): boolean {
    const participant = this.session.participants.get(userId);
    if (!participant) return false;

    // Demote current commander
    if (this.session.commander) {
      const currentCommander = this.session.participants.get(this.session.commander);
      if (currentCommander) {
        currentCommander.role = 'responder';
      }
    }

    participant.role = 'commander';
    this.session.commander = userId;
    this.session.updatedAt = new Date().toISOString();

    return true;
  }

  /**
   * Submit a command for execution
   */
  submitCommand(command: Omit<Command, 'id' | 'timestamp'>): { accepted: boolean; conflict?: ConflictResult } {
    const fullCommand: Command = {
      ...command,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    };

    // Check for conflicts with pending commands
    const conflict = this.conflictResolver.checkConflict(fullCommand, this.pendingCommands);

    if (conflict.hasConflict) {
      return { accepted: false, conflict };
    }

    // Add to queue
    this.commandQueue.enqueue(fullCommand);
    this.pendingCommands.push(fullCommand);

    // Update participant activity
    this.touchParticipant(command.userId);

    return { accepted: true };
  }

  /**
   * Get next command to process
   */
  getNextCommand(): Command | undefined {
    return this.commandQueue.dequeue();
  }

  /**
   * Mark command as completed
   */
  completeCommand(commandId: string): void {
    // Remove from pending
    this.pendingCommands = this.pendingCommands.filter(c => c.id !== commandId);

    // Add to history
    const command = this.commandHistory.find(c => c.id === commandId);
    if (!command) {
      // Find in pending and add to history
      const completed = this.pendingCommands.find(c => c.id === commandId);
      if (completed) {
        this.commandHistory.push(completed);
      }
    }

    // Trim history
    if (this.commandHistory.length > this.maxHistorySize) {
      this.commandHistory = this.commandHistory.slice(-this.maxHistorySize);
    }
  }

  /**
   * Cancel a pending command
   */
  cancelCommand(commandId: string, userId: string): boolean {
    const index = this.pendingCommands.findIndex(c => c.id === commandId);
    if (index === -1) return false;

    const command = this.pendingCommands[index];
    if (!command) return false;

    // Only commander or command owner can cancel
    if (command.userId !== userId && this.session.commander !== userId) {
      return false;
    }

    this.pendingCommands.splice(index, 1);
    return true;
  }

  /**
   * Get all pending commands
   */
  getPendingCommands(): Command[] {
    return [...this.pendingCommands];
  }

  /**
   * Get command history
   */
  getCommandHistory(limit?: number): Command[] {
    const history = [...this.commandHistory];
    return limit ? history.slice(-limit) : history;
  }

  /**
   * Get session state
   */
  getSession(): Session {
    return this.session;
  }

  /**
   * Check if user has permission for an action
   */
  hasPermission(userId: string, action: 'command' | 'approve' | 'commander_action'): boolean {
    const participant = this.session.participants.get(userId);
    if (!participant) return false;

    switch (action) {
      case 'command':
        // All participants can submit commands
        return true;

      case 'approve':
        // Commanders and responders can approve
        return participant.role === 'commander' || participant.role === 'responder';

      case 'commander_action':
        // Only commander
        return participant.role === 'commander';

      default:
        return false;
    }
  }

  /**
   * Get active participants (active in last 5 minutes)
   */
  getActiveParticipants(): Participant[] {
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;

    return Array.from(this.session.participants.values()).filter(p => {
      const lastActive = new Date(p.lastActiveAt).getTime();
      return lastActive >= fiveMinutesAgo;
    });
  }

  /**
   * Reassign commander to most active responder
   */
  private reassignCommander(): void {
    const responders = Array.from(this.session.participants.values())
      .filter(p => p.role === 'responder')
      .sort((a, b) => new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime());

    if (responders.length > 0 && responders[0]) {
      this.promoteToCommander(responders[0].userId);
    } else {
      this.session.commander = null;
    }
  }
}

/**
 * Attribution tracking for actions
 */
export class AttributionTracker {
  private attributions: Map<string, {
    actionId: string;
    primaryActor: { id: string; type: 'human' | 'agent' };
    approvers: string[];
    witnesses: string[];
    timestamp: string;
  }> = new Map();

  /**
   * Record an action with attribution
   */
  record(
    actionId: string,
    primaryActorId: string,
    primaryActorType: 'human' | 'agent',
    session: Session
  ): void {
    const activeParticipants = Array.from(session.participants.keys());

    this.attributions.set(actionId, {
      actionId,
      primaryActor: { id: primaryActorId, type: primaryActorType },
      approvers: [],
      witnesses: activeParticipants.filter(id => id !== primaryActorId),
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Add an approver to an action
   */
  addApprover(actionId: string, approverId: string): void {
    const attribution = this.attributions.get(actionId);
    if (attribution && !attribution.approvers.includes(approverId)) {
      attribution.approvers.push(approverId);
      // Remove from witnesses if was witness
      attribution.witnesses = attribution.witnesses.filter(id => id !== approverId);
    }
  }

  /**
   * Get attribution for an action
   */
  getAttribution(actionId: string) {
    return this.attributions.get(actionId);
  }

  /**
   * Get all attributions
   */
  getAllAttributions() {
    return Array.from(this.attributions.values());
  }
}
