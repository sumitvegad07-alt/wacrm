// What the MODEL answers: plain text values as read, each with a "sure" flag. No
// ids and no prices. Every key is required, and there are no length limits here:
// clean.ts checks the values, because the schema can only guide the model.

import { z } from 'zod';
import type { AiRecordType } from './contract';

const field = z.object({ value: z.string().nullable(), sure: z.boolean() });
const extras = z.array(z.object({ label: z.string(), value: z.string() }));
const lines = z.array(z.object({ product: field, quantity: field, unit: field }));

const customer = z.object({
  shopName: field,
  contactPerson: field,
  phone: field,
  email: field,
  address: field,
  area: field,
  city: field,
  state: field,
  pincode: field,
  extras,
});

const lead = z.object({
  companyName: field,
  contactPerson: field,
  phone: field,
  email: field,
  address: field,
  city: field,
  state: field,
  pincode: field,
  extras,
});

const order = z.object({ party: field, partyPhone: field, lines, notes: field, extras });

const expense = z.object({ expenseType: field, amount: field, odometerStart: field, odometerEnd: field, date: field, remarks: field, extras });

const payment = z.object({
  party: field,
  partyPhone: field,
  paymentType: field,
  amount: field,
  date: field,
  reference: field,
  notes: field,
  extras,
});

const activity = z.object({ type: field, what: field, date: field, time: field, priority: field, person: field });

const visit = z.object({
  lines,
  notes: field,
  create: field,
  discount: field,
  paymentAmount: field,
  paymentType: field,
  paymentDate: field,
  paymentReference: field,
  paymentNotes: field,
  mood: field,
  feedback: field,
  activities: z.array(activity),
  extras,
});

const expenses = z.object({ items: z.array(expense.omit({ extras: true })), extras });
const activities = z.object({ items: z.array(activity.extend({ party: field, partyPhone: field })), extras });
const leave = z.object({ leaveType: field, spans: z.array(z.object({ from: field, to: field, part: field })), reason: field, extras });

export const RAW_SCHEMAS = { customer, lead, order, quotation: order, expense, payment, visit, expenses, activity: activities, leave } as const satisfies Record<AiRecordType, z.ZodType>;

/** The answer to "which product of the list is meant", see pick.ts. */
const products = z.object({ lines: z.array(z.object({ line: z.number().int(), choice: z.number().int().nullable() })) });

export const ANSWER_SCHEMAS = { ...RAW_SCHEMAS, products } as const;
export type RawPicks = z.infer<typeof products>;

export type RawField = z.infer<typeof field>;
export type RawResults = { [T in AiRecordType]: z.infer<(typeof RAW_SCHEMAS)[T]> };
