export type UpdateEmployeeResult = { ok: true } | { ok: false; message: string; code?: string };

/**
 * Change another person's profile from the browser.
 *
 * RLS lets a browser write only its OWN profile row. A direct update of anybody
 * else changes nothing and returns no error, so it has to go through the server.
 */
export async function updateEmployee(
  id: string,
  updates: Record<string, unknown>,
): Promise<UpdateEmployeeResult> {
  try {
    const res = await fetch('/api/team/employees', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, updates }),
    });
    if (res.ok) return { ok: true };
    const body = await res.json().catch(() => ({}));
    return { ok: false, message: body.error || 'Could not save the change', code: body.code };
  } catch {
    return { ok: false, message: 'Could not reach the server. Please try again.' };
  }
}
