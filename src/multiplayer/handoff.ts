/**
 * Handoff Automation
 * Generates handoff summaries and manages shift transitions
 */

import type { Session, HandoffSummary, AgentAction } from '../types';

interface HandoffContext {
  session: Session;
  actions: AgentAction[];
  timeline: Array<{
    timestamp: string;
    type: string;
    description: string;
    actor: string;
  }>;
  hypotheses: Array<{
    description: string;
    status: 'pending' | 'confirmed' | 'rejected';
    confidence: number;
  }>;
}

/**
 * Generate a comprehensive handoff summary
 */
export function generateHandoffSummary(
  context: HandoffContext,
  fromUserId: string,
  toUserId: string
): HandoffSummary {
  const { session, actions, timeline, hypotheses } = context;

  // Build timeline summary (last 10 entries)
  const recentTimeline = timeline
    .slice(-10)
    .map(t => `[${formatTime(t.timestamp)}] ${t.description}`)
    .join('\n');

  // Categorize hypotheses
  const testedHypotheses = hypotheses
    .filter(h => h.status !== 'pending')
    .map(h => `${h.description} (${h.status}, ${Math.round(h.confidence * 100)}% confidence)`);

  const pendingHypotheses = hypotheses
    .filter(h => h.status === 'pending')
    .map(h => h.description);

  // Extract next steps from pending actions
  const nextSteps = actions
    .filter(a => a.status === 'pending')
    .map(a => `Execute ${a.type}: ${summarizeInput(a.input)}`);

  // Extract blockers from failed/rejected actions
  const blockers = actions
    .filter(a => a.status === 'failed' || a.status === 'rejected')
    .map(a => `${a.type} ${a.status}: ${a.output ? JSON.stringify(a.output).slice(0, 100) : 'Unknown reason'}`);

  // Extract key decisions from timeline
  const keyDecisions = timeline
    .filter(t => t.type === 'decision')
    .slice(-5)
    .map(t => t.description);

  return {
    incidentId: session.incidentId,
    from: fromUserId,
    to: toUserId,
    timestamp: new Date().toISOString(),
    summary: {
      incidentDetails: buildIncidentDetails(session),
      timelineSummary: recentTimeline || 'No timeline entries recorded',
      hypotheses: {
        tested: testedHypotheses,
        pending: pendingHypotheses,
      },
      nextSteps,
      blockers,
      keyDecisions,
    },
  };
}

/**
 * Execute a handoff between two users
 */
export async function executeHandoff(
  context: HandoffContext,
  fromUserId: string,
  toUserId: string,
  notifyCallback: (message: string, blocks: object[]) => Promise<void>
): Promise<HandoffSummary> {
  const handoff = generateHandoffSummary(context, fromUserId, toUserId);

  // Update session commander
  context.session.commander = toUserId;
  context.session.updatedAt = new Date().toISOString();

  // Update participant roles
  const fromParticipant = context.session.participants.get(fromUserId);
  if (fromParticipant) {
    fromParticipant.role = 'responder';
  }

  let toParticipant = context.session.participants.get(toUserId);
  if (toParticipant) {
    toParticipant.role = 'commander';
  } else {
    // Add new commander
    toParticipant = {
      userId: toUserId,
      name: toUserId, // Would fetch from Slack
      role: 'commander',
      joinedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    };
    context.session.participants.set(toUserId, toParticipant);
  }

  return handoff;
}

/**
 * Check if a handoff is recommended based on shift schedules
 */
export function shouldRecommendHandoff(
  session: Session,
  currentUserId: string,
  shiftEndTime?: Date
): { recommend: boolean; reason?: string } {
  // If shift end time is provided and approaching
  if (shiftEndTime) {
    const timeUntilShiftEnd = shiftEndTime.getTime() - Date.now();
    const thirtyMinutes = 30 * 60 * 1000;

    if (timeUntilShiftEnd <= thirtyMinutes && timeUntilShiftEnd > 0) {
      return {
        recommend: true,
        reason: `Your shift ends in ${Math.round(timeUntilShiftEnd / 60000)} minutes`,
      };
    }
  }

  // Check if commander has been inactive
  const commander = session.commander ? session.participants.get(session.commander) : null;
  if (commander && session.commander === currentUserId) {
    const lastActive = new Date(commander.lastActiveAt).getTime();
    const fifteenMinutes = 15 * 60 * 1000;

    if (Date.now() - lastActive > fifteenMinutes) {
      return {
        recommend: true,
        reason: 'Commander has been inactive for 15+ minutes',
      };
    }
  }

  return { recommend: false };
}

/**
 * Format a handoff summary as markdown
 */
export function formatHandoffAsMarkdown(handoff: HandoffSummary): string {
  const lines: string[] = [
    '# Incident Handoff Summary',
    '',
    `**From:** ${handoff.from}`,
    `**To:** ${handoff.to}`,
    `**Time:** ${handoff.timestamp}`,
    '',
    '## Incident Details',
    handoff.summary.incidentDetails,
    '',
    '## Timeline',
    handoff.summary.timelineSummary,
    '',
  ];

  if (handoff.summary.hypotheses.tested.length > 0) {
    lines.push('## Tested Hypotheses');
    handoff.summary.hypotheses.tested.forEach(h => lines.push(`- ${h}`));
    lines.push('');
  }

  if (handoff.summary.hypotheses.pending.length > 0) {
    lines.push('## Pending Hypotheses');
    handoff.summary.hypotheses.pending.forEach(h => lines.push(`- ${h}`));
    lines.push('');
  }

  if (handoff.summary.nextSteps.length > 0) {
    lines.push('## Next Steps');
    handoff.summary.nextSteps.forEach(s => lines.push(`- [ ] ${s}`));
    lines.push('');
  }

  if (handoff.summary.blockers.length > 0) {
    lines.push('## Blockers');
    handoff.summary.blockers.forEach(b => lines.push(`- ⚠️ ${b}`));
    lines.push('');
  }

  if (handoff.summary.keyDecisions.length > 0) {
    lines.push('## Key Decisions Made');
    handoff.summary.keyDecisions.forEach(d => lines.push(`- ${d}`));
    lines.push('');
  }

  return lines.join('\n');
}

// Helper functions

function formatTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function summarizeInput(input: Record<string, unknown>): string {
  const keys = Object.keys(input);
  if (keys.length === 0) return 'no parameters';

  const summaryParts = keys.slice(0, 3).map(k => {
    const value = input[k];
    if (typeof value === 'string') {
      return `${k}="${value.slice(0, 20)}${value.length > 20 ? '...' : ''}"`;
    }
    return `${k}=${JSON.stringify(value).slice(0, 20)}`;
  });

  return summaryParts.join(', ');
}

function buildIncidentDetails(session: Session): string {
  const participantCount = session.participants.size;
  const commander = session.commander
    ? session.participants.get(session.commander)?.name ?? session.commander
    : 'Not assigned';

  return [
    `Incident ID: ${session.incidentId}`,
    `Status: ${session.status}`,
    `Commander: ${commander}`,
    `Participants: ${participantCount}`,
    `Started: ${formatTime(session.createdAt)}`,
  ].join('\n');
}
