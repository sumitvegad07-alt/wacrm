// GET /api/ai/status: is the AI bundle on for this person's company, and how much is
// left this month. The phone shows the photo and voice buttons from this answer.

import { identifyCaller } from '@/lib/ai-bundle/caller';
import type { AiStatus } from '@/lib/ai-bundle/contract';
import { noUsage, status } from '@/lib/ai-bundle/database';
import { BUDGET, withDeadline } from '@/lib/ai-bundle/deadline';
import { logCode, send, sendError } from '@/lib/ai-bundle/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(): Promise<Response> {
  const startedAt = Date.now();
  try {
    const photo = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
    const voice = photo && Boolean(process.env.SARVAM_API_KEY?.trim());
    const answer = (s: Pick<AiStatus, 'enabled' | 'maxVoiceSeconds' | 'visit' | 'more' | 'usage'>) => send({ ok: true, status: { ...s, photo, voice } });

    const caller = await withDeadline(identifyCaller(), startedAt + BUDGET.prepare);
    if (!caller.ok) {
      // A locked company or a person who may not work here: the bundle is simply off.
      return caller.code === 'unauthorized' ? sendError('unauthorized') : answer({ enabled: false, maxVoiceSeconds: 0, visit: false, more: false, usage: noUsage() });
    }
    return answer(await withDeadline(status(caller.client), startedAt + BUDGET.reserve));
  } catch {
    logCode('-', 'status_failed');
    return sendError('ai_unavailable');
  }
}
