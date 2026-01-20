import { z } from 'zod';

export const IncidentIdSchema = z.string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9-]+$/, 'Invalid incident ID format');

export const UserIdSchema = z.string()
  .min(1)
  .max(50)
  .regex(/^[A-Z0-9]+$/, 'Invalid user ID format');

export const MessageSchema = z.string()
  .max(4000, 'Message too long');

export function validateIncidentId(id: string): string {
  return IncidentIdSchema.parse(id);
}

export function validateUserId(id: string): string {
  return UserIdSchema.parse(id);
}
