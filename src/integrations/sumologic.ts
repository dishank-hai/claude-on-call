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
  private defaultTimeoutMs = 5 * 60 * 1000; // 5 minutes default

  constructor(context: IntegrationContext) {
    this.accessId = context.apiKeys.sumo.accessId;
    this.accessKey = context.apiKeys.sumo.accessKey;
    this.db = context.db;
    this.useMocks = context.useMocks;
  }

  // ============================================================
  // Non-blocking async search API
  // ============================================================

  /**
   * Start a search job and return the job ID immediately (non-blocking)
   */
  async startSearch(options: {
    query: string;
    from: string;
    to: string;
    timeZone?: string;
  }): Promise<{ jobId: string }> {
    if (this.useMocks) {
      // Return a mock job ID
      return { jobId: `mock-job-${Date.now()}` };
    }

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
    return { jobId: data.id };
  }

  /**
   * Check the status of a search job (non-blocking)
   */
  async getSearchStatus(jobId: string): Promise<SumoSearchJob> {
    if (this.useMocks) {
      // Mock jobs are always done immediately
      return {
        id: jobId,
        status: 'DONE GATHERING RESULTS',
        messageCount: MOCK_LOGS.length,
        recordCount: 0,
      };
    }

    const response = await fetch(`${this.baseUrl}/search/jobs/${jobId}`, {
      headers: this.getHeaders(),
    });

    if (!response.ok) {
      throw new Error(`Failed to get job status: ${response.status}`);
    }

    return response.json() as Promise<SumoSearchJob>;
  }

  /**
   * Get results for a completed search job (non-blocking)
   * Only call this when job status is 'DONE GATHERING RESULTS'
   */
  async getSearchResults(
    jobId: string,
    options: { limit?: number; offset?: number; deleteJob?: boolean } = {}
  ): Promise<SumoLogEntry[]> {
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;
    const deleteJob = options.deleteJob ?? false;

    if (this.useMocks) {
      return MOCK_LOGS.slice(offset, offset + limit);
    }

    const response = await fetch(
      `${this.baseUrl}/search/jobs/${jobId}/messages?offset=${offset}&limit=${limit}`,
      { headers: this.getHeaders() }
    );

    if (!response.ok) {
      throw new Error(`Failed to get search results: ${response.status}`);
    }

    const data = await response.json() as { messages: Array<{ map: SumoLogEntry }> };

    if (deleteJob) {
      await this.deleteSearchJob(jobId);
    }

    return data.messages.map(m => m.map);
  }

  /**
   * Get aggregation records for a completed search job (non-blocking)
   * Only call this when job status is 'DONE GATHERING RESULTS'
   */
  async getSearchRecords(
    jobId: string,
    options: { limit?: number; offset?: number; deleteJob?: boolean } = {}
  ): Promise<Record<string, number>> {
    const limit = options.limit ?? 100;
    const offset = options.offset ?? 0;
    const deleteJob = options.deleteJob ?? false;

    if (this.useMocks) {
      return {
        'error_count': 15,
        'warn_count': 42,
        'total': 57,
      };
    }

    const response = await fetch(
      `${this.baseUrl}/search/jobs/${jobId}/records?offset=${offset}&limit=${limit}`,
      { headers: this.getHeaders() }
    );

    if (!response.ok) {
      throw new Error(`Failed to get search records: ${response.status}`);
    }

    const data = await response.json() as { records: Array<{ map: Record<string, string> }> };

    if (deleteJob) {
      await this.deleteSearchJob(jobId);
    }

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

  /**
   * Delete a search job to clean up resources
   */
  async deleteSearchJob(jobId: string): Promise<void> {
    if (this.useMocks) {
      return;
    }

    try {
      await fetch(`${this.baseUrl}/search/jobs/${jobId}`, {
        method: 'DELETE',
        headers: this.getHeaders(),
      });
    } catch {
      // Ignore delete errors
    }
  }

  // ============================================================
  // High-level convenience methods (blocking - use for simple cases)
  // For non-blocking usage, use startSearch/getSearchStatus/getSearchResults
  // ============================================================

  /**
   * Search logs with a query (blocking - polls until complete)
   * For non-blocking usage, use startSearch/getSearchStatus/getSearchResults
   */
  async searchLogs(options: {
    query: string;
    from: string;
    to: string;
    limit?: number;
    timeZone?: string;
    timeoutMs?: number;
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
    const { jobId } = await this.startSearch(options);

    // Poll for results with configurable timeout
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startTime = Date.now();
    let pollInterval = 1000; // Start with 1 second
    const maxPollInterval = 10000; // Max 10 seconds

    while (Date.now() - startTime < timeoutMs) {
      const status = await this.getSearchStatus(jobId);

      if (status.status === 'DONE GATHERING RESULTS') {
        return this.getSearchResults(jobId, { limit: options.limit ?? 100, deleteJob: true });
      }

      if (status.status === 'FORCE PAUSED') {
        await this.deleteSearchJob(jobId);
        throw new Error('Search job was force paused');
      }

      // Exponential backoff
      await new Promise(resolve => setTimeout(resolve, pollInterval));
      pollInterval = Math.min(pollInterval * 1.5, maxPollInterval);
    }

    // Timeout - delete job and throw
    await this.deleteSearchJob(jobId);
    throw new Error(`Search timed out after ${timeoutMs / 1000} seconds`);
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
   * Get aggregated metrics from logs (blocking - polls until complete)
   * For non-blocking usage, use startSearch/getSearchStatus/getSearchRecords
   */
  async getMetrics(options: {
    query: string;
    from: string;
    to: string;
    aggregation: 'count' | 'avg' | 'sum' | 'min' | 'max';
    groupBy?: string;
    timeoutMs?: number;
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

    const { jobId } = await this.startSearch({
      query: aggregatedQuery,
      from: options.from,
      to: options.to,
    });

    // Poll for results with configurable timeout
    const timeoutMs = options.timeoutMs ?? this.defaultTimeoutMs;
    const startTime = Date.now();
    let pollInterval = 1000;
    const maxPollInterval = 10000;

    while (Date.now() - startTime < timeoutMs) {
      const status = await this.getSearchStatus(jobId);

      if (status.status === 'DONE GATHERING RESULTS') {
        return this.getSearchRecords(jobId, { deleteJob: true });
      }

      if (status.status === 'FORCE PAUSED') {
        await this.deleteSearchJob(jobId);
        throw new Error('Search job was force paused');
      }

      await new Promise(resolve => setTimeout(resolve, pollInterval));
      pollInterval = Math.min(pollInterval * 1.5, maxPollInterval);
    }

    await this.deleteSearchJob(jobId);
    throw new Error(`Search timed out after ${timeoutMs / 1000} seconds`);
  }

  // Private methods

  private getHeaders(): Record<string, string> {
    const auth = btoa(`${this.accessId}:${this.accessKey}`);
    return {
      'Authorization': `Basic ${auth}`,
      'Content-Type': 'application/json',
      'Accept': 'application/json',
    };
  }
}

// Tool definitions for Claude
export const sumoTools: ToolDefinition[] = [
  // Non-blocking async search tools
  {
    name: 'sumo_start_search',
    description: 'Start a Sumo Logic search job and return the job ID immediately. Use sumo_get_search_status to check progress and sumo_get_search_results to retrieve results when done.',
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
        time_zone: {
          type: 'string',
          description: 'Time zone for the search (default: UTC)',
        },
      },
      required: ['query', 'from', 'to'],
    },
  },
  {
    name: 'sumo_get_search_status',
    description: 'Check the status of a Sumo Logic search job. Returns status like "NOT STARTED", "GATHERING RESULTS", "DONE GATHERING RESULTS", or "FORCE PAUSED".',
    input_schema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'The search job ID returned by sumo_start_search',
        },
      },
      required: ['job_id'],
    },
  },
  {
    name: 'sumo_get_search_results',
    description: 'Get results from a completed Sumo Logic search job. Only call when status is "DONE GATHERING RESULTS".',
    input_schema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'The search job ID',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of logs to return (default: 100)',
        },
        offset: {
          type: 'number',
          description: 'Number of results to skip (default: 0)',
        },
        delete_job: {
          type: 'boolean',
          description: 'Delete the job after retrieving results (default: false)',
        },
      },
      required: ['job_id'],
    },
  },
  {
    name: 'sumo_delete_search_job',
    description: 'Delete a Sumo Logic search job to clean up resources.',
    input_schema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'The search job ID to delete',
        },
      },
      required: ['job_id'],
    },
  },
  // Convenience tools (blocking - poll until complete)
  {
    name: 'sumo_search_logs',
    description: 'Search Sumo Logic logs with a query. Returns matching log entries within the specified time range. Note: This is a blocking operation that polls until complete.',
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
        timeout_ms: {
          type: 'number',
          description: 'Timeout in milliseconds (default: 300000 = 5 minutes)',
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
