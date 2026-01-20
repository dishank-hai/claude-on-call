/**
 * Sentry SDK Client
 * Native integration using REST API for error tracking
 */

import type {
  IntegrationContext,
  SentryIssue,
  SentryEvent,
  ToolDefinition,
} from '../types';

// Mock data for development
const MOCK_ISSUES: SentryIssue[] = [
  {
    id: '12345',
    shortId: 'API-1234',
    title: 'OutOfMemoryError: Java heap space',
    culprit: 'com.api.service.DataProcessor.process',
    count: 156,
    userCount: 89,
    firstSeen: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    lastSeen: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    level: 'error',
    status: 'unresolved',
    project: {
      id: 'proj-001',
      slug: 'production-api',
    },
    metadata: {
      type: 'OutOfMemoryError',
      value: 'Java heap space',
      filename: 'DataProcessor.java',
      function: 'process',
    },
  },
  {
    id: '12346',
    shortId: 'API-1235',
    title: 'TimeoutException: Request timed out after 30000ms',
    culprit: 'com.api.client.ExternalServiceClient.call',
    count: 42,
    userCount: 31,
    firstSeen: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    lastSeen: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    level: 'error',
    status: 'unresolved',
    project: {
      id: 'proj-001',
      slug: 'production-api',
    },
    metadata: {
      type: 'TimeoutException',
      value: 'Request timed out after 30000ms',
      filename: 'ExternalServiceClient.java',
      function: 'call',
    },
  },
];

const MOCK_EVENT: SentryEvent = {
  eventID: 'evt-001',
  message: 'OutOfMemoryError: Java heap space',
  timestamp: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
  tags: [
    { key: 'environment', value: 'production' },
    { key: 'server', value: 'production-api-1' },
    { key: 'level', value: 'error' },
  ],
  context: {
    runtime: {
      name: 'Java',
      version: '17.0.1',
    },
    os: {
      name: 'Linux',
      version: '5.15.0',
    },
  },
  entries: [
    {
      type: 'exception',
      data: {
        values: [
          {
            type: 'OutOfMemoryError',
            value: 'Java heap space',
            stacktrace: {
              frames: [
                { filename: 'DataProcessor.java', function: 'process', lineno: 142 },
                { filename: 'BatchJob.java', function: 'execute', lineno: 87 },
                { filename: 'Scheduler.java', function: 'run', lineno: 56 },
              ],
            },
          },
        ],
      },
    },
  ],
};

export class SentryClient {
  private authToken: string;
  private db: D1Database;
  private useMocks: boolean;
  private baseUrl = 'https://sentry.io/api/0';
  private organizationSlug = 'your-org'; // Would be configured

  constructor(context: IntegrationContext) {
    this.authToken = context.apiKeys.sentry;
    this.db = context.db;
    this.useMocks = context.useMocks;
  }

  /**
   * Get a Sentry issue by ID
   */
  async getIssue(issueId: string): Promise<{ issue: SentryIssue; latestEvent: SentryEvent | null }> {
    if (this.useMocks) {
      const issue = MOCK_ISSUES.find(i => i.id === issueId || i.shortId === issueId);
      if (!issue) {
        throw new Error(`Issue ${issueId} not found`);
      }
      return { issue, latestEvent: MOCK_EVENT };
    }

    const [issueResponse, eventResponse] = await Promise.all([
      fetch(`${this.baseUrl}/issues/${issueId}/`, {
        headers: this.getHeaders(),
      }),
      fetch(`${this.baseUrl}/issues/${issueId}/events/latest/`, {
        headers: this.getHeaders(),
      }),
    ]);

    if (!issueResponse.ok) {
      if (issueResponse.status === 404) {
        throw new Error(`Issue ${issueId} not found`);
      }
      throw new Error(`Sentry API error: ${issueResponse.status}`);
    }

    const issue = await issueResponse.json() as SentryIssue;
    let latestEvent: SentryEvent | null = null;

    if (eventResponse.ok) {
      latestEvent = await eventResponse.json() as SentryEvent;
    }

    return { issue, latestEvent };
  }

  /**
   * List recent errors for a project
   */
  async listRecentErrors(options: {
    projectSlug: string;
    query?: string;
    since?: string;
    until?: string;
    limit?: number;
  }): Promise<SentryIssue[]> {
    if (this.useMocks) {
      let filtered = MOCK_ISSUES;
      if (options.projectSlug && options.projectSlug !== 'production-api') {
        filtered = [];
      }
      if (options.query) {
        const q = options.query.toLowerCase();
        filtered = filtered.filter(i =>
          i.title.toLowerCase().includes(q) ||
          i.culprit.toLowerCase().includes(q)
        );
      }
      return filtered.slice(0, options.limit ?? 25);
    }

    const params = new URLSearchParams();
    if (options.query) params.set('query', options.query);
    if (options.since) params.set('start', options.since);
    if (options.until) params.set('end', options.until);
    params.set('limit', String(options.limit ?? 25));

    const response = await fetch(
      `${this.baseUrl}/projects/${this.organizationSlug}/${options.projectSlug}/issues/?${params}`,
      { headers: this.getHeaders() }
    );

    if (!response.ok) {
      throw new Error(`Sentry API error: ${response.status}`);
    }

    return response.json() as Promise<SentryIssue[]>;
  }

  /**
   * Correlate Sentry errors with an incident time
   * Finds errors within ±15 minutes of incident
   */
  async correlateWithIncident(options: {
    incidentTime: string;
    projectSlugs: string[];
    windowMinutes?: number;
  }): Promise<Array<{ issue: SentryIssue; correlation: CorrelationResult }>> {
    const windowMinutes = options.windowMinutes ?? 15;
    const incidentTimeMs = new Date(options.incidentTime).getTime();
    const since = new Date(incidentTimeMs - windowMinutes * 60 * 1000).toISOString();
    const until = new Date(incidentTimeMs + windowMinutes * 60 * 1000).toISOString();

    const results: Array<{ issue: SentryIssue; correlation: CorrelationResult }> = [];

    for (const projectSlug of options.projectSlugs) {
      const issues = await this.listRecentErrors({
        projectSlug,
        since,
        until,
        limit: 50,
      });

      for (const issue of issues) {
        const correlation = this.calculateCorrelation(issue, options.incidentTime, windowMinutes);
        if (correlation.score > 0.3) {
          results.push({ issue, correlation });
        }
      }
    }

    // Sort by correlation score descending
    results.sort((a, b) => b.correlation.score - a.correlation.score);

    return results;
  }

  /**
   * Get stacktrace for an issue
   */
  async getStacktrace(issueId: string): Promise<StackFrame[]> {
    const { latestEvent } = await this.getIssue(issueId);

    if (!latestEvent?.entries) {
      return [];
    }

    const exceptionEntry = latestEvent.entries.find(e => e.type === 'exception');
    if (!exceptionEntry) {
      return [];
    }

    const data = exceptionEntry.data as {
      values?: Array<{
        stacktrace?: {
          frames?: StackFrame[];
        };
      }>;
    };

    const frames: StackFrame[] = [];
    for (const value of data.values ?? []) {
      if (value.stacktrace?.frames) {
        frames.push(...value.stacktrace.frames);
      }
    }

    return frames.reverse(); // Most recent frame first
  }

  /**
   * Resolve an issue
   */
  async resolveIssue(issueId: string): Promise<SentryIssue> {
    if (this.useMocks) {
      const issue = MOCK_ISSUES.find(i => i.id === issueId);
      if (!issue) {
        throw new Error(`Issue ${issueId} not found`);
      }
      issue.status = 'resolved';
      return issue;
    }

    const response = await fetch(`${this.baseUrl}/issues/${issueId}/`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ status: 'resolved' }),
    });

    if (!response.ok) {
      throw new Error(`Failed to resolve issue: ${response.status}`);
    }

    return response.json() as Promise<SentryIssue>;
  }

  /**
   * Assign an issue to a team member
   */
  async assignIssue(issueId: string, userId: string): Promise<void> {
    if (this.useMocks) {
      console.log(`[MOCK] Assigning issue ${issueId} to ${userId}`);
      return;
    }

    const response = await fetch(`${this.baseUrl}/issues/${issueId}/`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({
        assignedTo: userId,
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to assign issue: ${response.status}`);
    }
  }

  // Helper methods

  private calculateCorrelation(
    issue: SentryIssue,
    incidentTime: string,
    windowMinutes: number
  ): CorrelationResult {
    const incidentTimeMs = new Date(incidentTime).getTime();
    const lastSeenMs = new Date(issue.lastSeen).getTime();
    const firstSeenMs = new Date(issue.firstSeen).getTime();
    const windowMs = windowMinutes * 60 * 1000;

    // Time proximity score (0-1)
    const timeDiff = Math.abs(lastSeenMs - incidentTimeMs);
    const timeScore = Math.max(0, 1 - (timeDiff / windowMs));

    // Volume score (based on error count)
    const volumeScore = Math.min(1, issue.count / 100);

    // Recency score (was the error active around incident time?)
    const wasActive = lastSeenMs >= incidentTimeMs - windowMs &&
                      firstSeenMs <= incidentTimeMs + windowMs;
    const recencyScore = wasActive ? 1 : 0;

    // Combined score
    const score = (timeScore * 0.4) + (volumeScore * 0.3) + (recencyScore * 0.3);

    const reasons: string[] = [];
    if (timeScore > 0.7) reasons.push('Occurred close to incident time');
    if (volumeScore > 0.5) reasons.push('High error volume');
    if (wasActive) reasons.push('Active during incident window');

    return {
      score,
      timeProximity: timeScore,
      errorVolume: volumeScore,
      reasons,
    };
  }

  private getHeaders(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.authToken}`,
      'Content-Type': 'application/json',
    };
  }
}

interface CorrelationResult {
  score: number;
  timeProximity: number;
  errorVolume: number;
  reasons: string[];
}

interface StackFrame {
  filename?: string;
  function?: string;
  lineno?: number;
  colno?: number;
  context_line?: string;
  pre_context?: string[];
  post_context?: string[];
}

// Tool definitions for Claude
export const sentryTools: ToolDefinition[] = [
  {
    name: 'sentry_get_issue',
    description: 'Get details of a Sentry issue including the latest event and stacktrace.',
    input_schema: {
      type: 'object',
      properties: {
        issue_id: {
          type: 'string',
          description: 'Sentry issue ID or short ID (e.g., "12345" or "API-1234")',
        },
      },
      required: ['issue_id'],
    },
  },
  {
    name: 'sentry_list_errors',
    description: 'List recent errors for a project, optionally filtered by query and time range.',
    input_schema: {
      type: 'object',
      properties: {
        project_slug: {
          type: 'string',
          description: 'The Sentry project slug',
        },
        query: {
          type: 'string',
          description: 'Search query to filter issues',
        },
        since: {
          type: 'string',
          description: 'Start time in ISO8601 format',
        },
        until: {
          type: 'string',
          description: 'End time in ISO8601 format',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of issues to return (default: 25)',
        },
      },
      required: ['project_slug'],
    },
  },
  {
    name: 'sentry_correlate_incident',
    description: 'Find Sentry errors that correlate with an incident time. Returns errors within ±15 minutes with correlation scores.',
    input_schema: {
      type: 'object',
      properties: {
        incident_time: {
          type: 'string',
          description: 'Incident timestamp in ISO8601 format',
        },
        project_slugs: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of Sentry project slugs to search',
        },
        window_minutes: {
          type: 'number',
          description: 'Time window in minutes (default: 15)',
        },
      },
      required: ['incident_time', 'project_slugs'],
    },
  },
  {
    name: 'sentry_get_stacktrace',
    description: 'Get the full stacktrace for a Sentry issue.',
    input_schema: {
      type: 'object',
      properties: {
        issue_id: {
          type: 'string',
          description: 'Sentry issue ID',
        },
      },
      required: ['issue_id'],
    },
  },
  {
    name: 'sentry_resolve_issue',
    description: 'Mark a Sentry issue as resolved. Requires approval.',
    input_schema: {
      type: 'object',
      properties: {
        issue_id: {
          type: 'string',
          description: 'Sentry issue ID to resolve',
        },
      },
      required: ['issue_id'],
    },
  },
];
