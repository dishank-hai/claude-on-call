/**
 * Sumo Logic SDK Client
 * Native integration using REST API with job-based async search
 */

import type {
  IntegrationContext,
  SumoLogEntry,
  SumoSearchJob,
  ToolDefinition,
} from '../types';

// Mock data for development
const MOCK_LOGS: SumoLogEntry[] = [
  {
    _messagetime: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    _raw: 'ERROR [production-api-1] OutOfMemoryError: Java heap space',
    _sourcehost: 'production-api-1',
    _sourcename: '/var/log/app/application.log',
    _collector: 'production-collector',
    level: 'ERROR',
    service: 'api',
  },
  {
    _messagetime: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
    _raw: 'WARN [production-api-1] GC overhead limit exceeded, triggering full GC',
    _sourcehost: 'production-api-1',
    _sourcename: '/var/log/app/application.log',
    _collector: 'production-collector',
    level: 'WARN',
    service: 'api',
  },
  {
    _messagetime: new Date(Date.now() - 14 * 60 * 1000).toISOString(),
    _raw: 'INFO [production-api-1] Request rate: 5000 req/s, response time p99: 2500ms',
    _sourcehost: 'production-api-1',
    _sourcename: '/var/log/app/metrics.log',
    _collector: 'production-collector',
    level: 'INFO',
    service: 'api',
  },
];

export class SumoLogicClient {
  private accessId: string;
  private accessKey: string;
  private db: D1Database;
  private useMocks: boolean;
  private baseUrl = 'https://api.sumologic.com/api/v1';
  private searchTimeoutMs = 5 * 60 * 1000; // 5 minutes
  private pollIntervalMs = 1000; // Start with 1 second
  private maxPollIntervalMs = 10000; // Max 10 seconds

  constructor(context: IntegrationContext) {
    this.accessId = context.apiKeys.sumo.accessId;
    this.accessKey = context.apiKeys.sumo.accessKey;
    this.db = context.db;
    this.useMocks = context.useMocks;
  }

  /**
   * Search logs with a query
   */
  async searchLogs(options: {
    query: string;
    from: string;
    to: string;
    limit?: number;
    timeZone?: string;
  }): Promise<SumoLogEntry[]> {
    if (this.useMocks) {
      // Filter mock logs based on time range
      const fromTime = new Date(options.from).getTime();
      const toTime = new Date(options.to).getTime();
      return MOCK_LOGS.filter(log => {
        const logTime = new Date(log._messagetime).getTime();
        return logTime >= fromTime && logTime <= toTime;
      }).slice(0, options.limit ?? 100);
    }

    // Create search job
    const job = await this.createSearchJob(options);

    // Poll for results
    const results = await this.pollForResults(job.id, {
      limit: options.limit ?? 100,
    });

    return results;
  }

  /**
   * Get context around a specific log message
   */
  async getLogContext(options: {
    messageId: string;
    linesBefore?: number;
    linesAfter?: number;
  }): Promise<SumoLogEntry[]> {
    if (this.useMocks) {
      // Return surrounding mock logs
      return MOCK_LOGS;
    }

    // In real implementation, we'd use the message's timestamp
    // to query surrounding logs
    const linesBefore = options.linesBefore ?? 10;
    const linesAfter = options.linesAfter ?? 10;

    // This is a simplified implementation - real one would need
    // the actual timestamp and source from the message
    const query = `_messageId="${options.messageId}"`;
    const now = new Date();
    const from = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
    const to = now.toISOString();

    return this.searchLogs({
      query,
      from,
      to,
      limit: linesBefore + linesAfter + 1,
    });
  }

  /**
   * Search for errors around an incident time
   */
  async searchErrorsAroundIncident(options: {
    incidentTime: string;
    windowMinutes?: number;
    services?: string[];
  }): Promise<SumoLogEntry[]> {
    const windowMinutes = options.windowMinutes ?? 15;
    const incidentTimeMs = new Date(options.incidentTime).getTime();
    const from = new Date(incidentTimeMs - windowMinutes * 60 * 1000).toISOString();
    const to = new Date(incidentTimeMs + windowMinutes * 60 * 1000).toISOString();

    let query = '(error OR exception OR fatal OR critical)';
    if (options.services && options.services.length > 0) {
      const serviceFilter = options.services.map(s => `service="${s}"`).join(' OR ');
      query = `${query} AND (${serviceFilter})`;
    }

    return this.searchLogs({ query, from, to, limit: 100 });
  }

  /**
   * Get aggregated metrics from logs
   */
  async getMetrics(options: {
    query: string;
    from: string;
    to: string;
    aggregation: 'count' | 'avg' | 'sum' | 'min' | 'max';
    groupBy?: string;
  }): Promise<Record<string, number>> {
    if (this.useMocks) {
      return {
        'error_count': 15,
        'warn_count': 42,
        'total': 57,
      };
    }

    // Build aggregation query
    let aggregatedQuery = options.query;
    if (options.groupBy) {
      aggregatedQuery += ` | ${options.aggregation} by ${options.groupBy}`;
    } else {
      aggregatedQuery += ` | ${options.aggregation}`;
    }

    const job = await this.createSearchJob({
      query: aggregatedQuery,
      from: options.from,
      to: options.to,
    });

    // For aggregation queries, we get records instead of messages
    const records = await this.pollForRecords(job.id);
    return records;
  }

  // Private methods

  private async createSearchJob(options: {
    query: string;
    from: string;
    to: string;
    timeZone?: string;
  }): Promise<SumoSearchJob> {
    const response = await fetch(`${this.baseUrl}/search/jobs`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        query: options.query,
        from: options.from,
        to: options.to,
        timeZone: options.timeZone ?? 'UTC',
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Sumo Logic API error: ${response.status} - ${error}`);
    }

    const data = await response.json() as { id: string };
    return { id: data.id, status: 'NOT STARTED' };
  }

  private async pollForResults(
    jobId: string,
    options: { limit?: number } = {}
  ): Promise<SumoLogEntry[]> {
    const limit = options.limit ?? 100;
    const startTime = Date.now();
    let pollInterval = this.pollIntervalMs;

    while (Date.now() - startTime < this.searchTimeoutMs) {
      const status = await this.getJobStatus(jobId);

      if (status.status === 'DONE GATHERING RESULTS') {
        // Fetch messages
        const response = await fetch(
          `${this.baseUrl}/search/jobs/${jobId}/messages?offset=0&limit=${limit}`,
          { headers: this.getHeaders() }
        );

        if (!response.ok) {
          throw new Error(`Failed to get search results: ${response.status}`);
        }

        const data = await response.json() as { messages: Array<{ map: SumoLogEntry }> };

        // Delete the job to clean up
        await this.deleteJob(jobId);

        return data.messages.map(m => m.map);
      }

      if (status.status === 'FORCE PAUSED') {
        throw new Error('Search job was force paused');
      }

      // Exponential backoff
      await this.sleep(pollInterval);
      pollInterval = Math.min(pollInterval * 1.5, this.maxPollIntervalMs);
    }

    // Timeout - delete job and throw
    await this.deleteJob(jobId);
    throw new Error('Search timed out after 5 minutes');
  }

  private async pollForRecords(jobId: string): Promise<Record<string, number>> {
    const startTime = Date.now();
    let pollInterval = this.pollIntervalMs;

    while (Date.now() - startTime < this.searchTimeoutMs) {
      const status = await this.getJobStatus(jobId);

      if (status.status === 'DONE GATHERING RESULTS') {
        const response = await fetch(
          `${this.baseUrl}/search/jobs/${jobId}/records?offset=0&limit=100`,
          { headers: this.getHeaders() }
        );

        if (!response.ok) {
          throw new Error(`Failed to get search records: ${response.status}`);
        }

        const data = await response.json() as { records: Array<{ map: Record<string, string> }> };
        await this.deleteJob(jobId);

        // Convert records to number map
        const result: Record<string, number> = {};
        for (const record of data.records) {
          for (const [key, value] of Object.entries(record.map)) {
            const numValue = parseFloat(value);
            if (!isNaN(numValue)) {
              result[key] = numValue;
            }
          }
        }
        return result;
      }

      await this.sleep(pollInterval);
      pollInterval = Math.min(pollInterval * 1.5, this.maxPollIntervalMs);
    }

    await this.deleteJob(jobId);
    throw new Error('Search timed out');
  }

  private async getJobStatus(jobId: string): Promise<SumoSearchJob> {
    const response = await fetch(`${this.baseUrl}/search/jobs/${jobId}`, {
      headers: this.getHeaders(),
    });

    if (!response.ok) {
      throw new Error(`Failed to get job status: ${response.status}`);
    }

    return response.json() as Promise<SumoSearchJob>;
  }

  private async deleteJob(jobId: string): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/search/jobs/${jobId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      });
    } catch {
      // Ignore delete errors
    }
  }

  private getHeaders(): Record<string, string> {
    const auth = btoa(`${this.accessId}:${this.accessKey}`);
    return {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Tool definitions for Claude
export const sumoTools: ToolDefinition[] = [
  {
    name: 'sumo_search_logs',
    description: 'Search Sumo Logic logs with a query. Returns matching log entries within the specified time range.',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Sumo Logic search query (e.g., "error AND service=api")',
        },
        from: {
          type: 'string',
          description: 'Start time in ISO8601 format',
        },
        to: {
          type: 'string',
          description: 'End time in ISO8601 format',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of logs to return (default: 100)',
        },
      },
      required: ['query', 'from', 'to'],
    },
  },
  {
    name: 'sumo_get_context',
    description: 'Get log lines before and after a specific log message for context.',
    input_schema: {
      type: 'object',
      properties: {
        message_id: {
          type: 'string',
          description: 'The Sumo Logic message ID',
        },
        lines_before: {
          type: 'number',
          description: 'Number of lines before (default: 10)',
        },
        lines_after: {
          type: 'number',
          description: 'Number of lines after (default: 10)',
        },
      },
      required: ['message_id'],
    },
  },
  {
    name: 'sumo_search_errors',
    description: 'Search for errors around an incident time. Automatically filters for error-level logs.',
    input_schema: {
      type: 'object',
      properties: {
        incident_time: {
          type: 'string',
          description: 'Incident timestamp in ISO8601 format',
        },
        window_minutes: {
          type: 'number',
          description: 'Time window in minutes before and after (default: 15)',
        },
        services: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of services to filter by',
        },
      },
      required: ['incident_time'],
    },
  },
  {
    name: 'sumo_get_metrics',
    description: 'Get aggregated metrics from logs (count, avg, sum, min, max).',
    input_schema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Base query to aggregate',
        },
        from: {
          type: 'string',
          description: 'Start time in ISO8601 format',
        },
        to: {
          type: 'string',
          description: 'End time in ISO8601 format',
        },
        aggregation: {
          type: 'string',
          enum: ['count', 'avg', 'sum', 'min', 'max'],
          description: 'Aggregation function to apply',
        },
        group_by: {
          type: 'string',
          description: 'Field to group results by',
        },
      },
      required: ['query', 'from', 'to', 'aggregation'],
    },
  },
];
