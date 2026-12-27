# AI Bundle: Snap & Speak

Written 27 December 2026. Branches: `claude/ai-bundle-63d7d4` (web), `ai-bundle` (phone).
Nothing here is live. It goes live in one step, on the founder's yes.

## Part 1. For the founder

**What it does.** On the phone, a person takes a photo or speaks. OZZO fills the form. The
person checks it and presses Save. OZZO never saves by itself.

| Form | Photo of | Or say |
|---|---|---|
| Customer | shop board, GST certificate | "Shree Ganesh Store, Maninagar, 98250..." |
| Lead | visiting card | name, company, number |
| Order | handwritten list, WhatsApp screenshot | "5 box Parle G, 2 peti soap" |
| Quotation | same as order | same as order |
| Expense | bill | "350 rupees petrol today" |
| Payment | cheque, UPI screenshot | "5,000 rupees cash from Ganesh Store" |

- Voice works in Hindi, Gujarati and English, mixed is fine.
- Anything OZZO is not sure about is marked "Please check".
- A product or customer is chosen by itself only when the name is the same, word by word. If it is
  only similar ("Lakshmi" and "Laxmi"), OZZO shows the closest ones and the person picks. This means
  a few more taps, and fewer wrong goods. We can relax it later.
- "5 box" of a product you sell only in pieces is not turned into 5 pieces quietly. The person must
  say yes first.
- Prices never come from the photo. Your price list and schemes decide, as today.
- No internet: the photo or recording stays on the phone with the words "This needs internet to
  read". The person reads it later with one tap. It is kept for 7 days.
- The first time, the app says the photo or voice goes to our AI partners, and asks OK.
- OZZO does not keep the photo or the recording on the server.

**Who gets it.** Only companies you switch on, in Super Admin > AI Bundle. A company cannot
switch it on itself. For every other company nothing changes.

**Limits (please confirm).** These are only starting numbers. You can change each one per company
without a new app.

| Setting | Start value |
|---|---|
| Entries per user per month, shared by the whole company | 150 |
| Longest voice note | 60 seconds |
| Extra pack | any number of entries, for one month |
| Entries that may use the stronger, costlier AI | 30 in every 100 |

An entry counts only when OZZO could read it. If the person cancels while it is being read, it may
still count, and the app says so.

**What it may cost us.** Estimates from published prices, taking 1 dollar as Rs 90. No real AI call
has been made yet.

| One entry | About |
|---|---|
| Photo, low-cost AI | Rs 0.10 |
| Photo, stronger AI as well | Rs 2.40 |
| Voice of 1 minute, low-cost AI | Rs 0.55 |
| Voice of 1 minute, stronger AI as well | Rs 2.30 |

A person who uses all 150 entries every month, with the most allowed strong reads, costs about
Rs 1,450 a year on photos and Rs 1,950 on one-minute voice notes, before GST. A normal person should
cost far less. So at Rs 2,000 per user per year, the heaviest voice user leaves almost nothing.

**A cheaper pack for CRM-only customers** needs no new work: give that company a smaller number.

**Smart Manager (later, only if you say yes).** Visit suggestions, an alert when a customer is
going away, a target helper, a daily summary and an expense check. Not built.

## Part 2. How it is built

### Request path

```
phone form -> camera / microphone -> shrink -> POST /api/ai/extract
  1 who is this (Supabase token), is the company locked out
  2 check the media: real type, size, true audio length
  3 ai_bundle_reserve(): entitlement, plan line, module, right, limit, speed (one transaction)
  4 voice only: speech to text
  5 Claude Haiku 5.5 -> schema-checked JSON
  6 unclear and strong reads left? -> Claude Sonnet 5.6
  7 clean the values, match names to THIS user's customers and products
  8 ai_bundle_finish(): count it, or give it back
<- suggestions -> check screen -> existing Save
```

The contract is `src/lib/ai-bundle/contract.ts`, copied verbatim to the phone.

### Decisions and why

1. **Entitlement is its own table, `ai_bundle_accounts`, not `accounts.addon_lines`.** That column has
   a CHECK naming only `dms`, a guard function restated by five migrations, and a company screen that
   posts the whole list and asks about portal logins when a line is removed. The bundle also needs
   numbers beside the switch. A new table touches no existing table, so no existing screen or
   embed can change.
2. **The limit is enforced in PostgreSQL**, under a row lock. `src/lib/rate-limit.ts` lives in one server
   process and Vercel runs many.
3. **An entry is reserved before the AI call and confirmed after.** Two phones cannot both take the last
   one. A failure or an unreadable photo gives it back. A reservation older than 10 minutes stops counting.
4. **Speed limits per person: 30 tries an hour and 3 tries per entry**, failures included, because
   failures are free to the customer and not to us.
5. **Low-cost model first.** Haiku 5.5 reads everything. Sonnet 5.6 runs only when Haiku found nothing,
   did not finish, or was unsure of a main field, and only while under the strong share. Both ids can
   be changed by environment variable. Refusals are handled the same way: try the stronger model, then
   say "could not read". Server-side fallback is not used: Haiku has none, and typing by hand is always there.
6. **Product matching is ordinary code, not AI.** The model writes what it read, in Latin letters. Code
   compares it with the products this user may see. `matched` needs equal words in the same order;
   only capitals, punctuation, equal measures (500 g and 0.5 kg) and, for a customer, courtesy
   words (Shree, Pvt, Ltd) are forgiven. Sound and spelling likeness only suggests (`choose`). If a
   list was cut short or did not load, nothing in it is confirmed. A product code confirms only when it is
   written exactly and no other product has a similar name. Units are not matched on the
   server: the phone does it, and a unit the product is not sold in blocks the row.
7. **Voice.** Android records ADTS AAC and iPhone records PCM WAV because both can be measured and cut
   without a media library. Sarvam's instant service takes at most 30 seconds, so the server cuts a
   longer note into parts and joins the text. A word can be split at a cut; the person sees the text.
8. **The app needs a new store version.** `expo-audio` and `expo-image-manipulator` are native. The
   app version goes to 1.3.0, so an over-the-air update cannot land on an old binary.
9. **The photo is kept as proof** where the form already has a proof slot (expense, payment) and it is
   empty. That uses the existing upload on Save.
10. **"Today" is the day the photo or recording was made** (`capturedAt`), because it can wait on the
    phone. The server uses its own clock when that time is missing, in the future or over 8 days old.
11. **One clock for the whole request.** Every step has a time by which it must be over, and matching
    stops itself, so the answer comes before the host's 60 seconds end.
12. **The phone stores the photo before sending it**, so closing the app loses nothing. The same
    request id is used for every try, and it counts once.

### Speech service comparison

| | Price per minute | Hindi, Gujarati | Notes |
|---|---|---|---|
| **Sarvam** (recommended) | Rs 0.49 | made for Indian languages, mixed speech mode | 30 seconds per instant call |
| Google Speech-to-Text v2 | about $0.016 (Rs 1.44) | not checked | three times the price |
| OpenAI gpt-4o-mini-transcribe | about $0.003 (Rs 0.27), third-party figure | not checked | cheapest |

It sits behind `SpeechToText`, so it can be swapped. Accuracy has not been compared on real voices.

### Data

- `ai_bundle_accounts`: account_id (primary key), enabled, ends_on, seats (null = paid user count),
  entries_per_user, max_voice_seconds, strong_percent, note, updated_at, updated_by.
- `ai_bundle_packs`: account_id, month, entries, note.
- `ai_bundle_usage`: one row per entry: who, type, kind, state, tries, model, tokens, audio seconds, cost
  in paise, error code. No photo, no voice, no text that was read.
- All three: row-level security on with no policy, so no tenant reads or writes them directly.

| Function | Who may call it |
|---|---|
| `ai_bundle_status()` | any signed-in person, about their own company |
| `ai_bundle_reserve(...)`, `ai_bundle_finish(...)`, `ai_bundle_admin_usage(month)` | server only |

The month is the calendar month in India time.

| Record | Plan line | Module | Right |
|---|---|---|---|
| customer | any | none | create_contacts |
| lead | crm | none | create_leads |
| order | sfa | none | create_orders |
| quotation | crm | quotation | create_quotations |
| expense | wfa | expense | create_expenses |
| payment | sfa | payment | create_payments |

### The five schema questions

1. Second foreign key between two tables? No. The new tables point only at `accounts`.
2. A column in an existing `.select()`? None touched.
3. Trigger, policy or constraint on a table with writes? None.
4. Can an existing row fail? No, the tables are new.
5. A company without the feature? No row means off.

### Words written inside a photo

Text in a photo or a recording is data. The model can only fill the fixed fields, has no tools, and the
person confirms before anything is saved.

## Part 3. Assumptions to confirm

1. The bundle covers every paid user of a company; `seats` can lower that.
2. An extra pack is for one calendar month and does not carry over.
3. Creating new records only, not editing old ones.
4. The phone app only, no web screen for customers in this version.
5. One photo or one recording is one entry. A second page is a second entry.
