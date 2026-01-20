export class ClaudeOnCallError extends Error {
  constructor(message: string, public code: string, public retryable: boolean = false) {
    super(message);
    this.name = 'ClaudeOnCallError';
  }
}

export class IntegrationError extends ClaudeOnCallError {
  constructor(integration: string, message: string, retryable = true) {
    super(`[${integration}] ${message}`, `INTEGRATION_${integration.toUpperCase()}`, retryable);
    this.name = 'IntegrationError';
  }
}

export class ApprovalError extends ClaudeOnCallError {
  constructor(message: string) {
    super(message, 'APPROVAL_ERROR', false);
    this.name = 'ApprovalError';
  }
}

export class ValidationError extends ClaudeOnCallError {
  constructor(message: string) {
    super(message, 'VALIDATION_ERROR', false);
    this.name = 'ValidationError';
  }
}
