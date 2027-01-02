'use client';

import { useAuth } from '@/hooks/use-auth';

export type AssignmentMode = 'area' | 'direct';

/**
 * How this company assigns customers and leads: by area, or directly.
 *
 * Read from the company's own settings. It used to be kept in the browser, so
 * choosing Direct for one company hid Territory Master for every other company
 * opened in that browser, and a second admin never saw the change at all.
 */
export function readAssignmentMode(
  settings: Record<string, unknown> | null | undefined,
): AssignmentMode {
  return settings?.assignment_mode === 'direct' ? 'direct' : 'area';
}

export function useExtraSettings(): { assignmentMode: AssignmentMode } {
  const { account } = useAuth();
  return { assignmentMode: readAssignmentMode(account?.settings) };
}
