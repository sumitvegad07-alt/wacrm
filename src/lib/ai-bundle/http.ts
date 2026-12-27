import { AI_ERROR_HTTP_STATUS, type AiErrorCode, type AiExtractResponse, type AiStatusResponse, type AiUsage } from './contract';
import { errorResponse } from './service';

const HEADERS = { 'Cache-Control': 'no-store' };

export function send(body: AiExtractResponse | AiStatusResponse): Response {
  return Response.json(body, { status: body.ok ? 200 : AI_ERROR_HTTP_STATUS[body.code], headers: HEADERS });
}

export function sendError(code: AiErrorCode, usage?: AiUsage): Response {
  return send(errorResponse(code, usage));
}

/** The only log line of the bundle: an id and a code, never content. */
export function logCode(id: string, code: string): void {
  console.error(`[ai-bundle] ${id} ${code}`);
}
