/**
 * Integration Index
 * Exports all SDK clients and tool definitions
 */

import type { IntegrationContext, ToolDefinition } from '../types';
import { PagerDutyClient, pagerdutyTools } from './pagerduty';
import { SumoLogicClient, sumoTools } from './sumologic';
import { SentryClient, sentryTools } from './sentry';
import { GitHubClient, githubTools } from './github';

/**
 * All available tools for Claude
 */
export const allTools: ToolDefinition[] = [
  ...pagerdutyTools,
  ...sumoTools,
  ...sentryTools,
  ...githubTools,
];

/**
 * Create all integration clients
 */
export function createIntegrations(context: IntegrationContext) {
  return {
    pagerduty: new PagerDutyClient(context),
    sumo: new SumoLogicClient(context),
    sentry: new SentryClient(context),
    github: new GitHubClient(context),
  };
}

export type Integrations = ReturnType<typeof createIntegrations>;

/**
 * Tool name to approval level mapping
 */
export const toolApprovalLevels: Record<string, 'AUTONOMOUS' | 'NOTIFY' | 'SINGLE_APPROVAL' | 'COMMANDER_APPROVAL' | 'PROHIBITED'> = {
  // PagerDuty - mostly read operations are autonomous
  'pagerduty_get_incident': 'AUTONOMOUS',
  'pagerduty_list_alerts': 'AUTONOMOUS',
  'pagerduty_acknowledge': 'NOTIFY',
  'pagerduty_add_note': 'NOTIFY',
  'pagerduty_escalate': 'SINGLE_APPROVAL',
  'pagerduty_resolve': 'COMMANDER_APPROVAL',

  // Sumo Logic - all read operations
  'sumo_search_logs': 'AUTONOMOUS',
  'sumo_get_context': 'AUTONOMOUS',
  'sumo_search_errors': 'AUTONOMOUS',
  'sumo_get_metrics': 'AUTONOMOUS',

  // Sentry - mostly read, resolve needs approval
  'sentry_get_issue': 'AUTONOMOUS',
  'sentry_list_errors': 'AUTONOMOUS',
  'sentry_correlate_incident': 'AUTONOMOUS',
  'sentry_get_stacktrace': 'AUTONOMOUS',
  'sentry_resolve_issue': 'SINGLE_APPROVAL',

  // GitHub - read is autonomous, write needs approval
  'github_get_file': 'AUTONOMOUS',
  'github_get_deployments': 'AUTONOMOUS',
  'github_get_blame': 'AUTONOMOUS',
  'github_search_code': 'AUTONOMOUS',
  'github_get_commit': 'AUTONOMOUS',
  'github_create_pr': 'SINGLE_APPROVAL',
};

// Re-export clients and tools
export { PagerDutyClient, pagerdutyTools } from './pagerduty';
export { SumoLogicClient, sumoTools } from './sumologic';
export { SentryClient, sentryTools } from './sentry';
export { GitHubClient, githubTools } from './github';
