/**
 * Slack Block Kit UI Components
 * Reusable blocks for incident response UI
 */

import type { Incident, Session, AgentAction, ApprovalRequest, HandoffSummary } from '../types';

/**
 * Incident card shown when triaging starts
 */
export function incidentCard(incident: Incident): object[] {
  const severityEmoji = {
    P1: '🔴',
    P2: '🟠',
    P3: '🟡',
    P4: '🟢',
  }[incident.severity];

  const statusEmoji = {
    triggered: '🚨',
    acknowledged: '👀',
    resolved: '✅',
  }[incident.status];

  return [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${severityEmoji} ${incident.title}`,
        emoji: true,
      },
    },
    {
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: `*Severity:*\n${incident.severity}`,
        },
        {
          type: 'mrkdwn',
          text: `*Status:*\n${statusEmoji} ${incident.status}`,
        },
        {
          type: 'mrkdwn',
          text: `*Service:*\n${incident.service}`,
        },
        {
          type: 'mrkdwn',
          text: `*Created:*\n<!date^${Math.floor(new Date(incident.createdAt).getTime() / 1000)}^{date_short_pretty} at {time}|${incident.createdAt}>`,
        },
      ],
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Description:*\n${incident.description || '_No description provided_'}`,
      },
    },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '🔍 Start Investigation',
            emoji: true,
          },
          style: 'primary',
          action_id: 'start_investigation',
          value: incident.id,
        },
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '👀 Acknowledge',
            emoji: true,
          },
          action_id: 'acknowledge_incident',
          value: incident.id,
        },
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '📋 View in PagerDuty',
            emoji: true,
          },
          url: `https://example.pagerduty.com/incidents/${incident.externalId}`,
          action_id: 'view_pagerduty',
        },
      ],
    },
    {
      type: 'divider',
    },
  ];
}

/**
 * Approval request block
 */
export function approvalRequestBlock(request: ApprovalRequest): object[] {
  const levelDescription = {
    AUTONOMOUS: 'No approval needed',
    NOTIFY: 'Notification only',
    SINGLE_APPROVAL: 'Any team member can approve',
    COMMANDER_APPROVAL: 'Incident commander must approve',
    PROHIBITED: 'This action is not allowed',
  }[request.level];

  return [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: '🔐 Approval Required',
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `Claude wants to execute: \`${request.toolName}\``,
      },
    },
    {
      type: 'section',
      fields: [
        {
          type: 'mrkdwn',
          text: `*Approval Level:*\n${request.level}`,
        },
        {
          type: 'mrkdwn',
          text: `*Expires:*\n<!date^${Math.floor(new Date(request.expiresAt).getTime() / 1000)}^{time}|${request.expiresAt}>`,
        },
      ],
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Parameters:*\n\`\`\`${JSON.stringify(request.toolInput, null, 2)}\`\`\``,
      },
    },
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `ℹ️ ${levelDescription}`,
        },
      ],
    },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '✅ Approve',
            emoji: true,
          },
          style: 'primary',
          action_id: 'approve_action',
          value: request.id,
        },
        {
          type: 'button',
          text: {
            type: 'plain_text',
            text: '❌ Reject',
            emoji: true,
          },
          style: 'danger',
          action_id: 'reject_action',
          value: request.id,
        },
      ],
    },
    {
      type: 'divider',
    },
  ];
}

/**
 * Investigation timeline entry
 */
export function timelineEntry(entry: {
  timestamp: string;
  type: string;
  description: string;
  actor: string;
}): object {
  const typeEmoji = {
    event: '📌',
    action: '⚡',
    discovery: '🔍',
    decision: '✅',
  }[entry.type] || '•';

  return {
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `${typeEmoji} *${new Date(entry.timestamp).toLocaleTimeString()}* | ${entry.description} _(${entry.actor})_`,
      },
    ],
  };
}

/**
 * Handoff summary block
 */
export function handoffSummaryBlock(handoff: HandoffSummary): object[] {
  const blocks: object[] = [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: '🔄 Incident Handoff',
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*From:* <@${handoff.from}> → *To:* <@${handoff.to}>`,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Incident:* ${handoff.summary.incidentDetails}`,
      },
    },
    {
      type: 'divider',
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: '*📋 Timeline Summary*',
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: handoff.summary.timelineSummary || '_No timeline entries_',
      },
    },
  ];

  // Hypotheses
  if (handoff.summary.hypotheses.tested.length > 0 || handoff.summary.hypotheses.pending.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: '*🔬 Hypotheses*',
      },
    });

    if (handoff.summary.hypotheses.tested.length > 0) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Tested:*\n${handoff.summary.hypotheses.tested.map(h => `• ${h}`).join('\n')}`,
        },
      });
    }

    if (handoff.summary.hypotheses.pending.length > 0) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*Pending:*\n${handoff.summary.hypotheses.pending.map(h => `• ${h}`).join('\n')}`,
        },
      });
    }
  }

  // Next steps
  if (handoff.summary.nextSteps.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*📝 Next Steps*\n${handoff.summary.nextSteps.map(s => `• ${s}`).join('\n')}`,
      },
    });
  }

  // Blockers
  if (handoff.summary.blockers.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*🚧 Blockers*\n${handoff.summary.blockers.map(b => `• ${b}`).join('\n')}`,
      },
    });
  }

  // Key decisions
  if (handoff.summary.keyDecisions.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*🎯 Key Decisions*\n${handoff.summary.keyDecisions.map(d => `• ${d}`).join('\n')}`,
      },
    });
  }

  blocks.push({
    type: 'divider',
  });

  return blocks;
}

/**
 * Presence indicator showing active participants
 */
export function presenceIndicator(session: Session): object[] {
  const participants = Array.from(session.participants.values());

  if (participants.length === 0) {
    return [{
      type: 'context',
      elements: [{
        type: 'mrkdwn',
        text: '_No participants in session_',
      }],
    }];
  }

  const participantList = participants.map(p => {
    const roleEmoji = {
      commander: '👑',
      responder: '🔧',
      observer: '👁️',
    }[p.role];
    return `${roleEmoji} <@${p.userId}>`;
  }).join(' • ');

  return [{
    type: 'context',
    elements: [{
      type: 'mrkdwn',
      text: `*Active:* ${participantList}`,
    }],
  }];
}

/**
 * Thinking indicator while agent processes
 */
export function thinkingIndicator(): object[] {
  return [
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: '🤔 _Claude is analyzing..._',
        },
      ],
    },
  ];
}

/**
 * Agent response block
 */
export function agentResponseBlock(message: string, actions: AgentAction[]): object[] {
  const blocks: object[] = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: message,
      },
    },
  ];

  // Add action summary if there were tool executions
  const executedActions = actions.filter(a => a.status === 'executed');
  if (executedActions.length > 0) {
    const actionSummary = executedActions
      .map(a => `• \`${a.type}\``)
      .join('\n');

    blocks.push({
      type: 'context',
      elements: [{
        type: 'mrkdwn',
        text: `*Actions taken:*\n${actionSummary}`,
      }],
    });
  }

  return blocks;
}

/**
 * Error block
 */
export function errorBlock(message: string): object[] {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `❌ *Error:* ${message}`,
      },
    },
  ];
}

/**
 * Help/commands block
 */
export function helpBlock(): object[] {
  return [
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: '📚 Claude on Call - Commands',
        emoji: true,
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: '*Mention me with a message to interact:*',
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `• \`@Claude on Call investigate <incident_id>\` - Start investigating an incident
• \`@Claude on Call status\` - Get current investigation status
• \`@Claude on Call search logs <query>\` - Search logs
• \`@Claude on Call check sentry\` - Check for related Sentry errors
• \`@Claude on Call handoff @user\` - Hand off to another engineer
• \`@Claude on Call summarize\` - Get a summary of the investigation
• \`approve\` / \`reject\` - Respond to approval requests`,
      },
    },
    {
      type: 'divider',
    },
  ];
}
