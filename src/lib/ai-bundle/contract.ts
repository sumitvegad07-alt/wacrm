// ============================================================
// AI Bundle (Snap & Speak): the contract between the phone and the server.
//
// COPIED VERBATIM into wacrm-mobile at src/lib/ai-capture/contract.ts. The two
// copies must stay byte-identical: change one, copy it over the other, and bump
// AI_CONTRACT_VERSION. Types and constants only, no imports, so it compiles in
// both repositories.
//
// The server never saves a record. It reads one photo or one voice note and
// answers with SUGGESTIONS for a form. The person checks them and presses Save,
// and the ordinary save path (rights, prices, schemes, validation) is unchanged.
// ============================================================

export const AI_CONTRACT_VERSION = 4;

export const AI_EXTRACT_PATH = '/api/ai/extract';
export const AI_STATUS_PATH = '/api/ai/status';

export const AI_RECORD_TYPES = ['customer', 'lead', 'order', 'quotation', 'expense', 'payment', 'visit', 'expenses', 'activity', 'leave'] as const;
export type AiRecordType = (typeof AI_RECORD_TYPES)[number];

export const AI_KINDS = ['photo', 'voice'] as const;
export type AiKind = (typeof AI_KINDS)[number];

/** 'auto' lets the speech service detect the language. */
export const AI_LANGUAGES = ['auto', 'hi', 'gu', 'en'] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];

export const AI_PHOTO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Android records ADTS AAC, iPhone records 16-bit PCM WAV. Only these two can be
 *  measured and cut on the server without a media library. */
export const AI_VOICE_MIME_TYPES = ['audio/aac', 'audio/wav'] as const;

/** Decoded size. Base64 adds a third, and the host refuses bodies above 4.5 MB. */
export const AI_MAX_MEDIA_BYTES = 3_000_000;
/** The phone shrinks a photo so its longer side is at most this. */
export const AI_PHOTO_LONG_EDGE = 2000;

/** The parts of a visit that depend on the plan, the module and the person's rights.
 *  Feedback and the activities are always read. */
export const AI_VISIT_PARTS = ['order', 'payment', 'deal', 'quotation'] as const;
export type AiVisitPart = (typeof AI_VISIT_PARTS)[number];

export interface AiVisitInfo {
  targetType: 'Customer' | 'Lead';
  /** What this person may add here. Order and payment are for a customer, deal and
   *  quotation for a lead; anything else is ignored. */
  parts: AiVisitPart[];
}

/** The words of the check-out form. */
export const AI_MOODS = ['Excellent', 'Good', 'Average', 'Poor'] as const;
export type AiMood = (typeof AI_MOODS)[number];

/** The words of the activity form. */
export const AI_PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'] as const;
export type AiPriority = (typeof AI_PRIORITIES)[number];

/** How much of a day of leave is taken, in the words of the leave form. */
export const AI_LEAVE_PARTS = ['full', 'first_half', 'second_half', 'quarter'] as const;
export type AiLeavePart = (typeof AI_LEAVE_PARTS)[number];

/** At most this many names in `choices`, each at most this long. The server drops the rest. */
export const AI_MAX_CHOICES = 40;
export const AI_CHOICE_LENGTH = 60;

export interface AiExtractRequest {
  /** Made on the phone, one per photo or recording. Re-sending the same id after a
   *  lost connection is the same entry and is never counted twice. */
  requestId: string;
  recordType: AiRecordType;
  kind: AiKind;
  language: AiLanguage;
  /** When the photo or recording was made, ISO 8601 with an offset or Z. It can wait on
   *  the phone for days without internet, and "today" in it means that day. The server
   *  uses its own clock when this is missing, in the future or older than 8 days. */
  capturedAt?: string;
  /** Needed for recordType 'visit', ignored for the others. */
  visit?: AiVisitInfo;
  /** The company's own names to choose from: the activity types for 'activity' and
   *  'visit', the leave types for 'leave'. Ignored for the others. */
  choices?: string[];
  media: { mimeType: string; base64: string };
}

/** One value read from the photo or voice. `sure: false` means the person must look
 *  at it. A null value is always `sure: false`. */
export interface AiField<T> {
  value: T | null;
  sure: boolean;
}

/**
 * matched: one clear answer, `id` is set.
 * choose:  several are possible, `id` is null and `candidates` is not empty.
 * none:    nothing in this company's data fits, `id` is null, no candidates.
 */
export type AiMatchStatus = 'matched' | 'choose' | 'none';

export interface AiCandidate {
  id: string;
  label: string;
}

export interface AiMatch {
  /** What was written or said, or null when nothing was. */
  text: string | null;
  status: AiMatchStatus;
  id: string | null;
  /** Best first, at most 5. Contains the matched one when status is 'matched'. */
  candidates: AiCandidate[];
  /** Only for a product with status 'choose': the candidate that was most likely meant, to
   *  put in the form for the person to look at. Null when what was said is probably not in
   *  the list at all: apples are not apple nectar. Missing from a version 1 server. */
  suggested?: string | null;
}

export interface AiPartyMatch extends AiMatch {
  /** Which list the ids belong to. Always 'contact' except on a quotation, where a
   *  lead can be found instead. */
  partyType: 'contact' | 'lead';
}

export interface AiLine {
  product: AiMatch;
  quantity: AiField<number>;
  /** The unit as written ("box", "peti"). The phone maps it to the product's units. */
  unit: AiField<string>;
}

/** Something useful that has no box on the form, shown to the person as text. */
export interface AiExtra {
  label: string;
  value: string;
}

export interface AiCustomerResult {
  recordType: 'customer';
  shopName: AiField<string>;
  contactPerson: AiField<string>;
  /** Ten digits for an Indian number, no +91. */
  phone: AiField<string>;
  email: AiField<string>;
  address: AiField<string>;
  area: AiField<string>;
  city: AiField<string>;
  state: AiField<string>;
  pincode: AiField<string>;
  extras: AiExtra[];
}

export interface AiLeadResult {
  recordType: 'lead';
  companyName: AiField<string>;
  contactPerson: AiField<string>;
  phone: AiField<string>;
  email: AiField<string>;
  address: AiField<string>;
  city: AiField<string>;
  state: AiField<string>;
  pincode: AiField<string>;
  extras: AiExtra[];
}

export interface AiOrderResult {
  recordType: 'order';
  party: AiPartyMatch;
  lines: AiLine[];
  notes: AiField<string>;
  extras: AiExtra[];
}

export interface AiQuotationResult {
  recordType: 'quotation';
  party: AiPartyMatch;
  lines: AiLine[];
  notes: AiField<string>;
  extras: AiExtra[];
}

export interface AiExpenseResult {
  recordType: 'expense';
  expenseType: AiMatch;
  amount: AiField<number>;
  /** YYYY-MM-DD, never in the future. */
  date: AiField<string>;
  remarks: AiField<string>;
  /** The kilometre readings of a journey, as said, also when the end is below the start.
   *  Missing from a version 1 server. */
  odometerStart?: AiField<number>;
  odometerEnd?: AiField<number>;
  extras: AiExtra[];
}

/** One of several expenses told at once. */
export type AiExpenseItem = Omit<AiExpenseResult, 'recordType' | 'extras'>;

/** The expenses of a day, one after the other. */
export interface AiExpensesResult {
  recordType: 'expenses';
  /** In the order told. Never empty. */
  items: AiExpenseItem[];
  extras: AiExtra[];
}

/** One thing to do, or a note. */
export interface AiActivity {
  /** One of the `choices`, or null. */
  type: AiField<string>;
  what: AiField<string>;
  /** YYYY-MM-DD, today or later. */
  date: AiField<string>;
  /** HH:MM, 24 hours. */
  time: AiField<string>;
  /** Null when nothing was said about it. */
  priority: AiPriority | null;
  /** Who has to do it, when it is somebody else. The phone finds the person. */
  person: string | null;
}

export interface AiActivityResult {
  recordType: 'activity';
  /** Never empty. The party's text is null when nobody was named. */
  items: (AiActivity & { party: AiPartyMatch })[];
  extras: AiExtra[];
}

export interface AiLeaveDay {
  /** YYYY-MM-DD */
  date: string;
  part: AiLeavePart;
  sure: boolean;
}

export interface AiLeaveResult {
  recordType: 'leave';
  /** One of the `choices`, or null. */
  leaveType: AiField<string>;
  /** Every day from the first to the last, Sundays and holidays too, oldest first. */
  days: AiLeaveDay[];
  reason: AiField<string>;
  extras: AiExtra[];
}

export interface AiPaymentResult {
  recordType: 'payment';
  party: AiPartyMatch;
  paymentType: AiMatch;
  amount: AiField<number>;
  /** YYYY-MM-DD. May be in the future for a post-dated cheque. */
  date: AiField<string>;
  /** Cheque number, UPI reference, UTR. */
  reference: AiField<string>;
  notes: AiField<string>;
  extras: AiExtra[];
}

/** One visit, told once. The shop is known already, so there is no party in it. */
export interface AiVisitResult {
  recordType: 'visit';
  /** The products of the order, or what a lead wants. Empty without the right for it. */
  lines: AiLine[];
  /** Delivery and other wishes about the products. */
  notes: AiField<string>;
  /** For a lead: what the person said to create, if it is allowed. */
  create: 'deal' | 'quotation' | null;
  /** Null when no payment was told, or when this person may not collect one. */
  payment: {
    amount: AiField<number>;
    paymentType: AiMatch;
    /** YYYY-MM-DD, only when a day was said or written. */
    date: AiField<string>;
    reference: AiField<string>;
    notes: AiField<string>;
  } | null;
  mood: AiField<AiMood>;
  feedback: AiField<string>;
  /** What is to be done next: a visit, a call, a promise. */
  activities: AiActivity[];
  /** The words about a discount. The server never works it into a price. */
  discountSaid: string | null;
  extras: AiExtra[];
}

export type AiResult =
  | AiCustomerResult
  | AiLeadResult
  | AiOrderResult
  | AiQuotationResult
  | AiExpenseResult
  | AiPaymentResult
  | AiVisitResult
  | AiExpensesResult
  | AiActivityResult
  | AiLeaveResult;

export interface AiUsage {
  used: number;
  limit: number;
  remaining: number;
  /** YYYY-MM-DD, the first day of next month in India time. */
  resetsOn: string;
}

export interface AiStatus {
  enabled: boolean;
  /** False while the server has no key for that service. */
  photo: boolean;
  voice: boolean;
  maxVoiceSeconds: number;
  /** The server AND the database can take recordType 'visit'. Missing from a version 1
   *  or 2 server: then the phone keeps the visit screens without it. */
  visit?: boolean;
  /** The same for 'expenses', 'activity' and 'leave'. */
  more?: boolean;
  usage: AiUsage;
}

/** GET /api/ai/status answers this with HTTP 200, also when the bundle is off. */
export interface AiStatusResponse {
  ok: true;
  status: AiStatus;
}

export interface AiExtractSuccess {
  ok: true;
  requestId: string;
  result: AiResult;
  /** What was heard, for voice. Shown to the person so they can see a mishearing. */
  transcript: string | null;
  usage: AiUsage;
}

export const AI_ERROR_HTTP_STATUS = {
  bad_request: 400,
  bad_media: 400,
  voice_too_long: 400,
  unauthorized: 401,
  /** The company has not bought the bundle, or it has ended. */
  not_enabled: 403,
  /** This person may not add this kind of record, or the plan or module is off. */
  no_right: 403,
  account_locked: 403,
  too_large: 413,
  /** Nothing usable was found. Not counted against the limit. */
  unreadable: 422,
  /** The company's entries for this month are finished. */
  limit_reached: 429,
  /** One person is sending too fast, or the same entry was retried too often. */
  too_many_tries: 429,
  /** The AI or speech service failed or has no key. Not counted. */
  ai_unavailable: 503,
} as const;
export type AiErrorCode = keyof typeof AI_ERROR_HTTP_STATUS;

export interface AiErrorResponse {
  ok: false;
  code: AiErrorCode;
  /** Simple English, ready to show. */
  message: string;
  usage?: AiUsage;
}

export type AiExtractResponse = AiExtractSuccess | AiErrorResponse;
