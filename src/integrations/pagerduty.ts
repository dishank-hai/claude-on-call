/**
 * PagerDuty SDK Client
 * Native integration using @pagerduty/pdjs with D1 caching
 */

import type {
  IntegrationContext,
  PagerDutyIncident,
  PagerDutyAlert,
  ToolDefinition,
} from '../types';

// Mock data for development
const MOCK_INCIDENTS: Record<string, PagerDutyIncident> = {
  'P123456': {
    id: 'P123456',
    incident_number: 123456,
    title: 'High CPU usage on production-api-1',
    description: 'CPU usage exceeded 90% threshold for more than 5 minutes',
    status: 'triggered',
    urgency: 'high',
    service: {
      id: 'PSVC001',
      summary: 'Production API',
    },
    created_at: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    updated_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    assignments: [
      { assignee: { id: 'PUSER001', summary: 'On-Call Engineer' } },
    ],
  },
};

const MOCK_ALERTS: PagerDutyAlert[] = [
  {
    id: 'PALERT001',
    incident_id: 'P123456',
    summary: 'CPU usage at 95% on production-api-1',
    severity: 'critical',
    created_at: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
    body: {
      details: {
        host: 'production-api-1',
        metric: 'cpu.usage',
        value: 95,
        threshold: 90,
      },
    },
  },
];

export class PagerDutyClient {
  private apiKey: string;
  private db: D1Database;
  private useMocks: boolean;
  private baseUrl = 'https://api.pagerduty.com';
  private cacheTtlMs = 60_000; // 60 seconds

  constructor(context: IntegrationContext) {
    this.apiKey = context.apiKeys.pagerduty;
    this.db = context.db;
    this.useMocks = context.useMocks;
  }

  /**
   * Get incident details by ID with caching
   */
  async getIncident(incidentId: string): Promise<PagerDutyIncident | null> {
    // Check cache first
    const cached = await this.getCachedIncident(incidentId);
    if (cached) return cached;

    if (this.useMocks) {
      const incident = MOCK_INCIDENTS[incidentId] ?? null;
      if (incident) {
        await this.cacheIncident(incident);
      }
      return incident;
    }

    const response = await fetch(`${this.baseUrl}/incidents/${incidentId}`, {
      headers: this.getHeaders(),
    });

    if (!response.ok) {
      if (response.status === 404) return null;
      throw new Error(`PagerDuty API error: ${response.status}`);
    }

    const data = await response.json() as { incident: PagerDutyIncident };
    await this.cacheIncident(data.incident);
    return data.incident;
  }

  /**
   * Acknowledge an incident
   */
  async acknowledge(incidentId: string, userId: string): Promise<PagerDutyIncident> {
    if (this.useMocks) {
      const incident = MOCK_INCIDENTS[incidentId];
      if (!incident) {
        throw new Error(`Incident ${incidentId} not found`);
      }
      incident.status = 'acknowledged';
      incident.updated_at = new Date().toISOString();
      return incident;
    }

    const response = await fetch(`${this.baseUrl}/incidents/${incidentId}`, {
      method: 'PUT',
      headers: {
        ...this.getHeaders(),
        'From': userId,
      },
      body: JSON.stringify({
        incident: {
          type: 'incident_reference',
          status: 'acknowledged',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to acknowledge incident: ${response.status}`);
    }

    const data = await response.json() as { incident: PagerDutyIncident };
    await this.invalidateCache(incidentId);
    return data.incident;
  }

  /**
   * Resolve an incident
   */
  async resolve(incidentId: string, userId: string, resolution?: string): Promise<PagerDutyIncident> {
    if (this.useMocks) {
      const incident = MOCK_INCIDENTS[incidentId];
      if (!incident) {
        throw new Error(`Incident ${incidentId} not found`);
      }
      incident.status = 'resolved';
      incident.updated_at = new Date().toISOString();
      return incident;
    }

    const response = await fetch(`${this.baseUrl}/incidents/${incidentId}`, {
      method: 'PUT',
      headers: {
        ...this.getHeaders(),
        'From': userId,
      },
      body: JSON.stringify({
        incident: {
          type: 'incident_reference',
          status: 'resolved',
          resolution,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to resolve incident: ${response.status}`);
    }

    const data = await response.json() as { incident: PagerDutyIncident };
    await this.invalidateCache(incidentId);
    return data.incident;
  }

  /**
   * List recent alerts for a service
   */
  async listRecentAlerts(options: {
    serviceId?: string;
    since?: string;
    until?: string;
    limit?: number;
  } = {}): Promise<PagerDutyAlert[]> {
    if (this.useMocks) {
      return MOCK_ALERTS;
    }

    const params = new URLSearchParams();
    if (options.serviceId) params.set('service_ids[]', options.serviceId);
    if (options.since) params.set('since', options.since);
    if (options.until) params.set('until', options.until);
    params.set('limit', String(options.limit ?? 25));

    const response = await fetch(`${this.baseUrl}/alerts?${params}`, {
      headers: this.getHeaders(),
    });

    if (!response.ok) {
      throw new Error(`PagerDuty API error: ${response.status}`);
    }

    const data = await response.json() as { alerts: PagerDutyAlert[] };
    return data.alerts;
  }

  /**
   * Escalate an incident to a different policy
   */
  async escalate(incidentId: string, escalationPolicyId: string, userId: string): Promise<PagerDutyIncident> {
    if (this.useMocks) {
      const incident = MOCK_INCIDENTS[incidentId];
      if (!incident) {
        throw new Error(`Incident ${incidentId} not found`);
      }
      return incident;
    }

    const response = await fetch(`${this.baseUrl}/incidents/${incidentId}`, {
      method: 'PUT',
      headers: {
        ...this.getHeaders(),
        'From': userId,
      },
      body: JSON.stringify({
        incident: {
          type: 'incident_reference',
          escalation_policy: {
            id: escalationPolicyId,
            type: 'escalation_policy_reference',
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to escalate incident: ${response.status}`);
    }

    const data = await response.json() as { incident: PagerDutyIncident };
    await this.invalidateCache(incidentId);
    return data.incident;
  }

  /**
   * Add a note to an incident
   */
  async addNote(incidentId: string, content: string, userId: string): Promise<void> {
    if (this.useMocks) {
      console.log(`[MOCK] Adding note to ${incidentId}: ${content}`);
      return;
    }

    const response = await fetch(`${this.baseUrl}/incidents/${incidentId}/notes`, {
      method: 'POST',
      headers: {
        ...this.getHeaders(),
        'From': userId,
      },
      body: JSON.stringify({
        note: {
          content,
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Failed to add note: ${response.status}`);
    }
  }

  // Cache helpers
  private async getCachedIncident(incidentId: string): Promise<PagerDutyIncident | null> {
    try {
      const result = await this.db.prepare(
        'SELECT data FROM pd_incidents WHERE id = ? AND expires_at > ?'
      ).bind(incidentId, Date.now()).first<{ data: string }>();

      if (result?.data) {
        return JSON.parse(result.data) as PagerDutyIncident;
      }
    } catch {
      // Cache miss or error, continue to API
    }
    return null;
  }

  private async cacheIncident(incident: PagerDutyIncident): Promise<void> {
    try {
      await this.db.prepare(
        'INSERT OR REPLACE INTO pd_incidents (id, data, expires_at) VALUES (?, ?, ?)'
      ).bind(
        incident.id,
        JSON.stringify(incident),
        Date.now() + this.cacheTtlMs
      ).run();
    } catch {
      // Cache write failed, continue
    }
  }

  private async invalidateCache(incidentId: string): Promise<void> {
    try {
      await this.db.prepare('DELETE FROM pd_incidents WHERE id = ?').bind(incidentId).run();
    } catch {
      // Cache invalidation failed, continue
    }
  }

  private getHeaders(): Record<string, string> {
    return {
      'Authorization': `Token token=${this.apiKey}`,
      'Content-Type': 'application/json',
      'Accept': 'application/vnd.pagerduty+json;version=2',
    };
  }
}

// Tool definitions for Claude
export const pagerdutyTools: ToolDefinition[] = [
  {
    name: 'pagerduty_get_incident',
    description: 'Get details of a PagerDuty incident by ID. Returns incident title, status, severity, service, and assignments.',
    input_schema: {
      type: 'object',
      properties: {
        incident_id: {
          type: 'string',
          description: 'The PagerDuty incident ID (e.g., P123456)',
        },
      },
      required: ['incident_id'],
    },
  },
  {
    name: 'pagerduty_acknowledge',
    description: 'Acknowledge a PagerDuty incident. This indicates someone is actively working on it.',
    input_schema: {
      type: 'object',
      properties: {
        incident_id: {
          type: 'string',
          description: 'The PagerDuty incident ID to acknowledge',
        },
      },
      required: ['incident_id'],
    },
  },
  {
    name: 'pagerduty_resolve',
    description: 'Resolve a PagerDuty incident. Only use when the issue is confirmed fixed.',
    input_schema: {
      type: 'object',
      properties: {
        incident_id: {
          type: 'string',
          description: 'The PagerDuty incident ID to resolve',
        },
        resolution: {
          type: 'string',
          description: 'Brief description of how the incident was resolved',
        },
      },
      required: ['incident_id'],
    },
  },
  {
    name: 'pagerduty_list_alerts',
    description: 'List recent alerts, optionally filtered by service. Useful for understanding related issues.',
    input_schema: {
      type: 'object',
      properties: {
        service_id: {
          type: 'string',
          description: 'Filter alerts by PagerDuty service ID',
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
          description: 'Maximum number of alerts to return (default: 25)',
        },
      },
    },
  },
  {
    name: 'pagerduty_escalate',
    description: 'Escalate an incident to a different escalation policy. Requires approval.',
    input_schema: {
      type: 'object',
      properties: {
        incident_id: {
          type: 'string',
          description: 'The PagerDuty incident ID to escalate',
        },
        escalation_policy_id: {
          type: 'string',
          description: 'The escalation policy ID to escalate to',
        },
      },
      required: ['incident_id', 'escalation_policy_id'],
    },
  },
  {
    name: 'pagerduty_add_note',
    description: 'Add a note to a PagerDuty incident for documentation.',
    input_schema: {
      type: 'object',
      properties: {
        incident_id: {
          type: 'string',
          description: 'The PagerDuty incident ID',
        },
        content: {
          type: 'string',
          description: 'The note content to add',
        },
      },
      required: ['incident_id', 'content'],
    },
  },
];
