import type { AutomationTriggerType } from '@/types';

/**
 * Tell the automation engine that something happened on screen. Never blocks or
 * fails the action itself; the engine decides whether any automation listens.
 */
export function fireAutomation(
  triggerType: AutomationTriggerType,
  contactId: string | null | undefined,
  context: Record<string, string>,
): void {
  if (!contactId) return;
  void fetch('/api/automations/engine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trigger_type: triggerType, contact_id: contactId, context }),
    keepalive: true,
  }).catch((err) => console.error('[automations] could not start:', err));
}
