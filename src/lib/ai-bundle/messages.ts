import type { AiErrorCode } from './contract';

/** What the person reads. Simple English, short, no blame. */
export const AI_ERROR_MESSAGES: Record<AiErrorCode, string> = {
  bad_request: 'Something went wrong. Please try again, or type it in.',
  bad_media: 'This file could not be opened. Please take it again.',
  voice_too_long: 'This voice note is too long. Please record a shorter one.',
  unauthorized: 'Please sign in again.',
  not_enabled: 'Photo and voice entry is not switched on for your company. You can still type it in.',
  no_right: 'You do not have the right to add this. Please ask your admin.',
  account_locked: 'Your company account is not active. Please ask your admin.',
  too_large: 'This file is too big. Please take it again.',
  unreadable: 'This could not be read. Please try a clearer one, or type it in.',
  limit_reached: 'No AI credits left this month. Ask your company to buy more credits to use AI. You can still type it in.',
  too_many_tries: 'That was many tries in a short time. Please wait a little, or type it in.',
  ai_unavailable: 'Reading is not working right now. Please try again later, or type it in.',
};
