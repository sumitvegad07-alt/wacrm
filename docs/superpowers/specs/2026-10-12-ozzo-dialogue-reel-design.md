# OZZO Dialogue Reel — Design Spec

**Date:** 2026-10-12
**Deliverable:** `OZZO-reel-TALK-hi.mp4` — 1080×1920, 66 seconds, Hindi, for YouTube Shorts + Facebook Reels
**Working folder:** `C:\Wacrm\docs\marketing\video\`
**Status:** approved design, not yet built

---

## 1. What this is

Three distributor owners talking in a cabin. Two complain that they have no idea
what their field salesmen actually do all day. The third one has OZZO and tells
them what he can now see. 66 seconds, Hindi, drawn characters cut against real
product screens and drawn environments, burned-in captions.

This is the second reel. The first one (`OZZO-reel-SFA.mp4`, 61 s) was a narrated
reel with no characters. This one is a conversation.

### Why a conversation

Measured on YouTube, on three direct competitors, the same pattern held: relatable
human content beat those same companies' polished product demos by **14x to 25x**.
TrackOlap's clipped Hindi podcast rant did 988K against ~20 product shorts doing
100–2,000. Lystloc's "POV: Office Starts at 9:30 AM" did 1.2K against 87 for
"See Where Your Field Reps Really Are, Live!".

Full research is recorded in `docs/marketing/video/reel-social.md`. Do not redo it.

---

## 2. Decisions made, and what they cost us

### Budget: zero spend

The founder chose free-only. That forced one real compromise, recorded here so
nobody re-opens it later without knowing the reason.

**Free tiers of every AI video generator watermark the output and do not grant
business use.** Kling free is 66 credits/day, 720p, watermarked, personal use only.
Dreamina free watermarks all downloads and its commercial terms are undocumented.
Google's own API pricing lists Veo as paid-tier only.

**Local open-source was also checked and ruled out.** The founder's machine is an
NVIDIA MX250 with 2 GB VRAM, 8 GB RAM, i5-8265U. Too small to run video or
lip-sync models.

So: free + photoreal AI humans + safe to post on a brand channel cannot all be
true. The founder chose to drop photoreal humans and keep the other two.

### Characters are drawn, not photoreal

He asked for realistic AI-generated talking people and knowingly accepted drawn
characters instead. This is the one part of the original brief we are not
delivering. If the budget ever opens up, the script, shot list, timing engine and
caption work in this spec all carry over unchanged — only the character layer
would be replaced.

### Voice: Google AI Studio speech generation, one WAV per line

Google's docs cap multi-speaker generation at **exactly two speakers**, and
explicitly say that for more speakers you should generate each turn separately and
join them. We have three characters, so line-by-line is Google's own
recommendation, not a workaround.

Hindi is officially supported. The Voice Library now carries 2,000+ preset voices
with accents and character personas, so three clearly different Hindi male voices
are easy to find.

**Unverified risk, flagged not resolved:** one third-party review of AI Studio
claims free-tier speech output is not licensed for commercial use and that
commercial use needs paid Cloud billing. This could not be confirmed in Google's
own terms, and the first reel was already published using this tool. Google's API
terms page is where to check if certainty is wanted. Nothing in this spec depends
on the answer.

### `avatar.js` is not reusable

`docs/marketing/social/avatar.js` is a 48-pixel table avatar — four shapes in a
clipped circle, no face. It cannot act. The characters in this spec are new work.

---

## 3. Characters

Three men, chest-up, flat vector, brand palette. Each must be identifiable in
**one second** on a phone, because shots are 4–6 seconds and the viewer has to
track who is talking without thinking about it.

Palette source of truth is `docs/marketing/social/social.css` — the same tokens
the Facebook image posts use, so all the creative looks like one company:
ink `#0B0C16`, cream `#FBFAF6`, violet `#7935E8`, violet2 `#A556ED`,
blue `#1E57FC`, muted `#6B6F80`. There is no `docs/marketing/brand/` folder;
do not look for one.

| | **Rajesh** | **Mahesh** | **Amit** |
|---|---|---|---|
| Role | complains first | "my business is stuck" | has OZZO |
| Age read | ~50 | ~45 | ~35 |
| Voice pitch | ~118 Hz (deepest) | ~160 Hz (mid) | 200 Hz+ (brightest) |
| Shirt | blue, sleeves rolled | grey, loose | white, purple tie |
| Face | moustache, glasses | full beard, heavier | clean-shaven |
| Build | lean, leans back | broad, slumped | upright, leans in |
| Posture | one arm over chair | arms folded | forearms on desk |
| Default brow | pulled down (irritated) | flat (tired) | raised slightly (open) |

The purple tie is the only brand colour worn by anyone. It marks Amit as the
answer without a single word.

**Set:** a distributor's cabin. Desk, three chai glasses, wall calendar, stacked
cartons behind, one window with slightly blown-out light. Simple shapes only — no
detail noise, because detail competes with the faces at phone size.

---

## 4. Script

House convention, same as `narration-hi.txt` and `reel-narration.txt`: Devanagari
with English business words left in English (ऑर्डर, कस्टमर, रूट, पेमेंट, रिपोर्ट,
एक्सेल). Translating those sounds wrong in a real distributor's office.

Each line gets its own WAV. `>>` is the Roman transliteration — for the founder to
check it reads like how people actually speak, not for pasting into the tool.
Paste the **Devanagari** into AI Studio; it pronounces better.

File naming: `audio/talk/NN-<speaker>.wav` — e.g. `01-rajesh.wav`.

### Act 1 — the complaint (0:00 – 0:14.5)

Cold open, mid-conversation. No logo, no title, nothing explaining itself. The
first reel held branding back for 18 seconds and that is what let it work.

**01 · RAJESH · ~3.0 s**
> अरे यार… ये सेल्समैन दिन भर कहाँ घूमता है, कुछ पता ही नहीं चलता.

`>> Are yaar... ye salesman din bhar kahan ghoomta hai, kuch pata hi nahi chalta.`

**02 · RAJESH · ~3.4 s**
> कितने कस्टमर से मिला, कितना ऑर्डर बुक किया, किस रूट पर है — कुछ नहीं.

`>> Kitne customer se mila, kitna order book kiya, kis route par hai — kuch nahi.`

*[0.6 s gap — Mahesh puts his chai glass down. No words.]*

**03 · RAJESH · ~4.2 s**
> शाम को आकर बोल देता है — "सर, आज बीस डीलर को मिला." और हमें मानना पड़ता है.

`>> Shaam ko aakar bol deta hai — "Sir, aaj bees dealer ko mila." Aur humein maanna padta hai.`

**04 · RAJESH · ~2.2 s**
> सबूत? कोई नहीं.

`>> Saboot? Koi nahi.`

### Act 2 — it is bigger than that (0:14.3 – 0:30.3)

This act exists to make a stranger feel seen. It is the most important act in the
video and the least product-related.

**05 · MAHESH · ~3.2 s**
> हाँ भाई. ये सच में बहुत बड़ी प्रॉब्लम है.

`>> Haan bhai. Ye sach mein bahut badi problem hai.`

**06 · MAHESH · ~3.0 s**
> मैं भी बहुत टाइम से यही फेस कर रहा हूँ.

`>> Main bhi bahut time se yahi face kar raha hoon.`

**07 · MAHESH · ~3.6 s**
> और इसी वजह से मेरा बिज़नेस स्टक हो गया है. मैं ग्रो नहीं कर पा रहा.

`>> Aur isi wajah se mera business stuck ho gaya hai. Main grow nahi kar pa raha.`

**08 · MAHESH · ~4.0 s**
> क्योंकि जब तक सेल्समैन नए कस्टमर ढूँढेगा नहीं, बिज़नेस ग्रो कैसे होगा?

`>> Kyunki jab tak salesman naye customer dhoondhega nahi, business grow kaise hoga?`

*[1.0 s gap — both men silent. Rajesh nods slowly. This is the longest silence in
the video and it is deliberate: it is the beat where a viewer in the same position
recognises himself.]*

### Act 3 — Amit (0:30.3 – 0:58)

**09 · AMIT · ~2.4 s**
> भाई… मेरे बिज़नेस में भी यही सब था.

`>> Bhai... mere business mein bhi yahi sab tha.`

*[0.5 s gap — the two look up.]*

**10 · AMIT · ~2.8 s**
> फिर मुझे साथ मिला OZZO का.

`>> Phir mujhe saath mila OZZO ka.`

Then one claim per cut, each with a real product screen behind him. Short lines on
purpose — this is the fast stretch.

**11 · AMIT · ~3.0 s** → live map screen
> अब मुझे पता है मेरा सेल्समैन दिन भर कहाँ घूमता है.

`>> Ab mujhe pata hai mera salesman din bhar kahan ghoomta hai.`

**12 · AMIT · ~2.4 s** → visits list
> कितने कस्टमर से मिलता है.

`>> Kitne customer se milta hai.`

**13 · AMIT · ~2.8 s** → visit duration
> कस्टमर के पास कितना टाइम देता है.

`>> Customer ke paas kitna time deta hai.`

**14 · AMIT · ~2.6 s** → order screen
> वहाँ से कितना ऑर्डर बुक करता है.

`>> Wahan se kitna order book karta hai.`

**15 · AMIT · ~2.6 s** → collection screen
> कितना पेमेंट कलेक्ट करता है.

`>> Kitna payment collect karta hai.`

*[0.5 s gap]*

**16 · AMIT · ~3.2 s** → beat plan / lead discovery screen
> और नए कस्टमर कहाँ से आएँगे — वो भी ऐप बताता है.

`>> Aur naye customer kahan se aayenge — wo bhi app batata hai.`

This line is load-bearing. Mahesh's objection in line 08 was specifically about
growth through new customers. Without line 16, the product answers the tracking
complaint and leaves the growth complaint hanging — which is the complaint that
actually hurts.

**17 · AMIT · ~2.8 s** → report screen
> शाम को रिपोर्ट अपने आप. कोई एक्सेल नहीं.

`>> Shaam ko report apne aap. Koi Excel nahi.`

"कोई एक्सेल नहीं" is lifted deliberately from the 2:04 intro film, where it is the
payoff line. Repeating it across assets is how a line becomes the company's.

### Act 4 — close (0:58 – 1:06)

**18 · RAJESH · ~2.6 s**
> ये तो कल से ही चालू करना पड़ेगा.

`>> Ye to kal se hi chaalu karna padega.`

End card: OZZO logo, one line — *Field sales app for distributors* — and the pill:

```
Search "field sales tracking app"
```

A search pill, not a link. Both TrackOlap videos that actually got views ended
this way. It costs nothing and it sends people to search instead of to a URL they
will not type.

Last frame matches the first frame so the reel loops cleanly.

### Layout table — `voicelay.py`'s input

This is the whole timeline. `gap` is the silence **before** that line. A negative
gap is an overlap. Every number below is a decision, not a measurement, which is
why nothing can drift.

| # | Speaker | gap | dur | start | end |
|---|---|---|---|---|---|
| — | *cold open* | 0.30 | — | 0.00 | 0.30 |
| 01 | Rajesh | 0.00 | 3.0 | 0.30 | 3.30 |
| 02 | Rajesh | 0.40 | 3.4 | 3.70 | 7.10 |
| 03 | Rajesh | 0.60 | 4.2 | 7.70 | 11.90 |
| 04 | Rajesh | 0.40 | 2.2 | 12.30 | 14.50 |
| 05 | Mahesh | **−0.25** | 3.2 | 14.25 | 17.45 |
| 06 | Mahesh | 0.40 | 3.0 | 17.85 | 20.85 |
| 07 | Mahesh | 0.40 | 3.6 | 21.25 | 24.85 |
| 08 | Mahesh | 0.40 | 4.0 | 25.25 | 29.25 |
| 09 | Amit | **1.00** | 2.4 | 30.25 | 32.65 |
| 10 | Amit | 0.50 | 2.8 | 33.15 | 35.95 |
| 11 | Amit | 0.50 | 3.0 | 36.45 | 39.45 |
| 12 | Amit | 0.30 | 2.4 | 39.75 | 42.15 |
| 13 | Amit | 0.30 | 2.8 | 42.45 | 45.25 |
| 14 | Amit | 0.30 | 2.6 | 45.55 | 48.15 |
| 15 | Amit | 0.30 | 2.6 | 48.45 | 51.05 |
| 16 | Amit | 0.50 | 3.2 | 51.55 | 54.75 |
| 17 | Amit | 0.40 | 2.8 | 55.15 | 57.95 |
| 18 | Rajesh | 0.60 | 2.6 | 58.55 | 61.15 |
| — | *end card* | 0.00 | 4.85 | 61.15 | 66.00 |

The 1.00 s gap before line 09 is the long silence after Mahesh's question. It is
the only gap over 0.6 s and it is the emotional centre of the video — protect it.

### Totals

Speech 53.8 s. Gaps and reactions 7.35 s. End card 4.85 s. **`DUR = 66.0 s`.**

The durations above are targets for the founder's generated audio, not
measurements. `voicelay.py` reads each WAV's real length and re-flows every start
time from the gap column, so the total will land near 66 s but not exactly on it.
Whatever it computes becomes `DUR`. Facebook Reels allows 90 s and YouTube Shorts
allows more, so there is room either way; the first reel was 61 s.

If any generated line runs more than 1.5 s over its target, shorten the line
rather than letting the reel stretch — a 70 s cap is the point where a
conversation reel starts losing people.

---

## 5. Voices

Audition in the AI Studio Voice Library and pick three that differ clearly in
pitch and pace. Write the chosen names into `audio/talk/voices.txt` so a
re-generation months later sounds the same.

| Character | Want | Try first |
|---|---|---|
| Rajesh | deepest, clipped, mildly irritated | DONE — 118 Hz, keep it |
| Mahesh | mid pitch, slow, tired | DONE — 160 Hz, keep it |
| Amit | brightest, fastest, warm, young | KEPT at 123 Hz by founder decision |

The library has changed size at least twice and third-party voice-name lists are
out of date, so pick by how it sounds, not by a name copied from a blog.

**The test that matters:** play lines 04, 05 and 09 back to back. If you cannot
instantly tell three different men are speaking, change a voice. Three characters
with one voice is the single biggest thing that would make this feel fake —
bigger than the drawing.

### What he actually generated, measured 2026-10-12

Three files, one per character, 24000 Hz mono 16-bit, peaks −1.6 to −1.1 dBFS
(hot but not clipped).

| File | Length | Speech | Phrases | **Median F0** |
|---|---|---|---|---|
| 11:24 PM | 19.64 s | 13.56 s | 10 | **118 Hz** |
| 11:26 PM | 14.48 s | 10.71 s | 7 | **160 Hz** |
| 11:29 PM | 21.48 s | 14.53 s | 11 | **123 Hz** |

**Two of the three are the same voice.** 118 Hz and 123 Hz is 5 Hz apart —
indistinguishable in a fast cut. Only the 160 Hz file is clearly another man.

This matters more here than it would in a narrated video, because for the
21-second product run (lines 11–17) there is no face on screen at all and the
voice is the only thing telling the viewer who is speaking.

### The fix — one file, not three

Mapping confirmed by the founder: **11:24 = Rajesh, 11:26 = Mahesh, 11:29 = Amit.**
So the clash is Rajesh 118 Hz against Amit 123 Hz — the complainer and the answer,
the one pair that must never blur.

Every pair is adjacent somewhere, so all three must be mutually distinct:
Rajesh hands to Mahesh at 04/05, Mahesh to Amit at 08/09, Amit back to Rajesh at
17/18. There is no arrangement where two similar voices never meet.

**FOUNDER DECISION, 2026-10-12: the audio stays as generated.** He was shown the
118 vs 123 Hz clash and the reason it matters, and chose not to re-record.
Recommendation on file was to regenerate Amit above 200 Hz; it was declined.
That is his call and the build proceeds on the three files as delivered.

**So the disambiguation moves from the ear to the eye.** This is not a
consolation — it is a harder constraint on the visual layer, and it is cheap:

1. **Every line plays with its speaker visible.** No faceless dialogue anywhere.
   This kills the original plan's weakest stretch, where lines 11–17 ran for
   21 seconds on product screens alone. Amit now holds a corner of the frame
   through all of it. See §7.
2. **Captions are colour-coded per character** and carry a name chip on each
   character's first line — Rajesh on line 01, Mahesh on 05, Amit on 09. Most
   people watch muted, so for them the voices never mattered; for the rest, the
   colour does the work the pitch was supposed to do.
3. **The handovers get a visual beat.** At 04/05, 08/09 and 17/18 the cut lands
   on the new speaker's face *before* his first word, not on it. A face arriving
   half a second early tells the viewer who is about to talk.

Held in reserve, not applied: `voicelay.py --shift rajesh=-3` would pitch Rajesh
down three semitones to ~99 Hz, putting 0.35 of an octave between him and Amit.
Three semitones on a male voice reads as older and bigger rather than processed.
**Do not apply it unprompted.** Offer it only if the founder says the two men
sound alike once he has watched the full cut.

**Consequence for the character sheet, already applied in §3:** pitch now sets
the age reads rather than the other way round. Rajesh becomes the older, heavier
voice at ~50 and Mahesh moves to ~45. Mahesh's defining trait is being tired and
stuck, and that works at any pitch; forcing him to be the deepest would have cost
two regenerations instead of one.

Amit being the brightest and fastest is a bonus — he is the one with the answer,
and energy is the right colour for that.

Measure every new candidate with `vocheck.py` before accepting it. Do not judge
this by ear.

Settings: whatever AI Studio gives you — it exports 24000 Hz mono 16-bit WAV, and
that is plenty for speech. Do not try to force 48 kHz; upsampling adds nothing.
No background music in any line.

---

## 6. How the talking works

Mouth flapping on its own is what makes drawn characters look cheap. The mouth is
one of six things moving.

### Mouth — five shapes, driven by the audio

`M0` closed · `M1` slightly open · `M2` wide "aa" · `M3` round "oo" · `M4` thin "ee"

`mouths.py` reads each line's own WAV at 30 fps and writes one shape index per
frame, from two measurements:

- **loudness (RMS)** → how open
- **spectral centroid** (brightness) → round vs wide

Starting thresholds, stated explicitly so the build is not guessing. `r` is the
frame's RMS as a fraction of that line's 95th-percentile RMS; `c` is the spectral
centroid in Hz.

| condition | shape |
|---|---|
| `r < 0.08` | `M0` closed |
| `r < 0.30` | `M1` slightly open |
| `r ≥ 0.30` and `c < 700` | `M3` round "oo" |
| `r ≥ 0.30` and `700 ≤ c < 1600` | `M2` wide "aa" |
| `r ≥ 0.30` and `c ≥ 1600` | `M4` thin "ee" |

Normalising per line rather than globally matters — the three voices will not come
back at the same level, and a global threshold would leave the quietest character
barely moving his mouth.

Then one smoothing pass: a shape held for a single frame is replaced by its
neighbour. Without it the mouth strobes, which looks worse than being slightly
wrong.

These numbers are a starting point to be tuned once against a real generated line,
not a result.

Reading each line's own clean file matters — there is no other speaker in it to
confuse the measurement.

This is how real 2D animation does lip sync. Done this way it reads as deliberate
style, not as broken realism. Trying to make a drawn mouth look photoreal is the
failure mode.

### The other five things

- **Blink** — 0.12 s, at random intervals of 3–5 s. Seeded from the character name
  so every render is identical.
- **Eyebrows** — keyed per line from the script table: down on complaints, up on
  questions (08, 16), flat on Mahesh throughout Act 2.
- **Head tilt** — slow sine, a different phase and period per character so no two
  are ever in lockstep. Lockstep is an instant tell.
- **Shoulders** — ±1.5 px breathing on a 4 s cycle.
- **Hands** — one gesture per line, keyed in the script table. Rajesh throws an
  open palm on line 01; both palms up on line 04; Amit's hand turns over toward
  the screen on lines 11–15.

A man throwing his hand up on *"kuch pata hi nahi chalta"* sells the line far
more than his lips do. The gesture budget is not optional polish — it is the
thing that makes this read as people.

### Acting table

Decided here so it does not get improvised at build time. This is the table §6
refers to; it is mirrored into `reel-talk-hi.txt` next to each line.

| # | Brow | Hand / body |
|---|---|---|
| 01 | down | right hand thrown open, palm up |
| 02 | down | ticks off three fingers — kitne, kitna, kis |
| 03 | flat, slight head shake | dismissive wave |
| 04 | up then down | both palms up, held |
| 05 | flat, slow nod | taps the desk once |
| 06 | flat | hand to own chest |
| 07 | down | both hands open, then drop onto the desk |
| 08 | **up — question** | open palm toward Rajesh |
| 09 | raised, small smile | hand on the chair back as he sits |
| 10 | raised | lifts his phone off the desk |
| 11 | neutral | palm turns over toward the screen |
| 12 | neutral | one index finger up |
| 13 | neutral | taps his wrist — time |
| 14 | neutral | mimes a tap on the phone |
| 15 | neutral | rubs fingers — money |
| 16 | **up — question** | hand sweeps outward — new area |
| 17 | neutral | both palms settle down — done |
| 18 | up, leans forward | points at Amit's phone |

One gesture per line, and it lands on the line's stressed word, not at its start.
Two gestures in one line reads as a cartoon.

### Cutting

4–6 seconds per shot, never longer. Close-up on whoever speaks, then **the other
man's face reacting before he replies**. The reaction shots are what stop this
being a slideshow of three portraits. Same "no frozen 2-second window" rule the
first reel is checked against.

---

## 7. What is on screen — not just faces

Founder's instruction, 2026-10-12: *"do not only use drawn characters otherwise it
will feel boring, also use some real screenshots, or AI generated images to convey
what we want to convey."*

He is right, and it matches what he liked about the Keka videos and what the 2:04
intro film already does: a face, then the thing being talked about, then back.

**Rule: no talking head holds the screen for more than 4 seconds without a
cutaway.** Target split is roughly **45% faces, 55% everything else**. The faces
carry the feeling; the cutaways carry the proof.

### Three sources of cutaway, in order of how safe they are

**1. Real product screenshots — use these the most.**
We own them. 50 are prepared in `../screenshots/prepared/` with an `INDEX.md`.
Data in them is fake, so public use is fine. Zero licence risk. These do all the
work from line 11 to line 17: live map, visit list, visit duration, order screen,
collection screen, beat plan, daily report.

**2. Drawn environment shots — in the same flat style as the characters.**
Also ours, zero risk, and they cover what no screenshot can show: a salesman on a
bike on a highway, a shop counter with a shutter half down, a market street, a
WhatsApp message arriving at 7pm, a route line crawling across a city. These cover
Acts 1 and 2 — the problem half — where there is no product to show yet.

The drawn environments are not the characters. They are wider, simpler, and may
be near-silhouette. That contrast is what stops the whole reel reading as one
cartoon.

**3. AI-generated photo stills — optional, and carries the same licence question.**
If photoreal images are wanted, this is where they fit: stills behind a line, not
moving people. Stills are far easier than video and there are free models.

**But the same trap applies as to the video tools.** Free image generators mostly
watermark or restrict commercial use. The clean route is a model whose weights
carry an open licence — FLUX.1 schnell is Apache-2.0, for example — but the
*hosted* free tier you run it on adds its own terms on top, and those have to be
read before anything goes on the brand channel. **Not verified. Do not assume.**

Nothing in this spec depends on source 3. If it is skipped, sources 1 and 2 cover
every line.

### Cutaway plan per line

| # | On screen |
|---|---|
| 01 | Rajesh face → cut to drawn bike on a highway, wide |
| 02 | drawn: three shop fronts flicking past, then a map with no line on it |
| 03 | Rajesh face → WhatsApp message mock, "Sir aaj 20 dealer ko mila" |
| 04 | Rajesh face, held. **No cutaway — this line is the punch** |
| 05 | Mahesh face |
| 06 | Mahesh face → drawn: an Excel-looking grid, blank |
| 07 | drawn: a flat sales line that will not climb |
| 08 | Mahesh face, held through the question |
| 09 | Amit face, entering |
| 10 | Amit face → phone comes up, OZZO logo on it |
| 11 | **screenshot** — live map with a real route line |
| 12 | **screenshot** — visit list |
| 13 | **screenshot** — visit duration |
| 14 | **screenshot** — order screen |
| 15 | **screenshot** — collection screen |
| 16 | **screenshot** — beat plan / lead discovery |
| 17 | **screenshot** — daily report |
| 18 | Rajesh face → end card |

Lines 11–17 are a 21-second product run, and it is now the most constrained
stretch in the reel. Because Rajesh and Amit share a voice (§5), **Amit must be
visible in every one of these shots** — not optional, not decorative. He holds a
lower corner at roughly 28% of frame height while the screen fills the rest, and
returns full-size on line 17.

`reel-talk-check.js` fails the build if any moment of dialogue has no speaker on
screen. That check exists specifically because of the voice decision.

The map in line 02 is deliberately **empty** and the map in line 11 is the same
map **with a route on it**. Same frame, one difference. That is the whole pitch in
two pictures, and it costs one extra drawing.

---

## 8. Timing — and the one improvement over the first reel

The first reel detects where each phrase starts by finding pauses in one long
recording. On the Hindi version of the 2:04 film that approach put the payoff
1.5 s late and the founder caught it; it needed a DTW tool to fix.

### What the founder chose, 2026-10-12

He chose **three files, one per character**, not 18 per-line files. Less work for
him. The cost is that detection comes back — partly.

The design splits in two, and only one half carries risk:

**Placing the three files: zero risk.** We choose where each character's audio
starts, so the characters can never drift against each other.

**Finding the lines inside a file: detection.** This is the part that bit us on
the Hindi intro film. It is contained by the safeguards below.

```
audio/talk/a-rajesh.wav   b-mahesh.wav   c-amit.wav
        │
        ├─ voicelay.py ──→ audio/talk-dialogue.wav
        │                  audio/talk-lines.json   {n, speaker, start, end}
        │                  patches  LINES:BEGIN/END  inside reel-talk.html
        │
        └─ mouths.py ────→ audio/talk-mouths.json  {n: [shape per frame]}
                           patches  MOUTHS:BEGIN/END  inside reel-talk.html
```

Both scripts **write their output into the HTML** between marker comments, rather
than the page fetching JSON. This keeps `reel-talk.html` standalone, so the
Playwright renderer needs no local server and nothing breaks over `file://`.

### Rajesh needs one cut

Rajesh speaks in Act 1 (lines 01–04) and again at the very end (line 18). One file
per character puts line 18 glued four seconds after line 04, when it belongs at
0:58.

`voicelay.py` cuts his file at its **last long pause** and places the tail
separately. The measured audio supports this: in the 11:24 PM file the largest
internal gap, 1.15 s, sits exactly before the final phrase, while every other gap
is 0.23–0.76 s. The cut point is unambiguous.

If that ever stops being true, the script fails loudly rather than guessing.

### The three safeguards on detection

1. **Phrase count floor.** Each file must yield at least as many detected phrases
   as it has script lines. Measured: 10 phrases for Rajesh's 5 lines, 7 for
   Mahesh's 4, 11 for Amit's 9. All pass.
2. **Duration sanity.** After merging adjacent phrases to reach the line count,
   every line's length must land within ±40% of its script target. Any line
   outside that fails the build and names the line.
3. **A human confirms the mapping once.** `voicelay.py --map` prints every
   detected phrase next to the line text it was assigned, with timecodes. The
   founder reads 28 rows and says yes. Two minutes of his time removes the entire
   risk class, and it is the step that was missing when the Hindi film shipped out
   of sync.

### Gaps are no longer ours

With per-line files the layout table in §4 set every gap. Now the gaps **inside**
a character's turn are whatever the TTS produced, and the table's gap column
applies only where one character hands over to the next. Those three handovers,
plus the 1.00 s silence before line 09 and the deliberate 0.25 s overlap into
line 05, remain ours to set.

The overlap is now trimmed from the head of Mahesh's file rather than scheduled, so
if his first phrase starts late inside the file the overlap shrinks instead of
cutting a word. Losing the overlap is cosmetic; clipping a word is not.

Every animation time in the page is `L[n].start + offset`, exactly like the first
reel's `B.<beat> + offset` — except the numbers are generated, not 44 hand-typed
values. Re-generate one character's file, re-run both scripts, and the whole
timeline re-flows.

---

## 9. Files

New, in `docs/marketing/video/`:

| File | Job |
|---|---|
| `reel-talk.html` | the animation — 1080×1920 stage, `DUR = 66.0`, set by voicelay.py |
| `reel-talk-hi.txt` | the script in house format, with per-line voice and gesture |
| `voicelay.py` | split Rajesh's file, place the three, detect lines, write dialogue track + line times |
| `mouths.py` | audio → mouth shape per frame |
| `vocheck.py` | measure any generated WAV: duration, levels, phrase gaps, voice pitch |
| `reel-talk-check.js` | verification sweep |
| `scenes.js` | the drawn environments of §7 — bike, shop fronts, empty map, route map, WhatsApp mock, flat sales line |

Reused unchanged: `reel-render.js`, `serve.py`, `.claude/launch.json`.
`reel-mix.py` and `reel-bgm.py` get a `--talk` flag — the music must duck much
harder here than on a narrated reel, and must drop out entirely under the 1.0 s
silence after line 08.

### Asset paths — verified against the working reel, use these exactly

| What | Path from `reel-talk.html` |
|---|---|
| Product screens | `../screenshots/prepared/<name>.png` (50 shots, `INDEX.md` lists them) |
| Logo, dark bg | `../../../wacrm-web/public/brand/logo-dark.png` |
| Dialogue track | `audio/talk-dialogue.wav` |
| Per-line WAVs | `audio/talk/NN-<speaker>.wav` |
| Music | `music/talk-bgm.wav` |

Screenshot data is fake, so public use is fine. **Exclude** `web-dashboard-full`,
`web-settings`, `app-reports` — that is a legacy-Enterprise account and those
shots show all three product lines in what is an SFA-only story.

The logo lives in the `wacrm-web` repo, three levels up. That is not a mistake and
it is what the first reel already does — do not copy it into `docs/`.

---

## 10. Verification

`reel-talk-check.js` samples all 66 s at 0.1 s (661 samples) and fails on any of:

- a missing asset
- an empty moment longer than 0.25 s
- anything off-stage
- text under the platform's own UI — measuring **text ink**, not the element box.
  Box-based checking on the first reel reported 23 problems where 3 were real.
- a frozen 2-second window
- a mouth shape index outside 0–4
- **a mouth open while that speaker's audio is silent** — the anti-desync check,
  run by comparing `talk-mouths.json` against `talk-lines.json`
- a caption that does not match its line in the script table
- a phrase-to-line mapping the founder has not confirmed via `voicelay.py --map`
  (see §8) — the build refuses to render before that confirmation exists
- **any moment of dialogue where the speaker is not on screen** — required by the
  voice decision in §5, not a style preference
- a caption whose colour does not match its speaker, or a missing name chip on
  lines 01, 05 and 09
- **more than 4 seconds of continuous talking-head with no cutaway**, and a
  face-to-cutaway split outside 40-55% faces — the §7 rule, checked, not trusted

Then frames are pulled out of the **finished MP4** at the key beats and looked at.
Not the page. The desktop browser pane freezes `requestAnimationFrame` when the
window is in the background, so screenshots of it come back stale.

---

## 11. Build order — with a gate

**Act 1 only, first.** Build the three characters, the mouth system and the first
14.5 seconds. Render it. Show the founder. *Then* build the rest.

The risk in this whole plan is not the script or the engine — it is whether drawn
characters with gesture-level acting feel good enough to carry a conversation.
That is a judgement call only he can make, and it is cheap to answer at 14.5 seconds
and expensive to answer at 66.

He also needs to generate lines 01–04 before anything can be verified, so the gate
falls naturally.

---

## 12. Gotchas carried forward

From the first reel and the 2:04 film. These have each cost real time.

- `fill:'both'` holds the **first** keyframe backwards in time, so every element
  must start at `o:0` or it is visible from t=0.
- A raw `o:` in a keyframe is silently ignored by WAAPI. The `tl()` helper maps it.
- `pop(el,a,b)` throws if `b - out < a + in`. The symptom is a nonsense
  "Cannot access X before initialization" from a later `const`, and a half-alive
  page, because hoisted functions still run.
- A full-screen wash covers everything earlier in the DOM. Needs an explicit
  z-index.
- **No emoji.** Windows renders no flag emoji at all. Everything is inline SVG.
- Never pass `animations:'disabled'` to Playwright `screenshot()` — it jumps every
  Web Animation to its end state and every frame renders empty.
- Dark app screenshots on a dark page read as mud. `.pan img` needs
  `brightness(1.14) contrast(1.07)`.
- A full web screenshot at 960 px is an unreadable smear on a phone. Zoom into one
  region.
- ffmpeg 9.0.2 is installed but **not on PATH in git-bash**; it lives under
  `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_*`.
- Write Python patch scripts with the Write tool. Bash heredocs mangle backslashes
  in Windows paths.

---

## 13. Not in git

`C:\Wacrm` is not a repository. This spec, the page, the audio and the MP4 are
local files on the founder's machine only. There is nothing to commit, push or
deploy — same as the first reel and the Facebook image posts.
