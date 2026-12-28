# AI Bundle: go-live in one go

Nothing here is live yet. It goes live together with Smart Selling, Target Management and
Multiple Shifts, on the founder's yes. Every company starts with the AI Bundle switched OFF.

## Part 1. What the founder does (no terminal)

**Before go-live**

1. **Sarvam account** (voice to text): open it, add a payment method, create a key.
2. **Anthropic key** (reads the photo or text): a key with a monthly spending limit.
3. **Put both keys in Vercel** > project > Settings > Environment Variables, for Production.
   Never send a key in chat.
   - `ANTHROPIC_API_KEY`
   - `SARVAM_API_KEY`
4. **Say yes to a small paid test** with real photos and voice notes. Claude gives the estimated
   cost first. This has not been done.
5. **Try the test APK** on a real phone (list in Part 3).
6. **Confirm the numbers:** 150 entries per user per month, voice up to 60 seconds, price, extra packs.
7. **Privacy:** confirm how long Anthropic and Sarvam keep what they receive, then approve the
   new words in the privacy policy and the new store answers (Apple: Audio Data. Google: Voice
   recordings).

**Result of the first test with the real AI (27 December 2026)**

- Invented but hard samples: 21 photos (crossed-out lines, Hindi and Gujarati, dark, blurred, sideways, faded bills,
  a cheque whose two amounts differ, a text that tries to give the AI orders) and 16 voice notes (noise, fast speech,
  other people talking, corrections). The voices were made by a computer. The product and customer lists were invented too.
- 89 readings, about Rs 39 in all, Rs 0.43 each: Rs 0.08 (photo) or Rs 0.13 (voice) when the first model was enough,
  about Rs 1 when the stronger one was needed, which was 1 in 3. Usually 6 seconds, at most 15.
- Found and fixed: the date boxes of a cheque given as the cheque number; a wrong amount on a faded bill that looked
  certain; no suggestion for "sabun", "namak" and other everyday words; a new shop or company name that was misheard and
  looked certain.
- After the fixes there was no wrong value left that looked certain. Speech can still miss a word, so the person must
  read the list before saving.
- Not tested yet: real handwriting, real people's voices, the phone app itself.
- The Anthropic key named "ozzo" in Vercel expired on 29 September 2026. It must be replaced before go-live, with a key
  that does not run out unnoticed.

**Changes after the founder's first phone test (28 December 2026)**

- The closest product goes into the order by itself. When a name is not exactly the same, one more small question goes
  to Anthropic: the words that were read, quantity and unit, and up to 5 similar **product names of the company**. No
  prices, no customer, no ids. Code: `src/lib/ai-bundle/pick.ts`. The privacy words should mention product names.
- City, state and pincode are taken out of an address, and kilometre readings of a journey are read.
- Tested with invented AI answers only. The new instructions have not been tried with the real AI yet.

**Testing without paying (checked 27 December 2026)**

- Sarvam gives a new verified account Rs 100 of free credit that does not expire: about 200 minutes of voice.
- Claude Max, Ultra and Team plans include monthly API credit (Max: 100 dollars). Claim it on
  claude.ai > Settings > Billing > API credits. No card is needed. Free and Pro plans do not have it.
- In Sarvam, switch off the use of our data for training before real customer voice is sent. It is on by default.

**On the day**

8. Open Supabase > SQL Editor. Paste the whole file `docs/RUN-THIS-SQL-ai-bundle.sql`. Press **Run**.
   - It holds everything for Smart Selling and the AI Bundle. It is safe if a part was already run.
   - Supabase may warn about "destructive operations". That is expected here. Confirm.
   - Right answer: `3 | 3 | 4 | 0`. The last 0 means no company is switched on yet.
   - "lock timeout": somebody was saving at that moment. Nothing was changed. Press Run again.
9. Say "SQL done" to Claude.
10. After the web is live: Super Admin > **AI Bundle** > choose your own test company > switch on.
    Try one photo and one voice note on the phone.
11. Switch on customers one by one, when they have paid.

## Part 2. What Claude does, only after the founder's yes

1. Check on the live database that the SQL has been run.
2. Merge `claude/ai-bundle-63d7d4` into `main` (web) and `ai-bundle` into `master` (phone).
3. After "SQL done", push `main`. Vercel deploys it. Without the SQL or the keys nothing breaks:
   the bundle just looks switched off or answers "not working now".
4. Check on the live site: `/api/ai/status` refuses a visitor who is not signed in, and
   Super Admin > AI Bundle opens.
5. Build version **1.3.0** for Google Play and the App Store. The app has a new part (the
   microphone), so an over-the-air update **cannot** bring this to phones that have 1.2.0.
6. Before sending it to the stores: privacy policy live, store answers changed, and the AI Bundle
   switched on for the reviewers' test company.

## Part 3. What to try on a real phone

- [ ] Photo and Speak on all six forms, in Hindi, Gujarati and English
- [ ] An order photo where one product is unclear, and one with "box" for a product sold in pieces
- [ ] Airplane mode: take a photo, see "This needs internet to read", go online, tap Read now
- [ ] Refuse the camera and the microphone, then allow them in Settings
- [ ] A phone call or locking the phone while speaking
- [ ] Save while OZZO is reading, and Back while the "Check" card shows
- [ ] Expense and payment: the photo is there as proof after saving
- [ ] A company without the bundle: no buttons, every form as before
- [ ] Set the limit to 1 in Super Admin: the second entry is refused with a clear message

## If something goes wrong

Super Admin > AI Bundle > switch it off. The buttons go away and everybody types as before.
Nothing is lost. The full undo is in `supabase/migrations/ROLLBACK-ai-bundle.md`.
