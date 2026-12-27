// POST /api/ai/extract: reads one photo or voice note and answers with suggestions
// for a form. Saves nothing. See docs/superpowers/specs/2026-12-27-ai-bundle-design.md.

import { after } from 'next/server';
import { serviceClient } from '@/lib/auth/superadmin';
import { identifyCaller } from '@/lib/ai-bundle/caller';
import { AI_MAX_MEDIA_BYTES } from '@/lib/ai-bundle/contract';
import { finish, reserve } from '@/lib/ai-bundle/database';
import { BUDGET, withDeadline } from '@/lib/ai-bundle/deadline';
import { logCode, send, sendError } from '@/lib/ai-bundle/http';
import { loadLookups } from '@/lib/ai-bundle/lookups';
import { claudeFromEnv } from '@/lib/ai-bundle/reader';
import { extract } from '@/lib/ai-bundle/service';
import { speechFromEnv } from '@/lib/ai-bundle/speech';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Base64 adds a third, and the other fields are small. */
const MAX_BODY_BYTES = Math.ceil((AI_MAX_MEDIA_BYTES * 4) / 3) + 10_000;

export async function POST(request: Request): Promise<Response> {
  const startedAt = Date.now();
  try {
    const caller = await withDeadline(identifyCaller(), startedAt + BUDGET.prepare);
    if (!caller.ok) return sendError(caller.code);

    if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return sendError('too_large');
    const text = await withDeadline(request.text(), startedAt + BUDGET.prepare);
    if (text.length > MAX_BODY_BYTES) return sendError('too_large');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return sendError('bad_request');
    }

    const { client, userId, accountId } = caller;
    // Only for the two bundle functions, which the person's own client may not call.
    const service = serviceClient();
    return send(
      await extract(
        body,
        {
          ask: claudeFromEnv(),
          speech: speechFromEnv(),
          reserve: (r) => reserve(service, { accountId, requestId: r.requestId }, userId, r.recordType, r.kind),
          finish: (requestId, input) => finish(service, { accountId, requestId }, input),
          lookups: (recordType) => loadLookups(client, accountId, recordType),
          log: logCode,
          later: (work) => after(work),
          now: Date.now,
        },
        startedAt,
      ),
    );
  } catch {
    logCode('-', 'extract_failed');
    return sendError('ai_unavailable');
  }
}
