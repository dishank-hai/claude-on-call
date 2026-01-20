/**
 * Slack Bot
 * Main entry point for Slack interactions using Bolt SDK
 */

import { App, LogLevel } from '@slack/bolt';
import type { Env, Session, AgentRequest } from '../types';

// Use any for Slack Block Kit types to avoid complex type gymnastics
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyBlock = any;
import { AgentOrchestrator } from '../agent/orchestrator';
import {
  incidentCard,
  approvalRequestBlock,
  thinkingIndicator,
  agentResponseBlock,
  errorBlock,
  helpBlock,
  presenceIndicator,
  handoffSummaryBlock,
} from './blocks';

// Session store (in production, would use Durable Objects)
const sessions = new Map<string, SessionState>();

interface SessionState {
  session: Session;
  orchestrator: AgentOrchestrator;
  threadTs: string;
}

/**
 * Create and configure the Slack Bolt app
 */
export function createSlackApp(env: Env): App {
  const app = new App({
    token: env.SLACK_BOT_TOKEN,
    signingSecret: env.SLACK_SIGNING_SECRET,
    appToken: env.SLACK_APP_TOKEN,
    socketMode: true,
    logLevel: env.ENVIRONMENT === 'development' ? LogLevel.DEBUG : LogLevel.INFO,
  });

  // Handle app mentions
  app.event('app_mention', async ({ event, client, say }) => {
    const { text, user, channel, thread_ts, ts } = event;
    const threadTs = thread_ts ?? ts;

    // Guard against missing user or channel
    if (!user || !channel) {
      console.warn('Missing user or channel in event');
      return;
    }

    // Get or create session for this thread
    let sessionState = sessions.get(threadTs);

    // Parse the command from the mention
    const command = parseCommand(text);

    try {
      switch (command.type) {
        case 'help':
          await say({
            blocks: helpBlock() as AnyBlock[],
            thread_ts: threadTs,
          });
          break;

        case 'investigate':
          sessionState = await handleInvestigate(env, client, say, {
            incidentId: command.incidentId!,
            userId: user,
            channelId: channel,
            threadTs,
          });
          sessions.set(threadTs, sessionState);
          break;

        case 'approve':
        case 'reject':
          if (!sessionState) {
            await say({
              text: 'No active session in this thread. Start an investigation first.',
              thread_ts: threadTs,
            });
            break;
          }
          await handleApproval(sessionState, say, {
            approved: command.type === 'approve',
            userId: user,
            requestId: command.requestId,
            threadTs,
          });
          break;

        case 'handoff':
          if (!sessionState) {
            await say({
              text: 'No active session in this thread.',
              thread_ts: threadTs,
            });
            break;
          }
          await handleHandoff(sessionState, say, {
            fromUserId: user,
            toUserId: command.toUserId!,
            threadTs,
          });
          break;

        case 'status':
          if (!sessionState) {
            await say({
              text: 'No active session in this thread.',
              thread_ts: threadTs,
            });
            break;
          }
          await handleStatus(sessionState, say, threadTs);
          break;

        case 'message':
        default:
          if (!sessionState) {
            // Start a new session with the message
            await say({
              text: 'No active investigation. Use `@Claude on Call investigate <incident_id>` to start.',
              thread_ts: threadTs,
            });
            break;
          }

          // Process the message through the agent
          await handleMessage(sessionState, say, {
            message: command.message || text,
            userId: user,
            threadTs,
          });
          break;
      }
    } catch (error) {
      console.error('Error handling mention:', error);
      await say({
        blocks: errorBlock(error instanceof Error ? error.message : 'An unexpected error occurred') as AnyBlock[],
        thread_ts: threadTs,
      });
    }
  });

  // Handle button actions
  app.action('start_investigation', async ({ ack, body, client }) => {
    await ack();

    if (body.type !== 'block_actions' || !body.actions[0]) return;

    const action = body.actions[0] as { value?: string };
    const incidentId = action.value;
    const userId = body.user.id;
    const channelId = body.channel?.id;
    const threadTs = body.message?.ts;

    if (!channelId || !threadTs || !incidentId) return;

    // Create session and start investigation
    // This is a placeholder - in real impl, env would come from request context
    console.log(`Starting investigation for ${incidentId} by ${userId}`);
  });

  app.action('acknowledge_incident', async ({ ack }) => {
    await ack();
    // Handle acknowledge
  });

  app.action('approve_action', async ({ ack, body, respond }) => {
    await ack();

    if (body.type !== 'block_actions' || !body.actions[0]) return;

    const action = body.actions[0] as { value?: string };
    const requestId = action.value;
    const userId = body.user.id;
    const threadTs = body.message?.thread_ts ?? body.message?.ts;

    if (!threadTs || !requestId) return;

    const sessionState = sessions.get(threadTs);
    if (!sessionState) return;

    // Use respond instead of say for action handlers
    const response = await sessionState.orchestrator.continueWithApproval(
      requestId,
      true,
      userId,
      {
        session: sessionState.session,
        message: '',
        userId,
        threadTs,
        channelId: sessionState.session.channelId,
      }
    );

    await respond({
      blocks: agentResponseBlock(response.message, response.actions) as AnyBlock[],
      replace_original: false,
    });
  });

  app.action('reject_action', async ({ ack, body, respond }) => {
    await ack();

    if (body.type !== 'block_actions' || !body.actions[0]) return;

    const action = body.actions[0] as { value?: string };
    const requestId = action.value;
    const userId = body.user.id;
    const threadTs = body.message?.thread_ts ?? body.message?.ts;

    if (!threadTs || !requestId) return;

    const sessionState = sessions.get(threadTs);
    if (!sessionState) return;

    const response = await sessionState.orchestrator.continueWithApproval(
      requestId,
      false,
      userId,
      {
        session: sessionState.session,
        message: '',
        userId,
        threadTs,
        channelId: sessionState.session.channelId,
      }
    );

    await respond({
      blocks: agentResponseBlock(response.message, response.actions) as AnyBlock[],
      replace_original: false,
    });
  });

  return app;
}

// Command parsing
interface Command {
  type: 'investigate' | 'approve' | 'reject' | 'handoff' | 'status' | 'help' | 'message';
  incidentId?: string;
  requestId?: string;
  toUserId?: string;
  message?: string;
}

function parseCommand(text: string): Command {
  // Remove bot mention
  const cleaned = text.replace(/<@[A-Z0-9]+>/g, '').trim().toLowerCase();

  if (cleaned.startsWith('help')) {
    return { type: 'help' };
  }

  if (cleaned.startsWith('investigate')) {
    const match = cleaned.match(/investigate\s+([A-Za-z0-9-]+)/);
    return {
      type: 'investigate',
      incidentId: match?.[1],
    };
  }

  if (cleaned === 'approve' || cleaned.startsWith('approve')) {
    const match = cleaned.match(/approve\s+([a-f0-9-]+)/);
    return {
      type: 'approve',
      requestId: match?.[1],
    };
  }

  if (cleaned === 'reject' || cleaned.startsWith('reject')) {
    const match = cleaned.match(/reject\s+([a-f0-9-]+)/);
    return {
      type: 'reject',
      requestId: match?.[1],
    };
  }

  if (cleaned.startsWith('handoff')) {
    const match = cleaned.match(/handoff\s+<@([A-Z0-9]+)>/i);
    return {
      type: 'handoff',
      toUserId: match?.[1],
    };
  }

  if (cleaned === 'status') {
    return { type: 'status' };
  }

  return {
    type: 'message',
    message: text.replace(/<@[A-Z0-9]+>/g, '').trim(),
  };
}

// Handlers
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type SayFn = (message: any) => Promise<unknown>;

async function handleInvestigate(
  env: Env,
  _client: unknown,
  say: SayFn,
  options: {
    incidentId: string;
    userId: string;
    channelId: string;
    threadTs: string;
  }
): Promise<SessionState> {
  // Create session
  const session: Session = {
    id: crypto.randomUUID(),
    incidentId: options.incidentId,
    channelId: options.channelId,
    threadTs: options.threadTs,
    participants: new Map(),
    commander: options.userId,
    status: 'active',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Add initiator as commander
  session.participants.set(options.userId, {
    userId: options.userId,
    name: options.userId, // Would fetch from Slack
    role: 'commander',
    joinedAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  // Create orchestrator
  const orchestrator = new AgentOrchestrator(
    env.ANTHROPIC_API_KEY,
    {
      db: env.DB,
      apiKeys: {
        pagerduty: env.PAGERDUTY_API_KEY,
        sumo: {
          accessId: env.SUMO_ACCESS_ID,
          accessKey: env.SUMO_ACCESS_KEY,
        },
        sentry: env.SENTRY_AUTH_TOKEN,
        github: {
          appId: env.GITHUB_APP_ID,
          privateKey: env.GITHUB_PRIVATE_KEY,
        },
      },
      incidentId: options.incidentId,
      userId: options.userId,
      useMocks: env.USE_MOCKS === 'true',
    },
    env.AUDIT_LOGS,
    session.id,
    options.incidentId
  );

  // Show thinking indicator
  await say({
    blocks: thinkingIndicator() as AnyBlock[],
    thread_ts: options.threadTs,
  });

  // Start investigation
  const request: AgentRequest = {
    session,
    message: `Start investigating incident ${options.incidentId}. Gather context from PagerDuty, check logs in Sumo Logic, and look for related Sentry errors.`,
    userId: options.userId,
    threadTs: options.threadTs,
    channelId: options.channelId,
  };

  const response = await orchestrator.process(request);

  // Post response
  await say({
    blocks: [
      ...presenceIndicator(session) as AnyBlock[],
      ...agentResponseBlock(response.message, response.actions) as AnyBlock[],
    ],
    thread_ts: options.threadTs,
  });

  // If pending approval, show approval block
  if (response.status === 'pending_approval' && response.metadata?.approvalRequestId) {
    // Would fetch approval request and show block
  }

  return { session, orchestrator, threadTs: options.threadTs };
}

async function handleMessage(
  sessionState: SessionState,
  say: SayFn,
  options: {
    message: string;
    userId: string;
    threadTs: string;
  }
): Promise<void> {
  // Update participant last active
  const participant = sessionState.session.participants.get(options.userId);
  if (participant) {
    participant.lastActiveAt = new Date().toISOString();
  } else {
    // Add as observer if not in session
    sessionState.session.participants.set(options.userId, {
      userId: options.userId,
      name: options.userId,
      role: 'observer',
      joinedAt: new Date().toISOString(),
      lastActiveAt: new Date().toISOString(),
    });
  }

  // Show thinking
  await say({
    blocks: thinkingIndicator() as AnyBlock[],
    thread_ts: options.threadTs,
  });

  // Process message
  const request: AgentRequest = {
    session: sessionState.session,
    message: options.message,
    userId: options.userId,
    threadTs: options.threadTs,
    channelId: sessionState.session.channelId,
  };

  const response = await sessionState.orchestrator.process(request);

  // Post response
  await say({
    blocks: agentResponseBlock(response.message, response.actions) as AnyBlock[],
    thread_ts: options.threadTs,
  });
}

async function handleApproval(
  sessionState: SessionState,
  say: SayFn,
  options: {
    approved: boolean;
    userId: string;
    requestId?: string;
    threadTs: string;
  }
): Promise<void> {
  const request: AgentRequest = {
    session: sessionState.session,
    message: '',
    userId: options.userId,
    threadTs: options.threadTs,
    channelId: sessionState.session.channelId,
  };

  // If no request ID, find the most recent pending approval
  const requestId = options.requestId ?? 'latest';

  const response = await sessionState.orchestrator.continueWithApproval(
    requestId,
    options.approved,
    options.userId,
    request
  );

  await say({
    blocks: agentResponseBlock(response.message, response.actions) as AnyBlock[],
    thread_ts: options.threadTs,
  });
}

async function handleHandoff(
  sessionState: SessionState,
  say: SayFn,
  options: {
    fromUserId: string;
    toUserId: string;
    threadTs: string;
  }
): Promise<void> {
  // Generate handoff summary
  const handoff = {
    incidentId: sessionState.session.incidentId,
    from: options.fromUserId,
    to: options.toUserId,
    timestamp: new Date().toISOString(),
    summary: {
      incidentDetails: `Incident ${sessionState.session.incidentId}`,
      timelineSummary: 'Investigation in progress',
      hypotheses: { tested: [] as string[], pending: [] as string[] },
      nextSteps: [] as string[],
      blockers: [] as string[],
      keyDecisions: [] as string[],
    },
  };

  // Update commander
  sessionState.session.commander = options.toUserId;

  // Add new commander to participants
  sessionState.session.participants.set(options.toUserId, {
    userId: options.toUserId,
    name: options.toUserId,
    role: 'commander',
    joinedAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
  });

  // Demote old commander
  const oldCommander = sessionState.session.participants.get(options.fromUserId);
  if (oldCommander) {
    oldCommander.role = 'responder';
  }

  await say({
    blocks: handoffSummaryBlock(handoff) as AnyBlock[],
    thread_ts: options.threadTs,
  });
}

async function handleStatus(
  sessionState: SessionState,
  say: SayFn,
  threadTs: string
): Promise<void> {
  const { session } = sessionState;

  await say({
    blocks: [
      {
        type: 'header',
        text: {
          type: 'plain_text',
          text: '📊 Investigation Status',
          emoji: true,
        },
      },
      {
        type: 'section',
        fields: [
          {
            type: 'mrkdwn',
            text: `*Incident:*\n${session.incidentId}`,
          },
          {
            type: 'mrkdwn',
            text: `*Status:*\n${session.status}`,
          },
          {
            type: 'mrkdwn',
            text: `*Commander:*\n<@${session.commander}>`,
          },
          {
            type: 'mrkdwn',
            text: `*Started:*\n<!date^${Math.floor(new Date(session.createdAt).getTime() / 1000)}^{date_short_pretty} at {time}|${session.createdAt}>`,
          },
        ],
      },
      ...presenceIndicator(session) as AnyBlock[],
    ] as AnyBlock[],
    thread_ts: threadTs,
  });
}
