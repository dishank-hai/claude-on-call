/**
 * Agent Orchestrator
 * Core agentic loop using Claude SDK with tool execution
 */

import Anthropic from '@anthropic-ai/sdk';
import type {
  AgentRequest,
  AgentResponse,
  AgentAction,
  Session,
  Actor,
  IntegrationContext,
} from '../types';
import { allTools, createIntegrations } from '../integrations';
import type { Integrations } from '../integrations';
import { ApprovalGate } from '../safety/approval';
import { CircuitBreaker } from '../safety/circuit-breaker';
import { AuditLogger } from '../safety/audit';

const SYSTEM_PROMPT = `You are Claude on Call, an AI-powered incident response agent. You help engineering teams triage and resolve production incidents.

## Your Capabilities
- Query PagerDuty for incident details and alerts
- Search Sumo Logic logs for errors and patterns
- Correlate Sentry errors with incidents
- Analyze GitHub deployments and code changes
- Create fix PRs when appropriate (requires approval)

## Guidelines
1. **Gather Context First**: Before making conclusions, collect data from multiple sources
2. **Be Thorough**: Check logs, errors, deployments, and recent changes
3. **Explain Your Reasoning**: Share your analysis and hypotheses with the team
4. **Request Approval**: Destructive or write actions require human approval
5. **Stay Focused**: Address the specific incident at hand
6. **Be Concise**: Provide actionable insights, not walls of text

## Response Format
When analyzing an incident:
1. Summarize what you found (2-3 sentences)
2. List key findings with evidence
3. Propose next steps or a hypothesis
4. If you can create a fix, offer to do so

## Safety
- Never execute prohibited actions
- Always request approval for write operations
- If uncertain, ask for clarification
- Stop if the circuit breaker trips`;

interface Message {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}

type ContentBlock = TextBlock | ToolUseBlock | ToolResultBlock;

interface TextBlock {
  type: 'text';
  text: string;
}

interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input: Record<string, unknown>;
}

interface ToolResultBlock {
  type: 'tool_result';
  tool_use_id: string;
  content: string;
  is_error?: boolean;
}

// Session turn limit to prevent runaway API costs
const MAX_TURNS_PER_SESSION = 50;

/**
 * Orchestrates the Claude agent loop for incident investigation.
 * Manages tool execution, approval workflows, and conversation history.
 *
 * The orchestrator runs an agentic loop that:
 * - Sends messages to Claude with available tools
 * - Processes tool calls and executes them against integrations
 * - Handles approval gates for sensitive operations
 * - Tracks circuit breaker state to prevent runaway errors
 * - Maintains audit logs of all actions
 */
export class AgentOrchestrator {
  private client: Anthropic;
  private integrations: Integrations;
  private approvalGate: ApprovalGate;
  private circuitBreaker: CircuitBreaker;
  private auditLogger: AuditLogger;
  private messages: Message[] = [];
  private actions: AgentAction[] = [];
  private maxTurns = 10;
  private currentTurn = 0;
  private sessionTurnCount = 0;

  constructor(
    apiKey: string,
    context: IntegrationContext,
    r2Bucket: R2Bucket,
    sessionId: string,
    incidentId: string
  ) {
    this.client = new Anthropic({ apiKey });
    this.integrations = createIntegrations(context);
    this.approvalGate = new ApprovalGate();
    this.circuitBreaker = new CircuitBreaker({}, (state) => {
      console.error('[CIRCUIT BREAKER TRIPPED]', state);
    });
    this.auditLogger = new AuditLogger(r2Bucket, context.db, sessionId, incidentId);
  }

  /**
   * Process a user request through the agent loop.
   *
   * Executes an agentic loop that sends messages to Claude, processes tool calls,
   * and handles approval workflows. The loop continues until Claude returns a final
   * response, requests approval for a sensitive action, or the maximum turn limit
   * is reached.
   *
   * @param request - The agent request containing session context, user message, and user info
   * @returns Agent response with status ('complete', 'pending_approval', or 'error'),
   *          the assistant's message, and a list of all actions taken
   */
  async process(request: AgentRequest): Promise<AgentResponse> {
    // Check session turn limit to prevent API cost abuse
    if (this.sessionTurnCount >= MAX_TURNS_PER_SESSION) {
      return {
        message: 'Session turn limit exceeded. Please start a new session to continue.',
        actions: this.actions,
        status: 'error',
      };
    }

    // Increment session turn count
    this.sessionTurnCount++;

    // Check circuit breaker
    if (!this.circuitBreaker.canExecute()) {
      return {
        message: '⚠️ The agent is currently paused due to too many errors. Please wait for the circuit breaker to reset or contact an administrator.',
        actions: [],
        status: 'error',
      };
    }

    // Add user message
    this.messages.push({
      role: 'user',
      content: request.message,
    });

    const agentActor: Actor = {
      id: 'claude-on-call',
      type: 'agent',
      name: 'Claude on Call',
    };

    try {
      while (this.currentTurn < this.maxTurns) {
        this.currentTurn++;

        const response = await this.client.messages.create({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 8096,
          system: this.buildSystemPrompt(request.session),
          messages: this.messages as Anthropic.MessageParam[],
          tools: allTools as Anthropic.Tool[],
        });

        // Check for stop reason
        if (response.stop_reason === 'end_turn') {
          // Extract final text response
          const textContent = response.content.find(b => b.type === 'text');
          const message = textContent && 'text' in textContent ? textContent.text : '';

          this.circuitBreaker.recordSuccess();
          await this.auditLogger.flush();

          return {
            message,
            actions: this.actions,
            status: 'complete',
          };
        }

        // Process tool uses
        const toolUses = response.content.filter(b => b.type === 'tool_use') as ToolUseBlock[];

        if (toolUses.length === 0) {
          // No tools and not end_turn - extract any text
          const textContent = response.content.find(b => b.type === 'text');
          const message = textContent && 'text' in textContent ? textContent.text : 'Processing complete.';

          return {
            message,
            actions: this.actions,
            status: 'complete',
          };
        }

        // Add assistant message with tool uses
        this.messages.push({
          role: 'assistant',
          content: response.content as ContentBlock[],
        });

        // Process each tool use
        const toolResults: ToolResultBlock[] = [];

        for (const toolUse of toolUses) {
          const action: AgentAction = {
            id: toolUse.id,
            type: toolUse.name,
            input: toolUse.input,
            status: 'pending',
            attribution: {
              primaryActor: agentActor,
              approvers: [],
              witnesses: Array.from(request.session.participants.keys()),
              timestamp: new Date().toISOString(),
              sessionId: request.session.id,
              incidentId: request.session.incidentId,
            },
            timestamp: new Date().toISOString(),
          };

          // Check approval
          const approval = await this.approvalGate.check(
            toolUse.name,
            toolUse.input,
            request.session,
            agentActor
          );

          if (approval.required && !approval.granted) {
            // Request approval
            const approvalRequest = await this.approvalGate.requestApproval(
              toolUse.name,
              toolUse.input,
              request.session,
              agentActor
            );

            action.status = 'pending';
            this.actions.push(action);

            await this.auditLogger.flush();

            return {
              message: `🔐 **Approval Required**\n\nI need approval to execute \`${toolUse.name}\`.\n\nApproval ID: \`${approvalRequest.id}\`\nLevel: ${approval.level}\n\nReply with "approve" or "reject".`,
              actions: this.actions,
              status: 'pending_approval',
              metadata: {
                approvalRequestId: approvalRequest.id,
                toolName: toolUse.name,
                toolInput: toolUse.input,
              },
            };
          }

          // Execute tool
          try {
            const result = await this.executeTool(toolUse.name, toolUse.input, request);

            action.output = result;
            action.status = 'executed';
            this.actions.push(action);

            toolResults.push({
              type: 'tool_result',
              tool_use_id: toolUse.id,
              content: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
            });

            // Log to audit
            await this.auditLogger.logToolExecution(
              agentActor,
              toolUse.name,
              toolUse.input,
              result,
              'success',
              []
            );

            this.circuitBreaker.recordSuccess();
          } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';

            action.status = 'failed';
            action.output = { error: errorMessage };
            this.actions.push(action);

            toolResults.push({
              type: 'tool_result',
              tool_use_id: toolUse.id,
              content: `Error: ${errorMessage}`,
              is_error: true,
            });

            // Log failure
            await this.auditLogger.logToolExecution(
              agentActor,
              toolUse.name,
              toolUse.input,
              { error: errorMessage },
              'failure',
              []
            );

            this.circuitBreaker.recordFailure();
          }
        }

        // Add tool results as user message
        this.messages.push({
          role: 'user',
          content: toolResults,
        });
      }

      // Max turns reached
      return {
        message: '⚠️ Maximum processing turns reached. Please continue with a new message.',
        actions: this.actions,
        status: 'complete',
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      this.circuitBreaker.recordFailure();

      return {
        message: `❌ An error occurred: ${errorMessage}`,
        actions: this.actions,
        status: 'error',
      };
    }
  }

  /**
   * Continue processing after a human approves or rejects a pending action.
   *
   * When the agent requests approval for a sensitive operation (e.g., creating a PR,
   * resolving an incident), this method handles the approval response and either
   * executes the approved action or acknowledges the rejection.
   *
   * @param approvalRequestId - The unique ID of the pending approval request
   * @param approved - Whether the action was approved (true) or rejected (false)
   * @param userId - The ID of the user who approved or rejected the action
   * @param request - The original agent request for session context
   * @returns Agent response with the result of the approved action, or acknowledgment of rejection
   */
  async continueWithApproval(
    approvalRequestId: string,
    approved: boolean,
    userId: string,
    request: AgentRequest
  ): Promise<AgentResponse> {
    const approvalRequest = await this.approvalGate.getPendingApproval(approvalRequestId);

    if (!approvalRequest) {
      return {
        message: '❌ Approval request not found or expired.',
        actions: this.actions,
        status: 'error',
      };
    }

    if (approved) {
      await this.approvalGate.approve(approvalRequestId, userId, request.session);

      await this.auditLogger.logApproval(
        { id: userId, type: 'human', name: userId },
        approvalRequest.toolName,
        'approved'
      );

      // Execute the approved tool
      try {
        const result = await this.executeTool(
          approvalRequest.toolName,
          approvalRequest.toolInput,
          request
        );

        const action: AgentAction = {
          id: crypto.randomUUID(),
          type: approvalRequest.toolName,
          input: approvalRequest.toolInput,
          output: result,
          status: 'executed',
          attribution: {
            primaryActor: { id: 'claude-on-call', type: 'agent', name: 'Claude on Call' },
            approvers: [userId],
            witnesses: Array.from(request.session.participants.keys()),
            timestamp: new Date().toISOString(),
            sessionId: request.session.id,
            incidentId: request.session.incidentId,
          },
          timestamp: new Date().toISOString(),
        };

        this.actions.push(action);

        // Add result to messages and continue
        this.messages.push({
          role: 'user',
          content: [{
            type: 'tool_result',
            tool_use_id: approvalRequest.id,
            content: typeof result === 'string' ? result : JSON.stringify(result, null, 2),
          }],
        });

        // Continue the conversation
        return this.process({
          ...request,
          message: 'Continue with the investigation based on the approved action results.',
        });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        return {
          message: `❌ Approved action failed: ${errorMessage}`,
          actions: this.actions,
          status: 'error',
        };
      }
    } else {
      await this.approvalGate.reject(approvalRequestId, userId);

      await this.auditLogger.logApproval(
        { id: userId, type: 'human', name: userId },
        approvalRequest.toolName,
        'rejected'
      );

      this.circuitBreaker.recordRejection();

      return {
        message: `❌ Action \`${approvalRequest.toolName}\` was rejected. Let me know how you'd like to proceed.`,
        actions: this.actions,
        status: 'complete',
      };
    }
  }

  /**
   * Execute a tool
   */
  private async executeTool(
    toolName: string,
    input: Record<string, unknown>,
    request: AgentRequest
  ): Promise<unknown> {
    // PagerDuty tools
    if (toolName === 'pagerduty_get_incident') {
      return this.integrations.pagerduty.getIncident(input.incident_id as string);
    }
    if (toolName === 'pagerduty_acknowledge') {
      return this.integrations.pagerduty.acknowledge(input.incident_id as string, request.userId);
    }
    if (toolName === 'pagerduty_resolve') {
      return this.integrations.pagerduty.resolve(
        input.incident_id as string,
        request.userId,
        input.resolution as string | undefined
      );
    }
    if (toolName === 'pagerduty_list_alerts') {
      return this.integrations.pagerduty.listRecentAlerts({
        serviceId: input.service_id as string | undefined,
        since: input.since as string | undefined,
        until: input.until as string | undefined,
        limit: input.limit as number | undefined,
      });
    }
    if (toolName === 'pagerduty_escalate') {
      return this.integrations.pagerduty.escalate(
        input.incident_id as string,
        input.escalation_policy_id as string,
        request.userId
      );
    }
    if (toolName === 'pagerduty_add_note') {
      return this.integrations.pagerduty.addNote(
        input.incident_id as string,
        input.content as string,
        request.userId
      );
    }

    // Sumo Logic tools
    if (toolName === 'sumo_search_logs') {
      return this.integrations.sumo.searchLogs({
        query: input.query as string,
        from: input.from as string,
        to: input.to as string,
        limit: input.limit as number | undefined,
      });
    }
    if (toolName === 'sumo_get_context') {
      return this.integrations.sumo.getLogContext({
        messageId: input.message_id as string,
        linesBefore: input.lines_before as number | undefined,
        linesAfter: input.lines_after as number | undefined,
      });
    }
    if (toolName === 'sumo_search_errors') {
      return this.integrations.sumo.searchErrorsAroundIncident({
        incidentTime: input.incident_time as string,
        windowMinutes: input.window_minutes as number | undefined,
        services: input.services as string[] | undefined,
      });
    }
    if (toolName === 'sumo_get_metrics') {
      return this.integrations.sumo.getMetrics({
        query: input.query as string,
        from: input.from as string,
        to: input.to as string,
        aggregation: input.aggregation as 'count' | 'avg' | 'sum' | 'min' | 'max',
        groupBy: input.group_by as string | undefined,
      });
    }

    // Sentry tools
    if (toolName === 'sentry_get_issue') {
      return this.integrations.sentry.getIssue(input.issue_id as string);
    }
    if (toolName === 'sentry_list_errors') {
      return this.integrations.sentry.listRecentErrors({
        projectSlug: input.project_slug as string,
        query: input.query as string | undefined,
        since: input.since as string | undefined,
        until: input.until as string | undefined,
        limit: input.limit as number | undefined,
      });
    }
    if (toolName === 'sentry_correlate_incident') {
      return this.integrations.sentry.correlateWithIncident({
        incidentTime: input.incident_time as string,
        projectSlugs: input.project_slugs as string[],
        windowMinutes: input.window_minutes as number | undefined,
      });
    }
    if (toolName === 'sentry_get_stacktrace') {
      return this.integrations.sentry.getStacktrace(input.issue_id as string);
    }
    if (toolName === 'sentry_resolve_issue') {
      return this.integrations.sentry.resolveIssue(input.issue_id as string);
    }

    // GitHub tools
    if (toolName === 'github_get_file') {
      return this.integrations.github.getFileContent({
        owner: input.owner as string,
        repo: input.repo as string,
        path: input.path as string,
        ref: input.ref as string | undefined,
      });
    }
    if (toolName === 'github_get_deployments') {
      return this.integrations.github.getRecentDeployments({
        owner: input.owner as string,
        repo: input.repo as string,
        environment: input.environment as string | undefined,
        limit: input.limit as number | undefined,
      });
    }
    if (toolName === 'github_get_blame') {
      return this.integrations.github.getFileBlame({
        owner: input.owner as string,
        repo: input.repo as string,
        path: input.path as string,
        startLine: input.start_line as number | undefined,
        endLine: input.end_line as number | undefined,
      });
    }
    if (toolName === 'github_search_code') {
      return this.integrations.github.searchCode({
        owner: input.owner as string,
        repo: input.repo as string,
        query: input.query as string,
        limit: input.limit as number | undefined,
      });
    }
    if (toolName === 'github_get_commit') {
      return this.integrations.github.getCommit({
        owner: input.owner as string,
        repo: input.repo as string,
        sha: input.sha as string,
      });
    }
    if (toolName === 'github_create_pr') {
      return this.integrations.github.createFixPR({
        owner: input.owner as string,
        repo: input.repo as string,
        incidentId: input.incident_id as string,
        title: input.title as string,
        body: input.body as string,
        files: input.files as Array<{ path: string; content: string }>,
        baseBranch: input.base_branch as string | undefined,
      });
    }

    throw new Error(`Unknown tool: ${toolName}`);
  }

  /**
   * Build system prompt with session context
   */
  private buildSystemPrompt(session: Session): string {
    const participantList = Array.from(session.participants.values())
      .map(p => `- ${p.name} (${p.role})`)
      .join('\n');

    const sessionContext = `
## Current Session
- Incident ID: ${session.incidentId}
- Channel: ${session.channelId}
- Commander: ${session.commander ?? 'Not assigned'}
- Status: ${session.status}

## Participants
${participantList || 'No participants yet'}
`;

    return SYSTEM_PROMPT + '\n' + sessionContext;
  }
}
