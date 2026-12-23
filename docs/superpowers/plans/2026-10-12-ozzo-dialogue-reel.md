# OZZO Dialogue Reel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a 66-second vertical Hindi reel in which three drawn distributor owners talk about field-sales blindness, cut against real OZZO product screens, rendered to `OZZO-reel-TALK-hi.mp4`.

**Architecture:** A self-contained animated HTML page at 1080×1920 whose clock is a pure function of time — `apply(t)` puts every Web Animation exactly at `t`, so frames are stepped by Playwright rather than captured off a screen. Three Python tools pre-process the founder's three TTS files into line timings and per-frame mouth shapes, and write both into the page between marker comments so the page stays standalone. Scenes are data, not code: one row per spoken line drives framing, cutaway, caption colour and gesture.

**Tech Stack:** HTML + CSS + Web Animations API; vanilla JS (no framework); Python 3.14 + numpy 2.5.3 (stdlib `wave` for I/O); Node 24.17 + Playwright (`channel: 'chrome'`); ffmpeg 9.0.2; `serve.py` on port 4310.

**Spec:** `C:\Wacrm\docs\superpowers\specs\2026-10-12-ozzo-dialogue-reel-design.md` — read it alongside this plan. Section references below (§3, §5, §7…) point into it.

## Global Constraints

- **No git.** `C:\Wacrm` is not a repository. There is nothing to commit, push or deploy. Every task ends by appending to `docs/marketing/video/TALK-BUILD-LOG.md` instead of committing.
- **No pytest and no test framework.** Tests are standalone Python scripts of plain `assert` statements that exit non-zero on failure, run as `python -I tests/t_name.py`. Follow the existing house pattern (`reel-check.js`, `render-social.js`): a check asserts, prints, and fails loudly.
- **`-I` is for the test scripts only.** Python 3.11+ makes `-I` imply `-P`, which keeps the script's own directory off `sys.path` — verified here: under `python -I`, `sys.path[0]` is `python314.zip` and `import voseg` raises `ModuleNotFoundError`. The three test scripts bootstrap their own path with `sys.path.insert`, so they keep `-I`. Every first-party tool script (`voicelay.py`, `mouths.py`, `talk-bgm.py`, `talk-mix.py`, `talk-srt.py`) imports its siblings and is therefore run as plain `python <name>.py`. These are our own files in our own directory, not downloaded content.
- **All paths below are relative to `C:\Wacrm\docs\marketing\video\`** unless stated otherwise.
- **Stage is exactly 1080×1920.** `DUR` is computed by `voicelay.py`, not typed by hand.
- **Frame rate is 30 fps** everywhere — mouth data, render, and mix.
- **Audio is final and must not be re-generated or pitch-shifted.** Founder decision, §5. The three files in `audio/talk/` are `a-rajesh.wav` (118 Hz), `b-mahesh.wav` (160 Hz), `c-amit.wav` (123 Hz).
- **Rajesh and Amit share a voice.** Therefore: every moment of dialogue must have its speaker visible on screen, captions are colour-coded per speaker, and handover cuts land on the new face *before* his first word. These are hard requirements from §5, not styling.
- **Face-to-cutaway split must stay between 40% and 55% faces**, and no talking head may hold the screen longer than 4.0 s without a cutaway (§7).
- **Caption colours:** Rajesh `#FBFAF6` (cream), Mahesh `#A556ED` (violet2), Amit `#00CFFD` (cyan). Name chips on lines 01, 05, 09 only.
- **Palette** (from `../social/social.css`): ink `#0B0C16`, cream `#FBFAF6`, violet `#7935E8`, violet2 `#A556ED`, blue `#1E57FC`, muted `#6B6F80`.
- **Asset paths from the page:** screens `../screenshots/prepared/<name>.png`; logo `../../../wacrm-web/public/brand/logo-dark.png`; audio `audio/...`; music `music/...`.
- **Excluded screenshots:** `web-dashboard-full`, `web-settings`, `app-reports` — legacy-Enterprise account, wrong product line.
- **No emoji anywhere.** Windows renders many as nothing. Every icon is inline SVG.
- **Every animated element must start at `o:0`.** `fill:'both'` holds the first keyframe backwards in time, so anything whose first frame is visible appears from t=0.
- **Never pass `animations:'disabled'` to Playwright `screenshot()`** — it jumps every Web Animation to its end state and renders empty frames.
- **Write Python patch scripts with the Write tool**, never bash heredocs: heredocs mangle backslashes in Windows paths.
- **ffmpeg is not on PATH in git-bash.** It lives under `%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg_*\ffmpeg-9.0.2-full_build\bin\`.
- **Verify by measuring the DOM or the finished MP4, never by screenshotting the desktop browser pane** — it freezes `requestAnimationFrame` in the background and returns stale frames.

---

## File Structure

| File | Responsibility |
|---|---|
| `voseg.py` | **new** — WAV loading and phrase segmentation. The one place silence detection lives. |
| `voicelay.py` | **new** — splits Rajesh's file, places the three files on the timeline, maps phrases to script lines, writes `audio/talk-dialogue.wav` + `audio/talk-lines.json`, patches the page. |
| `mouths.py` | **new** — per-line audio to per-frame mouth shape index; writes `audio/talk-mouths.json`, patches the page. |
| `vocheck.py` | **exists** — measures any WAV (duration, levels, phrase gaps, median F0). Gains nothing here; it is the diagnostic tool. |
| `talkdata.py` | **new** — the single source of script truth: line text, speaker, target duration, brow, gesture, cutaway, caption colour. Imported by `voicelay.py` and `mouths.py`, and emitted into the page. |
| `chars.js` | **new** — the three character rigs as SVG, plus `setMouth`, `setBrow`, `blink`, `gesture`. |
| `scenes.js` | **new** — the drawn environments of §7: bike on highway, shop fronts, empty map, route map, WhatsApp mock, flat sales line, blank Excel grid. |
| `reel-talk.html` | **new** — the page: stage, clock, `apply(t)`, scene builder, captions, marker blocks. |
| `reel-talk-check.js` | **new** — the verification sweep. |
| `reel-talk-render.js` | **new** — frame renderer (a copy of `reel-render.js` pointed at the new page and duration). |
| `tests/mkwav.py` | **new** — writes synthetic WAVs with known speech/silence layout, for the Python tests. |
| `tests/t_voseg.py`, `tests/t_voicelay.py`, `tests/t_mouths.py` | **new** — plain-assert test scripts. |
| `TALK-BUILD-LOG.md` | **new** — append-only record of each task's verification output, standing in for commits. |
| `talk-bgm.py` | **new** — the score, written to this cut; silent under the pre-line-09 beat. |
| `talk-mix.py` | **new** — dialogue over the score, ducked 14 dB under every spoken line. |
| `talk-srt.py` | **new** — writes the subtitle file from the placed line times. |
| `reel-talk-render.js` | **new** — frame renderer pointed at the new page. |
| `talk-social.md` | **new** — YouTube title and description, Facebook caption, alt text. |

`reel-bgm.py` and `reel-mix.py` are **not touched**. They parse the shipped reel's `B`
and `CUES` arrays out of `reel-sfa.html`; teaching them a second timeline would risk a
tool that already works, so this build gets its own two scripts.

`talkdata.py` existing as the single source of script truth is the decision that keeps everything else honest: the page, the timing tool and the mouth tool cannot disagree about what line 7 says or how long it should be.

---

## Task 1: Phrase segmentation that matches the known-good tool

`vocheck.py` found 39 phrases in `audio/reel-vo-hi.wav` where the project's existing `align.py` found 42. Line mapping depends on this count, so the segmenter is tuned against that known-good number before anything is built on it.

**Files:**
- Create: `voseg.py`
- Create: `tests/mkwav.py`
- Create: `tests/t_voseg.py`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `load_wav(path) -> (x: np.ndarray float64 mono in [-1,1], sr: int)`
  - `frame_rms(x, sr, hop=0.010, win=0.025) -> np.ndarray`
  - `phrases(x, sr, thresh_rel=0.06, min_gap=0.25) -> list[tuple[float, float]]` — (start_s, end_s) pairs, in order.

- [ ] **Step 1: Write the synthetic WAV helper**

Create `tests/mkwav.py`:

```python
"""Write a WAV with a known speech/silence layout, so segmentation can be
tested against an exact expected answer instead of against real audio."""
import wave, numpy as np


def write(path, segs, sr=24000, freq=140.0, amp=0.5):
    """segs: list of (kind, seconds) where kind is 'v' (voiced) or 's' (silent)."""
    out = []
    for kind, dur in segs:
        n = int(round(sr * dur))
        if kind == 'v':
            t = np.arange(n) / sr
            # a buzzy tone, closer to voiced speech than a pure sine
            sig = amp * (np.sin(2 * np.pi * freq * t)
                         + 0.5 * np.sin(4 * np.pi * freq * t))
            out.append(sig)
        else:
            out.append(np.zeros(n))
    x = np.concatenate(out) if out else np.zeros(0)
    pcm = np.clip(x, -1.0, 1.0)
    pcm = (pcm * 32767.0).astype(np.int16)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    return path
```

- [ ] **Step 2: Write the failing test**

Create `tests/t_voseg.py`:

```python
"""Plain-assert tests for voseg. Run: python -I tests/t_voseg.py"""
import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import voseg
import mkwav

HERE = os.path.dirname(os.path.abspath(__file__))
VIDEO = os.path.dirname(HERE)
fails = []


def check(name, cond, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + name + ('   ' + detail if detail else ''))
    if not cond:
        fails.append(name)


tmp = tempfile.mkdtemp()

# three phrases separated by clear 0.5 s gaps
p = mkwav.write(os.path.join(tmp, 'three.wav'),
                [('s', 0.2), ('v', 1.0), ('s', 0.5), ('v', 0.8),
                 ('s', 0.5), ('v', 1.2), ('s', 0.3)])
x, sr = voseg.load_wav(p)
check('load_wav sample rate', sr == 24000, f'sr={sr}')
check('load_wav mono float', x.ndim == 1 and abs(x).max() <= 1.0, f'max={abs(x).max():.3f}')

segs = voseg.phrases(x, sr)
check('three phrases found', len(segs) == 3, f'got {len(segs)}')
if len(segs) == 3:
    check('first phrase starts near 0.2', abs(segs[0][0] - 0.20) < 0.06, f'{segs[0][0]:.3f}')
    check('first phrase ends near 1.2', abs(segs[0][1] - 1.20) < 0.06, f'{segs[0][1]:.3f}')
    check('third phrase length near 1.2', abs((segs[2][1] - segs[2][0]) - 1.2) < 0.08,
          f'{segs[2][1]-segs[2][0]:.3f}')

# a gap shorter than min_gap must NOT split a phrase
p2 = mkwav.write(os.path.join(tmp, 'short.wav'),
                 [('s', 0.2), ('v', 0.6), ('s', 0.12), ('v', 0.6), ('s', 0.3)])
x2, sr2 = voseg.load_wav(p2)
check('0.12 s gap does not split', len(voseg.phrases(x2, sr2)) == 1,
      f'got {len(voseg.phrases(x2, sr2))}')

# the real recording: align.py's known-good answer is 42 phrases
real = os.path.join(VIDEO, 'audio', 'reel-vo-hi.wav')
if os.path.exists(real):
    xr, srr = voseg.load_wav(real)
    n = len(voseg.phrases(xr, srr))
    check('reel-vo-hi.wav yields 42 phrases (align.py known-good)', n == 42, f'got {n}')
else:
    check('reel-vo-hi.wav present', False, 'file missing')

print()
if fails:
    print('FAILED: ' + ', '.join(fails))
    sys.exit(1)
print('all voseg tests passed')
```

- [ ] **Step 3: Run the test to verify it fails**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_voseg.py
```

Expected: `ModuleNotFoundError: No module named 'voseg'`.

- [ ] **Step 4: Write the implementation**

Create `voseg.py`:

```python
"""WAV loading and phrase segmentation — the only place silence detection lives.

Tuned so that audio/reel-vo-hi.wav yields 42 phrases, which is the answer
align.py produces and which was confirmed against the delivered reel. Line
mapping depends on this count, so the threshold is not a free parameter.
"""
import wave
import numpy as np

HOP = 0.010
WIN = 0.025


def load_wav(path):
    with wave.open(path, 'rb') as w:
        ch, width, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    dt = {1: np.uint8, 2: np.int16, 4: np.int32}[width]
    x = np.frombuffer(raw, dtype=dt).astype(np.float64)
    if width == 1:
        x = (x - 128.0) / 128.0
    else:
        x /= float(2 ** (8 * width - 1))
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x, sr


def frame_rms(x, sr, hop=HOP, win=WIN):
    h, w = int(sr * hop), int(sr * win)
    if len(x) < w:
        return np.zeros(0)
    n = 1 + (len(x) - w) // h
    idx = np.arange(n) * h
    fr = np.stack([x[i:i + w] for i in idx])
    return np.sqrt((fr ** 2).mean(axis=1))


def phrases(x, sr, thresh_rel=0.06, min_gap=0.25, hop=HOP):
    """Voiced runs separated by at least min_gap of silence."""
    rms = frame_rms(x, sr, hop=hop)
    if len(rms) == 0:
        return []
    thr = thresh_rel * float(np.percentile(rms, 95))
    voiced = rms > thr
    gap_frames = max(1, int(round(min_gap / hop)))
    out, i, n = [], 0, len(voiced)
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j, run_sil = i, 0
        while j < n:
            if voiced[j]:
                run_sil = 0
            else:
                run_sil += 1
                if run_sil >= gap_frames:
                    break
            j += 1
        end = j - run_sil
        out.append((i * hop, end * hop))
        i = j
    return out
```

- [ ] **Step 5: Run the test**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_voseg.py
```

Expected: every synthetic check PASS. The 42-phrase check may FAIL on the first run — that is the point of this task.

- [ ] **Step 6: Tune only `thresh_rel` and `min_gap` until the 42-phrase check passes**

Sweep the two parameters and read off the combination that gives 42, then write it in as the default:

```bash
cd /c/Wacrm/docs/marketing/video && python -c "
import voseg
x, sr = voseg.load_wav('audio/reel-vo-hi.wav')
for tr in (0.03, 0.04, 0.05, 0.06, 0.08, 0.10, 0.12):
    row = []
    for mg in (0.16, 0.18, 0.20, 0.22, 0.25, 0.30):
        row.append('%s:%d' % (mg, len(voseg.phrases(x, sr, thresh_rel=tr, min_gap=mg))))
    print('thresh %.2f  ' % tr, '  '.join(row))
"
```

Pick the setting that hits 42 and sits in the middle of a stable neighbourhood — if 42 appears only at one knife-edge value, prefer a neighbouring setting that is stable and record the real count in the test instead. Do not tune anything other than these two numbers, and do not special-case the file.

- [ ] **Step 7: Re-run the test to verify it passes**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_voseg.py
```

Expected: `all voseg tests passed`, exit code 0.

- [ ] **Step 8: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 1 — voseg.py  ($(date '+%Y-%m-%d %H:%M'))"; echo '```'; python -I tests/t_voseg.py; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 2: The script as data

Every later task reads the script from one place. Nothing re-types a line of Hindi.

**Files:**
- Create: `talkdata.py`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `LINES: list[dict]` — 18 dicts, each with keys `n` (int 1–18), `speaker` (`'rajesh'|'mahesh'|'amit'`), `hi` (str, Devanagari), `target` (float seconds), `brow` (`'up'|'flat'|'down'`), `gesture` (str), `cutaway` (str, a key into `scenes.js` or a screenshot basename, or `''` for a held face), `chip` (bool).
  - `SPEAKER_LINES: dict[str, list[int]]` — line numbers per speaker, in order.
  - `HANDOVER: dict[int, float]` — gap in seconds before the given line, for the three handovers plus the pre-09 silence: `{5: -0.25, 9: 1.00, 18: 0.60}`.
  - `CAPTION_COLOR: dict[str, str]`.
  - `line(n) -> dict`.

- [ ] **Step 1: Write the module**

Create `talkdata.py`:

```python
# -*- coding: utf-8 -*-
"""The script, as data. Single source of truth for text, timing targets,
acting and cutaways. voicelay.py, mouths.py and the page all read this, so
they cannot disagree about what line 7 says.

Spec: docs/superpowers/specs/2026-10-12-ozzo-dialogue-reel-design.md
"""

CAPTION_COLOR = {
    'rajesh': '#FBFAF6',   # cream
    'mahesh': '#A556ED',   # violet2
    'amit':   '#00CFFD',   # cyan
}

# gap in seconds BEFORE this line; negative means overlap. Only the handovers
# and the one long silence are ours to set -- gaps inside a speaker's own turn
# are whatever the TTS produced.
HANDOVER = {5: -0.25, 9: 1.00, 18: 0.60}

START = 0.30        # where Rajesh's first word lands
END_CARD = 4.85     # seconds of end card after line 18

LINES = [
    dict(n=1,  speaker='rajesh', target=3.0, brow='down', chip=True,
         gesture='palm-throw', cutaway='bike-highway',
         hi='अरे यार… ये सेल्समैन दिन भर कहाँ घूमता है, कुछ पता ही नहीं चलता.'),
    dict(n=2,  speaker='rajesh', target=3.4, brow='down', chip=False,
         gesture='count-three', cutaway='shopfronts',
         hi='कितने कस्टमर से मिला, कितना ऑर्डर बुक किया, किस रूट पर है — कुछ नहीं.'),
    dict(n=3,  speaker='rajesh', target=4.2, brow='flat', chip=False,
         gesture='dismiss-wave', cutaway='whatsapp-claim',
         hi='शाम को आकर बोल देता है — "सर, आज बीस डीलर को मिला." और हमें मानना पड़ता है.'),
    dict(n=4,  speaker='rajesh', target=2.2, brow='down', chip=False,
         gesture='both-palms-up', cutaway='',
         hi='सबूत? कोई नहीं.'),
    dict(n=5,  speaker='mahesh', target=3.2, brow='flat', chip=True,
         gesture='desk-tap', cutaway='',
         hi='हाँ भाई. ये सच में बहुत बड़ी प्रॉब्लम है.'),
    dict(n=6,  speaker='mahesh', target=3.0, brow='flat', chip=False,
         gesture='hand-to-chest', cutaway='excel-blank',
         hi='मैं भी बहुत टाइम से यही फेस कर रहा हूँ.'),
    dict(n=7,  speaker='mahesh', target=3.6, brow='down', chip=False,
         gesture='hands-drop', cutaway='flat-sales-line',
         hi='और इसी वजह से मेरा बिज़नेस स्टक हो गया है. मैं ग्रो नहीं कर पा रहा.'),
    dict(n=8,  speaker='mahesh', target=4.0, brow='up', chip=False,
         gesture='palm-to-rajesh', cutaway='',
         hi='क्योंकि जब तक सेल्समैन नए कस्टमर ढूँढेगा नहीं, बिज़नेस ग्रो कैसे होगा?'),
    dict(n=9,  speaker='amit', target=2.4, brow='up', chip=True,
         gesture='sit-down', cutaway='',
         hi='भाई… मेरे बिज़नेस में भी यही सब था.'),
    dict(n=10, speaker='amit', target=2.8, brow='up', chip=False,
         gesture='lift-phone', cutaway='phone-ozzo',
         hi='फिर मुझे साथ मिला OZZO का.'),
    dict(n=11, speaker='amit', target=3.0, brow='flat', chip=False,
         gesture='palm-to-screen', cutaway='route-map',
         hi='अब मुझे पता है मेरा सेल्समैन दिन भर कहाँ घूमता है.'),
    dict(n=12, speaker='amit', target=2.4, brow='flat', chip=False,
         gesture='one-finger', cutaway='SCREEN:visits',
         hi='कितने कस्टमर से मिलता है.'),
    dict(n=13, speaker='amit', target=2.8, brow='flat', chip=False,
         gesture='tap-wrist', cutaway='SCREEN:visit-duration',
         hi='कस्टमर के पास कितना टाइम देता है.'),
    dict(n=14, speaker='amit', target=2.6, brow='flat', chip=False,
         gesture='mime-tap', cutaway='SCREEN:order',
         hi='वहाँ से कितना ऑर्डर बुक करता है.'),
    dict(n=15, speaker='amit', target=2.6, brow='flat', chip=False,
         gesture='rub-fingers', cutaway='SCREEN:collection',
         hi='कितना पेमेंट कलेक्ट करता है.'),
    dict(n=16, speaker='amit', target=3.2, brow='up', chip=False,
         gesture='sweep-out', cutaway='SCREEN:beat-plan',
         hi='और नए कस्टमर कहाँ से आएँगे — वो भी ऐप बताता है.'),
    dict(n=17, speaker='amit', target=2.8, brow='flat', chip=False,
         gesture='palms-settle', cutaway='SCREEN:daily-report',
         hi='शाम को रिपोर्ट अपने आप. कोई एक्सेल नहीं.'),
    dict(n=18, speaker='rajesh', target=2.6, brow='up', chip=False,
         gesture='point-at-phone', cutaway='',
         hi='ये तो कल से ही चालू करना पड़ेगा.'),
]

SPEAKER_LINES = {}
for _l in LINES:
    SPEAKER_LINES.setdefault(_l['speaker'], []).append(_l['n'])

_BY_N = {l['n']: l for l in LINES}


def line(n):
    return _BY_N[n]
```

- [ ] **Step 2: Verify it loads and is self-consistent**

```bash
cd /c/Wacrm/docs/marketing/video && python -c "
import talkdata as T
assert len(T.LINES) == 18, len(T.LINES)
assert [l['n'] for l in T.LINES] == list(range(1, 19))
assert T.SPEAKER_LINES['rajesh'] == [1,2,3,4,18], T.SPEAKER_LINES['rajesh']
assert T.SPEAKER_LINES['mahesh'] == [5,6,7,8]
assert T.SPEAKER_LINES['amit'] == [9,10,11,12,13,14,15,16,17]
assert sum(l['target'] for l in T.LINES) == 53.8, sum(l['target'] for l in T.LINES)
assert [l['n'] for l in T.LINES if l['chip']] == [1,5,9]
held = [l['n'] for l in T.LINES if not l['cutaway']]
assert held == [4,5,8,9,18], held
print('talkdata OK:', len(T.LINES), 'lines, speech target', sum(l[\"target\"] for l in T.LINES), 's')
"
```

Expected: `talkdata OK: 18 lines, speech target 53.8 s`.

- [ ] **Step 3: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 2 — talkdata.py  ($(date '+%Y-%m-%d %H:%M'))"; echo '18 lines, 53.8 s of target speech, chips on 1/5/9, held faces on 4/5/8/9/18.'; } >> TALK-BUILD-LOG.md
```

---

## Task 3: Place the three files and map phrases to lines

The risk centre of the whole build. Three safeguards from §8 are implemented here: a phrase-count floor, a ±40% duration sanity check, and a `--map` report the founder confirms once.

**Files:**
- Create: `voicelay.py`
- Create: `tests/t_voicelay.py`

**Interfaces:**
- Consumes: `voseg.load_wav`, `voseg.phrases`, `talkdata.LINES/SPEAKER_LINES/HANDOVER/START/END_CARD`.
- Produces:
  - `split_rajesh(segs) -> (head: list, tail: list)` — tail is the final phrase group belonging to line 18.
  - `group_phrases(segs, targets) -> list[list[int]]` — indices of `segs` grouped into `len(targets)` consecutive groups, minimising deviation from the target duration shares.
  - `sanity(groups, segs, targets, tol=0.40) -> list[str]` — human-readable problems; empty means pass.
  - `build() -> dict` — `{'dur': float, 'lines': [{'n','speaker','start','end'}...]}`
  - CLI: `python voicelay.py --map` (report only), `python voicelay.py` (write outputs).
  - Writes `audio/talk-lines.json`, `audio/talk-dialogue.wav`, and patches `LINES:BEGIN/END` in `reel-talk.html` when that file exists.

- [ ] **Step 1: Write the failing test**

Create `tests/t_voicelay.py`:

```python
"""Plain-assert tests for voicelay. Run: python -I tests/t_voicelay.py"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import voicelay

fails = []


def check(name, cond, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + name + ('   ' + detail if detail else ''))
    if not cond:
        fails.append(name)


# split_rajesh cuts at the largest gap, which must be the last one
segs = [(0.2, 1.0), (1.4, 2.0), (2.4, 3.0), (4.5, 5.2)]   # 1.5 s gap before the last
head, tail = voicelay.split_rajesh(segs)
check('split head has 3 phrases', len(head) == 3, f'got {len(head)}')
check('split tail has 1 phrase', len(tail) == 1, f'got {len(tail)}')
check('tail is the last phrase', tail[0] == (4.5, 5.2), str(tail[0]))

# refuses when the largest gap is not the last one
bad = [(0.2, 1.0), (3.0, 3.6), (3.8, 4.4), (4.6, 5.2)]
try:
    voicelay.split_rajesh(bad)
    check('split_rajesh refuses an ambiguous cut', False, 'no error raised')
except ValueError:
    check('split_rajesh refuses an ambiguous cut', True)

# group_phrases: 4 phrases into 2 lines of equal target -> 2 + 2
g = voicelay.group_phrases([(0, 1), (1.2, 2.2), (2.4, 3.4), (3.6, 4.6)], [2.0, 2.0])
check('equal targets split evenly', g == [[0, 1], [2, 3]], str(g))

# group_phrases: a long first target takes more phrases
g2 = voicelay.group_phrases([(0, 1), (1.2, 2.2), (2.4, 3.4), (3.6, 4.0)], [3.0, 0.4])
check('long target takes 3 phrases', g2 == [[0, 1, 2], [3]], str(g2))

# one phrase per line when counts are equal
g3 = voicelay.group_phrases([(0, 1), (1.2, 2.2)], [1.0, 1.0])
check('equal counts map one to one', g3 == [[0], [1]], str(g3))

# fewer phrases than lines is impossible and must raise
try:
    voicelay.group_phrases([(0, 1)], [1.0, 1.0])
    check('group_phrases refuses too few phrases', False, 'no error raised')
except ValueError:
    check('group_phrases refuses too few phrases', True)

# sanity flags a line far off its target
segs4 = [(0.0, 5.0), (5.5, 5.8)]
groups4 = [[0], [1]]
problems = voicelay.sanity(groups4, segs4, [1.0, 1.0], tol=0.40)
check('sanity flags a wildly long line', len(problems) >= 1, str(problems))
check('sanity passes when close', voicelay.sanity([[0]], [(0.0, 1.05)], [1.0]) == [])

# the real build
out = voicelay.build()
check('build returns 18 lines', len(out['lines']) == 18, str(len(out['lines'])))
ns = [l['n'] for l in out['lines']]
check('lines are 1..18 in order', ns == list(range(1, 19)), str(ns))
check('line 1 starts at 0.30', abs(out['lines'][0]['start'] - 0.30) < 0.001,
      str(out['lines'][0]['start']))
starts = [l['start'] for l in out['lines']]
check('starts are non-decreasing', all(b >= a for a, b in zip(starts, starts[1:])))
l4 = [l for l in out['lines'] if l['n'] == 4][0]
l5 = [l for l in out['lines'] if l['n'] == 5][0]
check('line 5 overlaps line 4 by 0.25', abs((l5['start'] - l4['end']) + 0.25) < 0.03,
      f"{l5['start'] - l4['end']:.3f}")
l8 = [l for l in out['lines'] if l['n'] == 8][0]
l9 = [l for l in out['lines'] if l['n'] == 9][0]
check('1.00 s silence before line 9', abs((l9['start'] - l8['end']) - 1.00) < 0.03,
      f"{l9['start'] - l8['end']:.3f}")
l17 = [l for l in out['lines'] if l['n'] == 17][0]
l18 = [l for l in out['lines'] if l['n'] == 18][0]
check('line 18 sits 0.60 after line 17', abs((l18['start'] - l17['end']) - 0.60) < 0.03,
      f"{l18['start'] - l17['end']:.3f}")
check('duration is 55-80 s', 55.0 < out['dur'] < 80.0, f"{out['dur']:.2f}")
check('duration covers line 18 plus the end card',
      abs(out['dur'] - (l18['end'] + 4.85)) < 0.001, f"{out['dur']:.2f}")

print()
if fails:
    print('FAILED: ' + ', '.join(fails))
    sys.exit(1)
print('all voicelay tests passed')
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_voicelay.py
```

Expected: `ModuleNotFoundError: No module named 'voicelay'`.

- [ ] **Step 3: Write the implementation**

Create `voicelay.py`:

```python
# -*- coding: utf-8 -*-
"""Place the founder's three per-character WAVs on one timeline.

The founder chose three files, one per character, over 18 per-line files. So
placing the files carries no risk -- we choose where each starts -- but finding
the lines inside a file is detection, which is what shipped the Hindi intro
film 1.5 s out of sync. Three safeguards, from spec section 8:

  1. each file must yield at least as many phrases as it has lines
  2. after grouping, every line must land within +/-40% of its script target
  3. a human confirms the phrase-to-line mapping once, via --map

    python voicelay.py --map     report the mapping, write nothing
    python voicelay.py           write dialogue track, line times, patch page
"""
import json
import os
import sys
import wave

import numpy as np

import talkdata as T
import voseg

HERE = os.path.dirname(os.path.abspath(__file__))
AUDIO = os.path.join(HERE, 'audio')
TALK = os.path.join(AUDIO, 'talk')
PAGE = os.path.join(HERE, 'reel-talk.html')

FILES = {'rajesh': 'a-rajesh.wav', 'mahesh': 'b-mahesh.wav', 'amit': 'c-amit.wav'}
SR = 24000


def split_rajesh(segs):
    """Rajesh speaks in Act 1 and again at the very end, so his single file has
    to be cut. The cut is the last gap, and it must also be the largest -- in
    the delivered audio it is 1.15 s against 0.23-0.76 s elsewhere. If that
    stops being true, fail loudly rather than guess."""
    if len(segs) < 2:
        raise ValueError('rajesh file has %d phrase(s), need at least 2' % len(segs))
    gaps = [segs[i + 1][0] - segs[i][1] for i in range(len(segs) - 1)]
    last = len(gaps) - 1
    biggest = int(np.argmax(gaps))
    if biggest != last:
        raise ValueError(
            'ambiguous cut in rajesh file: largest gap %.2f s is before phrase %d, '
            'but the cut must be the last gap (%.2f s). Re-check the recording.'
            % (gaps[biggest], biggest + 2, gaps[last]))
    return list(segs[:last + 1]), list(segs[last + 1:])


def group_phrases(segs, targets):
    """Group consecutive phrases into len(targets) groups, minimising the
    squared error between each group's share of total speech and its target's
    share. Exact, by dynamic programming -- there is no reason to guess."""
    k, m = len(segs), len(targets)
    if k < m:
        raise ValueError('%d phrases cannot fill %d lines' % (k, m))
    dur = [b - a for a, b in segs]
    total = float(sum(dur)) or 1.0
    want = [t / float(sum(targets)) for t in targets]
    pre = [0.0]
    for d in dur:
        pre.append(pre[-1] + d)

    INF = float('inf')
    # cost[i][j] = best cost covering the first i phrases with j groups
    cost = [[INF] * (m + 1) for _ in range(k + 1)]
    back = [[-1] * (m + 1) for _ in range(k + 1)]
    cost[0][0] = 0.0
    for j in range(1, m + 1):
        for i in range(j, k - (m - j) + 1):
            for p in range(j - 1, i):
                if cost[p][j - 1] == INF:
                    continue
                share = (pre[i] - pre[p]) / total
                c = cost[p][j - 1] + (share - want[j - 1]) ** 2
                if c < cost[i][j]:
                    cost[i][j] = c
                    back[i][j] = p
    if cost[k][m] == INF:
        raise ValueError('no valid grouping of %d phrases into %d lines' % (k, m))
    bounds, i = [], k
    for j in range(m, 0, -1):
        p = back[i][j]
        bounds.append((p, i))
        i = p
    bounds.reverse()
    return [list(range(a, b)) for a, b in bounds]


def sanity(groups, segs, targets, tol=0.40):
    """Every grouped line must land within tol of its script target."""
    out = []
    for g, want in zip(groups, targets):
        got = segs[g[-1]][1] - segs[g[0]][0]
        if want <= 0:
            continue
        if abs(got - want) / want > tol:
            out.append('line target %.2f s but grouped audio is %.2f s '
                       '(%+.0f%%)' % (want, got, 100.0 * (got - want) / want))
    return out


def _measure():
    """Per speaker: the audio, its phrase groups, and the line numbers they map
    to. Rajesh is split first so line 18 can be placed separately."""
    out = {}
    for who, fname in FILES.items():
        path = os.path.join(TALK, fname)
        x, sr = voseg.load_wav(path)
        if sr != SR:
            raise ValueError('%s is %d Hz, expected %d' % (fname, sr, SR))
        segs = voseg.phrases(x, sr)
        nums = list(T.SPEAKER_LINES[who])
        if who == 'rajesh':
            head, tail = split_rajesh(segs)
            parts = [(head, nums[:-1]), (tail, [nums[-1]])]
        else:
            parts = [(segs, nums)]
        groups = []
        for part_segs, part_nums in parts:
            if len(part_segs) < len(part_nums):
                raise ValueError(
                    '%s: %d phrases cannot fill lines %s -- re-generate with clearer '
                    'pauses between lines' % (who, len(part_segs), part_nums))
            targets = [T.line(n)['target'] for n in part_nums]
            g = group_phrases(part_segs, targets)
            problems = sanity(g, part_segs, targets)
            for p in problems:
                print('  WARNING  %s lines %s: %s' % (who, part_nums, p), file=sys.stderr)
            groups.append((part_segs, part_nums, g))
        out[who] = dict(x=x, sr=sr, groups=groups)
    return out


def build():
    """Absolute start/end for all 18 lines, plus the total duration."""
    m = _measure()
    placed = {}

    # a group's span inside its own file
    def span(segs, g):
        return segs[g[0]][0], segs[g[-1]][1]

    # Act 1: Rajesh's head, first word at START
    segs, nums, groups = m['rajesh']['groups'][0]
    off = T.START - span(segs, groups[0])[0]
    for n, g in zip(nums, groups):
        a, b = span(segs, g)
        placed[n] = (a + off, b + off)
    m['rajesh']['off_head'] = off

    # Act 2: Mahesh, trimmed so line 5 overlaps line 4 by HANDOVER[5]
    segs, nums, groups = m['mahesh']['groups'][0]
    off = (placed[4][1] + T.HANDOVER[5]) - span(segs, groups[0])[0]
    for n, g in zip(nums, groups):
        a, b = span(segs, g)
        placed[n] = (a + off, b + off)
    m['mahesh']['off'] = off

    # Act 3: Amit, after the long silence
    segs, nums, groups = m['amit']['groups'][0]
    off = (placed[8][1] + T.HANDOVER[9]) - span(segs, groups[0])[0]
    for n, g in zip(nums, groups):
        a, b = span(segs, g)
        placed[n] = (a + off, b + off)
    m['amit']['off'] = off

    # Act 4: Rajesh's tail
    segs, nums, groups = m['rajesh']['groups'][1]
    off = (placed[17][1] + T.HANDOVER[18]) - span(segs, groups[0])[0]
    for n, g in zip(nums, groups):
        a, b = span(segs, g)
        placed[n] = (a + off, b + off)
    m['rajesh']['off_tail'] = off

    lines = [dict(n=n, speaker=T.line(n)['speaker'],
                  start=round(placed[n][0], 3), end=round(placed[n][1], 3))
             for n in range(1, 19)]
    dur = round(placed[18][1] + T.END_CARD, 3)
    return dict(dur=dur, lines=lines, _m=m)


def _mix(out):
    """One mono track: each speaker's audio laid in at its offset. Overlap is
    summed, which is what an interruption sounds like."""
    m = out['_m']
    n = int(np.ceil(out['dur'] * SR)) + SR
    buf = np.zeros(n)
    for who in FILES:
        x = m[who]['x']
        offs = ([m[who]['off_head'], m[who]['off_tail']] if who == 'rajesh'
                else [m[who]['off']])
        if who == 'rajesh':
            # head and tail come from the same file; place each span once
            for (segs, nums, groups), off in zip(m[who]['groups'], offs):
                a = int(max(0.0, segs[groups[0][0]][0] - 0.12) * SR)
                b = int(min(len(x) / SR, segs[groups[-1][-1]][1] + 0.12) * SR)
                s = int(round((a / SR + off) * SR))
                buf[s:s + (b - a)] += x[a:b]
        else:
            s = int(round(offs[0] * SR))
            if s < 0:
                buf[0:len(x) + s] += x[-s:]
            else:
                buf[s:s + len(x)] += x
    peak = float(np.abs(buf).max()) or 1.0
    buf = buf / peak * 0.89          # leave headroom for the music bed
    return (np.clip(buf, -1, 1) * 32767.0).astype(np.int16)


def report(out):
    print('%-7s %-5s %7s %7s %7s  %s' % ('who', 'line', 'start', 'end', 'len', 'text'))
    for l in out['lines']:
        t = T.line(l['n'])
        got = l['end'] - l['start']
        flag = ' ' if abs(got - t['target']) / t['target'] <= 0.40 else '!'
        print('%-7s %-5d %7.2f %7.2f %7.2f%s %s'
              % (l['speaker'], l['n'], l['start'], l['end'], got, flag, t['hi'][:46]))
    print('\nDUR %.2f s' % out['dur'])
    print('\nConfirm this mapping is correct before rendering (spec section 8).')


def patch_page(out):
    if not os.path.exists(PAGE):
        print('reel-talk.html not present yet; skipped patching')
        return
    body = 'const LINES = %s;' % json.dumps(
        [{k: v for k, v in l.items()} for l in out['lines']], ensure_ascii=False)
    body += '\nconst DUR = %.3f;' % out['dur']
    src = open(PAGE, encoding='utf-8').read()
    a, b = '/* LINES:BEGIN */', '/* LINES:END */'
    i, j = src.index(a), src.index(b)
    open(PAGE, 'w', encoding='utf-8').write(src[:i + len(a)] + '\n' + body + '\n' + src[j:])
    print('patched LINES + DUR into reel-talk.html')


if __name__ == '__main__':
    out = build()
    report(out)
    if '--map' in sys.argv:
        sys.exit(0)
    os.makedirs(AUDIO, exist_ok=True)
    with open(os.path.join(AUDIO, 'talk-lines.json'), 'w', encoding='utf-8') as f:
        json.dump(dict(dur=out['dur'], lines=out['lines']), f,
                  ensure_ascii=False, indent=1)
    pcm = _mix(out)
    with wave.open(os.path.join(AUDIO, 'talk-dialogue.wav'), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print('wrote audio/talk-lines.json and audio/talk-dialogue.wav')
    patch_page(out)
```

- [ ] **Step 4: Run the test**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_voicelay.py
```

Expected: `all voicelay tests passed`. If `split_rajesh refuses an ambiguous cut` fails on the real file, the recording's largest gap is not its last — stop and report to the founder rather than loosening the check.

- [ ] **Step 5: Produce the mapping report**

```bash
cd /c/Wacrm/docs/marketing/video && python voicelay.py --map
```

Expected: 18 rows with start, end, measured length and the Hindi text. Any row marked `!` is outside ±40% of its target.

- [ ] **Step 6: GATE — the founder confirms the mapping**

Show the founder the `--map` table. He confirms each speaker's lines landed on the right phrases. **Do not proceed past this step without his confirmation** — this is the step that was missing when the Hindi intro film shipped out of sync. Record his confirmation in the build log.

- [ ] **Step 7: Write the outputs**

```bash
cd /c/Wacrm/docs/marketing/video && python voicelay.py && python vocheck.py audio/talk-dialogue.wav | head -6
```

Expected: `wrote audio/talk-lines.json and audio/talk-dialogue.wav`, and `vocheck.py` reports a duration matching `DUR` minus the end card, with a peak below 0 dBFS.

- [ ] **Step 8: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 3 — voicelay.py  ($(date '+%Y-%m-%d %H:%M'))"; echo 'Founder confirmed the phrase-to-line mapping: YES'; echo '```'; python voicelay.py --map; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 4: Mouth shapes from the audio

**Files:**
- Create: `mouths.py`
- Create: `tests/t_mouths.py`

**Interfaces:**
- Consumes: `voseg.load_wav`, `voseg.frame_rms`, `audio/talk-lines.json`.
- Produces:
  - `shapes_for(x, sr, fps=30) -> list[int]` — one index 0–4 per frame.
  - `smooth(seq) -> list[int]` — replaces any shape held for a single frame with its neighbour.
  - `build() -> dict[str, list[int]]` — keyed by line number as a string.
  - Writes `audio/talk-mouths.json`, patches `MOUTHS:BEGIN/END` in the page.

- [ ] **Step 1: Write the failing test**

Create `tests/t_mouths.py`:

```python
"""Plain-assert tests for mouths. Run: python -I tests/t_mouths.py"""
import os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mouths
import mkwav
import voseg

fails = []


def check(name, cond, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + name + ('   ' + detail if detail else ''))
    if not cond:
        fails.append(name)


tmp = tempfile.mkdtemp()

# silence is a closed mouth, all the way through
p = mkwav.write(os.path.join(tmp, 'sil.wav'), [('s', 1.0)])
x, sr = voseg.load_wav(p)
sh = mouths.shapes_for(x, sr)
check('silence is all M0', set(sh) == {0}, f'got {sorted(set(sh))}')
check('30 shapes for 1 second', abs(len(sh) - 30) <= 1, f'got {len(sh)}')

# a low buzzy tone at full level is a round mouth
p2 = mkwav.write(os.path.join(tmp, 'low.wav'), [('v', 1.0)], freq=110.0, amp=0.6)
x2, sr2 = voseg.load_wav(p2)
sh2 = mouths.shapes_for(x2, sr2)
check('loud low tone is M3 (round)', max(set(sh2), key=sh2.count) == 3,
      f'mode={max(set(sh2), key=sh2.count)}')

# a bright tone is a thin mouth
p3 = mkwav.write(os.path.join(tmp, 'hi.wav'), [('v', 1.0)], freq=900.0, amp=0.6)
x3, sr3 = voseg.load_wav(p3)
sh3 = mouths.shapes_for(x3, sr3)
check('loud bright tone is M4 (thin)', max(set(sh3), key=sh3.count) == 4,
      f'mode={max(set(sh3), key=sh3.count)}')

# shapes stay in range on real audio
real = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    'audio', 'talk', 'a-rajesh.wav')
if os.path.exists(real):
    xr, srr = voseg.load_wav(real)
    shr = mouths.shapes_for(xr, srr)
    check('real audio shapes in 0..4', all(0 <= s <= 4 for s in shr),
          f'range {min(shr)}..{max(shr)}')
    check('real audio uses more than one shape', len(set(shr)) >= 3,
          f'{sorted(set(shr))}')
    check('real audio has closed frames', 0 in shr)
else:
    check('a-rajesh.wav present', False, 'file missing')

# smoothing kills single-frame strobes
check('smooth removes a one-frame spike',
      mouths.smooth([0, 0, 4, 0, 0]) == [0, 0, 0, 0, 0],
      str(mouths.smooth([0, 0, 4, 0, 0])))
check('smooth keeps a two-frame run',
      mouths.smooth([0, 0, 4, 4, 0, 0]) == [0, 0, 4, 4, 0, 0],
      str(mouths.smooth([0, 0, 4, 4, 0, 0])))
check('smooth keeps short sequences unchanged', mouths.smooth([2]) == [2])

# the real build covers all 18 lines
out = mouths.build()
check('build covers 18 lines', sorted(int(k) for k in out) == list(range(1, 19)),
      str(sorted(int(k) for k in out)))
check('every line has frames', all(len(v) > 0 for v in out.values()))
check('every shape is an int 0..4',
      all(isinstance(s, int) and 0 <= s <= 4 for v in out.values() for s in v))

print()
if fails:
    print('FAILED: ' + ', '.join(fails))
    sys.exit(1)
print('all mouths tests passed')
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_mouths.py
```

Expected: `ModuleNotFoundError: No module named 'mouths'`.

- [ ] **Step 3: Write the implementation**

Create `mouths.py`:

```python
# -*- coding: utf-8 -*-
"""Per-frame mouth shapes, measured from the audio.

Five shapes: 0 closed, 1 slightly open, 2 wide "aa", 3 round "oo", 4 thin "ee".
Loudness decides how open; spectral centroid decides round vs wide. This is how
2D animation has always done lip sync -- done this way it reads as deliberate
style. Trying to make a drawn mouth photoreal is the failure mode.

Normalised per line, not globally: the three voices do not come back at the
same level, and a global threshold leaves the quietest man barely moving.

    python mouths.py
"""
import json
import os

import numpy as np

import talkdata as T
import voseg

HERE = os.path.dirname(os.path.abspath(__file__))
AUDIO = os.path.join(HERE, 'audio')
TALK = os.path.join(AUDIO, 'talk')
PAGE = os.path.join(HERE, 'reel-talk.html')
FILES = {'rajesh': 'a-rajesh.wav', 'mahesh': 'b-mahesh.wav', 'amit': 'c-amit.wav'}

FPS = 30
R_CLOSED = 0.08
R_OPEN = 0.30
C_ROUND = 700.0
C_WIDE = 1600.0


def shapes_for(x, sr, fps=FPS):
    win = int(sr / fps)
    if win < 2 or len(x) < win:
        return []
    n = len(x) // win
    freqs = np.fft.rfftfreq(win, 1.0 / sr)
    window = np.hanning(win)
    rms, cen = np.zeros(n), np.zeros(n)
    for i in range(n):
        f = x[i * win:(i + 1) * win]
        rms[i] = np.sqrt((f ** 2).mean())
        mag = np.abs(np.fft.rfft(f * window))
        s = mag.sum()
        cen[i] = (freqs * mag).sum() / s if s > 0 else 0.0
    p95 = float(np.percentile(rms, 95))
    r = rms / p95 if p95 > 0 else rms
    out = []
    for i in range(n):
        if r[i] < R_CLOSED:
            out.append(0)
        elif r[i] < R_OPEN:
            out.append(1)
        elif cen[i] < C_ROUND:
            out.append(3)
        elif cen[i] < C_WIDE:
            out.append(2)
        else:
            out.append(4)
    return smooth(out)


def smooth(seq):
    """A shape held for a single frame strobes, which looks worse than being
    slightly wrong. Replace it with whichever neighbour it sits between."""
    if len(seq) < 3:
        return list(seq)
    out = list(seq)
    for i in range(1, len(out) - 1):
        if seq[i] != seq[i - 1] and seq[i] != seq[i + 1]:
            out[i] = seq[i - 1]
    return out


def build():
    with open(os.path.join(AUDIO, 'talk-lines.json'), encoding='utf-8') as f:
        placed = json.load(f)
    audio = {}
    for who, fname in FILES.items():
        audio[who] = voseg.load_wav(os.path.join(TALK, fname))

    # a speaker's file sits at a fixed offset, recoverable from any of his lines
    offs = {}
    import voicelay
    built = voicelay.build()
    m = built['_m']
    for who in FILES:
        if who == 'rajesh':
            continue
        offs[who] = m[who]['off']

    out = {}
    for l in placed['lines']:
        who = l['speaker']
        x, sr = audio[who]
        if who == 'rajesh':
            # head and tail have different offsets; pick by line number
            off = m['rajesh']['off_tail'] if l['n'] == 18 else m['rajesh']['off_head']
        else:
            off = offs[who]
        a = int(max(0.0, l['start'] - off) * sr)
        b = int(max(0.0, l['end'] - off) * sr)
        out[str(l['n'])] = shapes_for(x[a:b], sr)
    return out


def patch_page(data):
    if not os.path.exists(PAGE):
        print('reel-talk.html not present yet; skipped patching')
        return
    body = 'const MOUTHS = %s;' % json.dumps(data, separators=(',', ':'))
    src = open(PAGE, encoding='utf-8').read()
    a, b = '/* MOUTHS:BEGIN */', '/* MOUTHS:END */'
    i, j = src.index(a), src.index(b)
    open(PAGE, 'w', encoding='utf-8').write(src[:i + len(a)] + '\n' + body + '\n' + src[j:])
    print('patched MOUTHS into reel-talk.html')


if __name__ == '__main__':
    data = build()
    with open(os.path.join(AUDIO, 'talk-mouths.json'), 'w', encoding='utf-8') as f:
        json.dump(data, f, separators=(',', ':'))
    total = sum(len(v) for v in data.values())
    print('wrote audio/talk-mouths.json -- %d lines, %d frames' % (len(data), total))
    patch_page(data)
```

- [ ] **Step 4: Run the test**

```bash
cd /c/Wacrm/docs/marketing/video && python -I tests/t_mouths.py
```

Expected: `all mouths tests passed`. If the low/bright tone checks fail, adjust only `C_ROUND` and `C_WIDE` — the synthetic tones at 110 Hz and 900 Hz are deliberately far apart and must land in different buckets.

- [ ] **Step 5: Write the output**

```bash
cd /c/Wacrm/docs/marketing/video && python mouths.py
```

Expected: `wrote audio/talk-mouths.json -- 18 lines, <N> frames`.

- [ ] **Step 6: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 4 — mouths.py  ($(date '+%Y-%m-%d %H:%M'))"; echo '```'; python -I tests/t_mouths.py; python mouths.py; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 5: The three character rigs

**Files:**
- Create: `chars.js`

**Interfaces:**
- Consumes: nothing (pure browser JS, loaded by the page).
- Produces, on `window`:
  - `CHARS = {rajesh:{...}, mahesh:{...}, amit:{...}}` — per-character colours and features.
  - `MOUTH_D = [d0, d1, d2, d3, d4]` — five SVG path strings in a shared 40×24 mouth box.
  - `characterSVG(who) -> string` — the rig markup, with ids `${who}-mouth`, `${who}-brow-l`, `${who}-brow-r`, `${who}-lid-l`, `${who}-lid-r`, `${who}-head`, `${who}-shoulders`, `${who}-arm`.
  - `setMouth(who, idx)` — swaps the mouth path `d`.
  - `setBrow(who, mood)` — `'up' | 'flat' | 'down'`.
  - `blinkPhase(who, t) -> number` — 0 open, 1 fully shut; deterministic from a name-seeded sequence, 0.12 s blinks at 3–5 s intervals.
  - `breathe(t) -> number` — shoulder offset in px, ±1.5 on a 4 s cycle.

- [ ] **Step 1: Write the module**

Create `chars.js`:

```javascript
/* The three owners, drawn. Flat vector, brand palette, built so each man is
   identifiable in one second on a phone -- shots are 4-6 s and the viewer has
   to track who is talking without thinking about it.

   Rajesh and Amit share a voice (spec section 5), so these rigs are doing work
   the audio cannot: they are the only thing telling the viewer who speaks. */
(function (g) {
  const INK = '#0B0C16', CREAM = '#FBFAF6', VIOLET = '#7935E8';

  g.CHARS = {
    rajesh: { shirt: '#1E57FC', skin: '#E8B48A', hair: '#2B2B33',
              bg: '#15161F', beard: false, moustache: true, glasses: true,
              tie: null, lean: -4 },
    mahesh: { shirt: '#6B6F80', skin: '#D9A478', hair: '#23232B',
              bg: '#12131C', beard: true, moustache: true, glasses: false,
              tie: null, lean: 2 },
    amit:   { shirt: CREAM,     skin: '#EFBE95', hair: '#1F1F27',
              bg: '#171826', beard: false, moustache: false, glasses: false,
              tie: VIOLET, lean: 5 }
  };

  /* Five mouth shapes in a shared 40x24 box, centred on (20,12).
     0 closed  1 slightly open  2 wide "aa"  3 round "oo"  4 thin "ee" */
  g.MOUTH_D = [
    'M6 12 Q20 14 34 12 Q20 15 6 12 Z',
    'M7 11 Q20 17 33 11 Q20 15 7 11 Z',
    'M6 9  Q20 25 34 9  Q20 17 6 9  Z',
    'M13 12 Q20 3 27 12 Q20 21 13 12 Z',
    'M5 11 Q20 16 35 11 L35 13 Q20 15 5 13 Z'
  ];

  const BROW = {
    up:   { l: 'M4 10 Q12 4 20 8',  r: 'M0 8  Q8 4 16 10' },
    flat: { l: 'M4 9  Q12 8 20 9',  r: 'M0 9  Q8 8 16 9'  },
    down: { l: 'M4 6  Q12 11 20 12', r: 'M0 12 Q8 11 16 6' }
  };
  g.BROW_D = BROW;

  g.characterSVG = function (who) {
    const c = g.CHARS[who];
    const tie = c.tie
      ? `<path d="M150 196 L162 196 L158 250 L154 250 Z" fill="${c.tie}"/>` : '';
    const glasses = c.glasses
      ? `<g stroke="${INK}" stroke-width="3" fill="none" opacity=".85">
           <circle cx="128" cy="126" r="19"/><circle cx="184" cy="126" r="19"/>
           <path d="M147 126 L165 126"/></g>` : '';
    const moustache = c.moustache
      ? `<path d="M138 160 Q156 168 174 160 Q156 166 138 160 Z" fill="${c.hair}"/>` : '';
    const beard = c.beard
      ? `<path d="M110 140 Q110 205 156 212 Q202 205 202 140 Q202 190 156 196 Q110 190 110 140 Z"
           fill="${c.hair}" opacity=".92"/>` : '';
    return `
<svg id="${who}" class="chr" viewBox="0 0 312 340" width="312" height="340"
     xmlns="http://www.w3.org/2000/svg" aria-label="${who}">
  <rect x="0" y="0" width="312" height="340" fill="${c.bg}"/>
  <g id="${who}-shoulders">
    <path d="M28 340 Q28 250 156 244 Q284 250 284 340 Z" fill="${c.shirt}"/>
    ${tie}
  </g>
  <g id="${who}-head" transform="rotate(${c.lean} 156 150)">
    <ellipse cx="156" cy="150" rx="62" ry="72" fill="${c.skin}"/>
    <path d="M94 132 Q104 66 156 62 Q208 66 218 132 Q200 96 156 94 Q112 96 94 132 Z"
          fill="${c.hair}"/>
    ${beard}
    <g id="${who}-brow-l" transform="translate(112 104)">
      <path d="${BROW.flat.l}" stroke="${c.hair}" stroke-width="7"
            fill="none" stroke-linecap="round"/>
    </g>
    <g id="${who}-brow-r" transform="translate(172 104)">
      <path d="${BROW.flat.r}" stroke="${c.hair}" stroke-width="7"
            fill="none" stroke-linecap="round"/>
    </g>
    <ellipse cx="130" cy="128" rx="9" ry="10" fill="${INK}"/>
    <ellipse cx="182" cy="128" rx="9" ry="10" fill="${INK}"/>
    <rect id="${who}-lid-l" x="119" y="118" width="22" height="0" fill="${c.skin}"/>
    <rect id="${who}-lid-r" x="171" y="118" width="22" height="0" fill="${c.skin}"/>
    ${glasses}
    <path d="M156 132 Q150 150 158 154" stroke="${INK}" stroke-width="3"
          fill="none" opacity=".45"/>
    <g transform="translate(136 168)">
      <path id="${who}-mouth" d="${g.MOUTH_D[0]}" fill="#6B2230"/>
    </g>
  </g>
  <g id="${who}-arm" opacity="0"></g>
</svg>`;
  };

  g.setMouth = function (who, idx) {
    const el = document.getElementById(who + '-mouth');
    if (el) el.setAttribute('d', g.MOUTH_D[Math.max(0, Math.min(4, idx | 0))]);
  };

  g.setBrow = function (who, mood) {
    const m = BROW[mood] || BROW.flat;
    const l = document.querySelector('#' + who + '-brow-l path');
    const r = document.querySelector('#' + who + '-brow-r path');
    if (l) l.setAttribute('d', m.l);
    if (r) r.setAttribute('d', m.r);
  };

  /* Deterministic blinks: seeded from the name so every render is identical.
     Intervals of 3-5 s, each blink 0.12 s. */
  function seed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  const BLINKS = {};
  function blinkTimes(who) {
    if (BLINKS[who]) return BLINKS[who];
    let s = seed(who), t = 1.0 + (s % 1000) / 1000 * 2.0;
    const out = [];
    while (t < 80) {
      out.push(t);
      s = (Math.imul(s, 1103515245) + 12345) >>> 0;
      t += 3.0 + (s % 1000) / 1000 * 2.0;
    }
    return (BLINKS[who] = out);
  }
  g.blinkPhase = function (who, t) {
    const D = 0.12;
    for (const bt of blinkTimes(who)) {
      if (t >= bt && t <= bt + D) {
        const u = (t - bt) / D;
        return u < 0.5 ? u * 2 : (1 - u) * 2;   // shut and open again
      }
    }
    return 0;
  };

  g.breathe = function (t) { return Math.sin(t * Math.PI * 2 / 4.0) * 1.5; };
})(window);
```

- [ ] **Step 2: Write a check that all three rigs render and differ**

Run this inline check (it needs no page — it loads `chars.js` into a blank document):

```bash
cd /c/Wacrm/docs/marketing/video && node -e "
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { chromium } = require(path.join(ROOT, 'wacrm-web', 'node_modules', 'playwright'));
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  const p = await b.newPage();
  await p.setContent('<body style=background:#000></body>');
  await p.addScriptTag({ path: 'chars.js' });
  const r = await p.evaluate(() => {
    document.body.innerHTML = ['rajesh','mahesh','amit'].map(characterSVG).join('');
    const out = { ids: [], mouths: [], shirts: [], brows: [] };
    for (const who of ['rajesh','mahesh','amit']) {
      out.ids.push(!!document.getElementById(who));
      setMouth(who, 2);
      out.mouths.push(document.getElementById(who + '-mouth').getAttribute('d') === MOUTH_D[2]);
      setBrow(who, 'down');
      out.brows.push(document.querySelector('#' + who + '-brow-l path').getAttribute('d') === BROW_D.down.l);
      out.shirts.push(CHARS[who].shirt);
    }
    out.blink = [blinkPhase('rajesh', 0), Math.max(...Array.from({length:800},(_,i)=>blinkPhase('rajesh', i*0.1)))];
    out.distinctShirts = new Set(out.shirts).size;
    out.breathe = [breathe(0).toFixed(2), breathe(1).toFixed(2)];
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  if (!r.ids.every(Boolean)) throw new Error('a rig failed to render');
  if (!r.mouths.every(Boolean)) throw new Error('setMouth did not take');
  if (!r.brows.every(Boolean)) throw new Error('setBrow did not take');
  if (r.distinctShirts !== 3) throw new Error('shirts are not three distinct colours');
  if (r.blink[0] !== 0) throw new Error('blink should be open at t=0');
  if (r.blink[1] < 0.9) throw new Error('blink never reaches shut');
  console.log('chars.js OK');
  await b.close();
})();
"
```

Expected: `chars.js OK`.

- [ ] **Step 3: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 5 — chars.js  ($(date '+%Y-%m-%d %H:%M'))"; echo 'Three rigs render; setMouth/setBrow/blinkPhase/breathe verified in Chrome.'; } >> TALK-BUILD-LOG.md
```

---

## Task 6: The page skeleton and clock

**Files:**
- Create: `reel-talk.html`

**Interfaces:**
- Consumes: `chars.js`, and the `LINES`/`DUR`/`MOUTHS` blocks written by `voicelay.py` and `mouths.py`.
- Produces, on `window`: `apply(t)` — puts the whole page at absolute time `t`; `DUR`; `LINES`; `MOUTHS`; `SCENES`; `buildScene(row)`.

- [ ] **Step 1: Create the page**

Create `reel-talk.html`:

```html
<!doctype html>
<html lang="hi">
<head>
<meta charset="utf-8">
<title>OZZO Dialogue Reel</title>
<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@500;700&display=swap" rel="stylesheet">
<style>
  :root{
    --ink:#0B0C16; --cream:#FBFAF6; --violet:#7935E8; --violet2:#A556ED;
    --blue:#1E57FC; --cyan:#00CFFD; --muted:#6B6F80;
  }
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{background:#000;overflow:hidden}
  #stage{position:relative;width:1080px;height:1920px;background:var(--ink);
         overflow:hidden;transform-origin:top left}
  .layer{position:absolute;inset:0}
  .chr{position:absolute;opacity:0}
  #cap{position:absolute;left:60px;right:60px;bottom:420px;text-align:center;
       font-family:'Noto Sans Devanagari',sans-serif;font-weight:700;
       font-size:56px;line-height:1.45;opacity:0;
       text-shadow:0 4px 24px rgba(0,0,0,.85)}
  #chip{position:absolute;left:50%;transform:translateX(-50%);bottom:700px;
        font-family:'Noto Sans Devanagari',sans-serif;font-weight:700;
        font-size:34px;letter-spacing:.04em;padding:10px 26px;border-radius:999px;
        background:rgba(11,12,22,.78);opacity:0}
  #wash{position:absolute;inset:0;background:var(--ink);opacity:0;z-index:40}
</style>
</head>
<body>
<div id="stage">
  <div class="layer" id="scenes"></div>
  <div class="layer" id="people"></div>
  <div id="chip"></div>
  <div id="cap"></div>
  <div id="wash"></div>
</div>

<script src="chars.js"></script>
<script src="scenes.js"></script>

<script>
/* LINES:BEGIN */
const LINES = [];
const DUR = 66.0;
/* LINES:END */

/* MOUTHS:BEGIN */
const MOUTHS = {};
/* MOUTHS:END */
</script>

<script>
/* =====================================================================
   TIMELINE ENGINE. Every animation is a PAUSED Web Animation whose delay
   is its absolute start time; apply(t) writes currentTime to all of them.
   Scrubbing is therefore exact and a recording cannot drift.

   fill:'both' holds the FIRST keyframe BACKWARDS in time, so every element
   must start at o:0 or it is visible from t=0.
   ===================================================================== */
const FPS = 30;
const EASE = 'cubic-bezier(.22,1,.36,1)';
const anims = [], ticks = [];
const $ = id => document.getElementById(id);
const CAPTION_COLOR = { rajesh:'var(--cream)', mahesh:'var(--violet2)', amit:'var(--cyan)' };
const CHIP_TEXT = { rajesh:'राजेश', mahesh:'महेश', amit:'अमित' };

function tl(el, frames){
  if(!el){ console.warn('tl: missing element'); return; }
  const t0 = frames[0].at, t1 = frames[frames.length-1].at;
  const dur = Math.max(t1 - t0, 0.001);
  const kf = frames.map(f => {
    const o = {offset: Math.min(1, Math.max(0, (f.at - t0) / dur))};
    if ('o'  in f) o.opacity   = f.o;          // 'o' is shorthand; WAAPI ignores it raw
    if ('tr' in f) o.transform = f.tr;
    if ('fi' in f) o.filter    = f.fi;
    return o;
  });
  const a = el.animate(kf, {duration: dur*1000, delay: t0*1000,
                            fill:'both', easing: f0ease(frames)});
  a.pause();
  anims.push(a);
  return a;
}
function f0ease(frames){ return frames.ease || EASE; }

/* Mount the three rigs once. */
$('people').innerHTML = ['rajesh','mahesh','amit'].map(characterSVG).join('');

/* Scenes are data, not code -- one row per spoken line. buildScene puts the
   cutaway and the framing on the timeline for that line. */
const SCENES = LINES.map(l => Object.assign({}, l));

function buildScene(row){
  const who = row.speaker;
  const el = $(who);
  const a = row.start, b = row.end;
  /* The speaker is on screen for his whole line, and arrives 0.45 s early at a
     handover so the viewer knows who is about to talk. Required by spec 5:
     Rajesh and Amit share a voice, so the face is the only cue. */
  const lead = 0.45;
  tl(el, [{at: Math.max(0, a-lead), o:0, tr:'translate(0px,14px)'},
          {at: a-lead+0.30,          o:1, tr:'translate(0px,0px)'},
          {at: b+0.25,               o:1, tr:'translate(0px,0px)'},
          {at: b+0.45,               o:0, tr:'translate(0px,-10px)'}]);
  ticks.push(t => {
    if (t < a-lead || t > b+0.45) return;
    const head = document.getElementById(who+'-head');
    const sh   = document.getElementById(who+'-shoulders');
    const lidL = document.getElementById(who+'-lid-l');
    const lidR = document.getElementById(who+'-lid-r');
    /* mouth from the measured audio */
    const seq = MOUTHS[String(row.n)] || [];
    const fi = Math.floor((t - a) * FPS);
    setMouth(who, (t >= a && t <= b && fi >= 0 && fi < seq.length) ? seq[fi] : 0);
    /* blink, breathing, and a slow drift so no frame is ever frozen */
    const bp = blinkPhase(who, t) * 20;
    if (lidL) lidL.setAttribute('height', bp.toFixed(2));
    if (lidR) lidR.setAttribute('height', bp.toFixed(2));
    if (sh) sh.setAttribute('transform', `translate(0 ${(-breathe(t)).toFixed(2)})`);
    if (head){
      const lean = CHARS[who].lean + Math.sin(t*0.7 + who.length)*1.2;
      head.setAttribute('transform', `rotate(${lean.toFixed(2)} 156 150)`);
    }
  });
  setBrow(who, row.brow);
}

/* Captions: colour-coded per speaker, name chip on the first line of each. */
function buildCaptions(){
  LINES.forEach(l => {
    ticks.push(t => {
      if (t < l.start - 0.12 || t > l.end + 0.18) return;
      const cap = $('cap');
      cap.textContent = l.hi || '';
      cap.style.color = CAPTION_COLOR[l.speaker];
    });
    tl($('cap'), [{at: l.start-0.12, o:0}, {at: l.start+0.06, o:1},
                  {at: l.end+0.10,   o:1}, {at: l.end+0.18,   o:0}]);
    if (l.chip){
      ticks.push(t => {
        if (t < l.start - 0.3 || t > l.start + 1.6) return;
        const c = $('chip');
        c.textContent = CHIP_TEXT[l.speaker];
        c.style.color = CAPTION_COLOR[l.speaker];
      });
      tl($('chip'), [{at: l.start-0.30, o:0}, {at: l.start-0.05, o:1},
                     {at: l.start+1.30, o:1}, {at: l.start+1.60, o:0}]);
    }
  });
}

function build(){
  SCENES.forEach(buildScene);
  buildCaptions();
  if (window.buildSceneArt) window.buildSceneArt(SCENES, tl, ticks);
}

function apply(t){
  const ms = Math.max(0, Math.min(DUR, t)) * 1000;
  for (const a of anims){ try { a.currentTime = ms; } catch(e){} }
  for (const f of ticks) f(t / 1);
}
window.apply = apply;
window.LINES = LINES; window.MOUTHS = MOUTHS; window.DUR = DUR;
window.SCENES = SCENES; window.buildScene = buildScene;

build();
apply(0);

/* Fit the 1080x1920 stage into whatever window is showing it. */
function fit(){
  const s = Math.min(innerWidth/1080, innerHeight/1920);
  $('stage').style.transform = `scale(${s})`;
}
addEventListener('resize', fit); fit();

/* Local playback for eyeballing; the renderer never uses it. */
let playing = false, t0 = 0, base = 0;
addEventListener('keydown', e => {
  if (e.code === 'Space'){
    e.preventDefault();
    playing = !playing;
    t0 = performance.now(); 
    if (!playing) base = Math.min(DUR, base);
    if (playing) requestAnimationFrame(loop);
  }
});
function loop(now){
  if (!playing) return;
  const t = base + (now - t0)/1000;
  if (t >= DUR){ base = 0; playing = false; apply(DUR); return; }
  apply(t);
  requestAnimationFrame(loop);
}
</script>
</body>
</html>
```

- [ ] **Step 2: Create a stub `scenes.js` so the page loads**

The real scene art lands in Task 7. A stub keeps this task independently testable:

```bash
cd /c/Wacrm/docs/marketing/video && cat > scenes.js <<'EOF'
/* Drawn environments for the reel -- see spec section 7. Filled in Task 7. */
(function (g) {
  g.SCENE_ART = {};
  g.buildSceneArt = function (/* rows, tl, ticks */) { /* Task 7 */ };
})(window);
EOF
echo stub written
```

Expected: `stub written`.

- [ ] **Step 3: Patch the real line times and mouth data into the page**

```bash
cd /c/Wacrm/docs/marketing/video && python voicelay.py && python mouths.py && grep -c "LINES:BEGIN\|MOUTHS:BEGIN" reel-talk.html
```

Expected: both scripts report `patched …`, and `grep -c` prints `2`.

- [ ] **Step 4: Start the preview server and verify the page runs**

Start the server with the `video-preview` configuration from `C:\Wacrm\.claude\launch.json` (serves the repo root on port 4310). Then:

```bash
cd /c/Wacrm/docs/marketing/video && node -e "
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { chromium } = require(path.join(ROOT, 'wacrm-web', 'node_modules', 'playwright'));
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', e => errs.push('PAGE ERROR: ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text()); });
  await p.goto('http://localhost:4310/docs/marketing/video/reel-talk.html', { waitUntil: 'networkidle' });
  const info = await p.evaluate(() => ({
    hasApply: typeof apply === 'function',
    dur: DUR, lines: LINES.length,
    mouthLines: Object.keys(MOUTHS).length,
    rigs: ['rajesh','mahesh','amit'].map(w => !!document.getElementById(w)),
    stage: (() => { const r = document.getElementById('stage').getBoundingClientRect();
                    return [Math.round(r.width), Math.round(r.height)]; })()
  }));
  console.log(JSON.stringify(info));
  // apply(t) must not throw anywhere on the timeline
  for (let t = 0; t <= info.dur; t += 0.5) await p.evaluate(x => apply(x), t);
  if (errs.length) { console.error(errs.join('\n')); throw new Error(errs.length + ' page error(s)'); }
  if (!info.hasApply) throw new Error('apply() missing');
  if (info.lines !== 18) throw new Error('expected 18 lines, got ' + info.lines);
  if (info.mouthLines !== 18) throw new Error('expected 18 mouth tracks, got ' + info.mouthLines);
  if (!info.rigs.every(Boolean)) throw new Error('a character rig is missing');
  console.log('page skeleton OK');
  await b.close();
})();
"
```

Expected: `page skeleton OK`, and `dur` matching the figure `voicelay.py` reported.

- [ ] **Step 5: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 6 — reel-talk.html skeleton  ($(date '+%Y-%m-%d %H:%M'))"; echo 'apply(t) walks the whole timeline with no page errors; 18 lines, 18 mouth tracks, 3 rigs.'; } >> TALK-BUILD-LOG.md
```

---

## Task 7: The cutaways — drawn environments, product screens, end card

This is where §7 is honoured: no talking head holds the screen longer than 4 s, and the split lands between 40% and 55% faces.

**Files:**
- Modify: `talkdata.py` (correct the `SCREEN:` basenames to real files)
- Create: `scenes.js` (replacing the Task 6 stub)

**Interfaces:**
- Consumes: `tl`, `ticks` and the rows passed in by the page's `build()`.
- Produces, on `window`: `SCENE_ART` — a map from cutaway key to a function returning markup; `buildSceneArt(rows, tl, ticks)`; `MAP_SVG(withRoute)`.

- [ ] **Step 1: Find the real screenshot filenames and correct `talkdata.py`**

`talkdata.py` currently carries placeholder-shaped keys (`SCREEN:visits`, `SCREEN:order`, …). The real basenames must come from the library, not from guessing:

```bash
cd /c/Wacrm/docs/marketing/screenshots && cat INDEX.md | head -70 && echo "=== files ===" && ls prepared
```

Pick one screenshot for each of lines 12–17: a visits list, a visit duration view, an order screen, a payment/collection screen, a beat plan or lead-discovery screen, and a daily report. **Do not use** `web-dashboard-full`, `web-settings`, or `app-reports`. Then edit `talkdata.py` so each `cutaway` value is `SCREEN:<real-basename>` with no extension, and re-run the Task 2 consistency check:

```bash
cd /c/Wacrm/docs/marketing/video && python -c "
import os, talkdata as T
base = os.path.join('..', 'screenshots', 'prepared')
missing = []
for l in T.LINES:
    c = l['cutaway']
    if c.startswith('SCREEN:'):
        p = os.path.join(base, c.split(':',1)[1] + '.png')
        if not os.path.exists(p):
            missing.append((l['n'], c))
bad = [n for n, c in missing]
assert not missing, 'missing screenshots for lines %s' % bad
banned = {'web-dashboard-full','web-settings','app-reports'}
used = {l['cutaway'].split(':',1)[1] for l in T.LINES if l['cutaway'].startswith('SCREEN:')}
assert not (used & banned), 'banned screenshot used: %s' % (used & banned)
print('all SCREEN: cutaways resolve to real files:', sorted(used))
"
```

Expected: a list of six real basenames and no assertion error.

- [ ] **Step 2: Write `scenes.js`**

Replace the stub. The map geometry is shared on purpose: line 02's empty map and line 11's routed map are the same drawing with one difference, which is the whole pitch in two pictures.

```javascript
/* The cutaways of spec section 7. Three sources, in order of licence safety:
   our own product screenshots, our own drawn environments, and (not used here)
   AI photo stills. Nothing on screen is anyone else's.

   Faces cannot carry this reel alone -- the founder's note, 2026-10-12 -- and
   they must not, because Rajesh and Amit share a voice and the product screens
   are what make Amit's claims land. */
(function (g) {
  const INK = '#0B0C16', CREAM = '#FBFAF6', VIOLET = '#7935E8',
        VIOLET2 = '#A556ED', BLUE = '#1E57FC', CYAN = '#00CFFD', MUTED = '#6B6F80';

  /* One map, drawn once. withRoute=false is line 02 ("no idea where he went"),
     withRoute=true is line 11 ("now I know"). Same frame, one difference. */
  g.MAP_SVG = function (withRoute) {
    const roads = [
      'M0 300 H1080', 'M0 620 H1080', 'M0 940 H1080', 'M0 1260 H1080',
      'M180 0 V1560', 'M520 0 V1560', 'M860 0 V1560'
    ].map(d => `<path d="${d}" stroke="#1C1E2B" stroke-width="10" fill="none"/>`).join('');
    const route = withRoute ? `
      <path d="M200 1180 L420 980 L430 640 L700 600 L760 330"
            stroke="${CYAN}" stroke-width="12" fill="none" stroke-linecap="round"
            stroke-dasharray="1400" stroke-dashoffset="1400" id="routeline"/>
      ${[[200,1180],[420,980],[430,640],[700,600],[760,330]].map(
          ([x, y], i) => `<circle cx="${x}" cy="${y}" r="16" fill="${CYAN}"
            opacity=".95"/><text x="${x+26}" y="${y+8}" fill="${CREAM}"
            font-size="30" font-family="sans-serif">${i + 1}</text>`).join('')}` : `
      <text x="540" y="800" fill="${MUTED}" font-size="46" text-anchor="middle"
            font-family="sans-serif">?</text>`;
    return `<svg viewBox="0 0 1080 1560" width="1080" height="1560">
      <rect width="1080" height="1560" fill="#101220"/>${roads}${route}</svg>`;
  };

  g.SCENE_ART = {
    'bike-highway': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#121420"/>
        <path d="M0 1080 H1080" stroke="#20222F" stroke-width="180" fill="none"/>
        <g id="lane">${[0,1,2,3,4,5].map(i =>
          `<rect x="${i*220-60}" y="1070" width="110" height="14" fill="${MUTED}" opacity=".55"/>`
        ).join('')}</g>
        <g id="rider" transform="translate(420 940)">
          <ellipse cx="60" cy="150" rx="46" ry="12" fill="#000" opacity=".45"/>
          <circle cx="16" cy="118" r="30" fill="#191B27" stroke="${MUTED}" stroke-width="6"/>
          <circle cx="108" cy="118" r="30" fill="#191B27" stroke="${MUTED}" stroke-width="6"/>
          <path d="M16 118 L52 86 L96 92 L108 118" stroke="${BLUE}" stroke-width="10" fill="none"/>
          <circle cx="62" cy="52" r="22" fill="#E8B48A"/>
          <path d="M40 52 Q62 24 84 52 Z" fill="${INK}"/>
          <path d="M52 76 L74 76 L82 104 L46 104 Z" fill="${BLUE}"/>
          <rect x="76" y="70" width="34" height="26" rx="5" fill="${VIOLET}"/>
        </g>
      </svg>`,

    'shopfronts': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#111320"/>
        <g id="fronts">${[0,1,2].map(i => `
          <g transform="translate(${60 + i*330} 520)">
            <rect width="280" height="420" rx="10" fill="#1A1C2A"/>
            <rect x="20" y="70" width="240" height="26" rx="6" fill="${i===2?VIOLET2:MUTED}" opacity=".8"/>
            <rect x="20" y="150" width="240" height="210" rx="8" fill="#0E1018"/>
            <rect x="110" y="360" width="60" height="60" fill="#0B0C16"/>
          </g>`).join('')}</g>
      </svg>`,

    'whatsapp-claim': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#0C1A14"/>
        <g transform="translate(90 560)">
          <rect width="900" height="300" rx="26" fill="#14241C"/>
          <circle cx="76" cy="76" r="34" fill="#1F3A2C"/>
          <text x="134" y="70" fill="#8FD3B0" font-size="34" font-family="sans-serif">Salesman</text>
          <text x="134" y="150" fill="${CREAM}" font-size="44"
                font-family="'Noto Sans Devanagari',sans-serif">सर, आज 20 डीलर को मिला</text>
          <text x="790" y="250" fill="#6F9A84" font-size="30" font-family="sans-serif">7:42 PM</text>
        </g>
      </svg>`,

    'excel-blank': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#0F111B"/>
        <g opacity=".85">${Array.from({length: 11}, (_, r) =>
          Array.from({length: 6}, (_, c) =>
            `<rect x="${70 + c*155}" y="${440 + r*62}" width="153" height="60"
              fill="${r===0?'#1C2030':'#13151F'}" stroke="#242838" stroke-width="2"/>`
          ).join('')).join('')}</g>
        <text x="540" y="1190" fill="${MUTED}" font-size="40" text-anchor="middle"
              font-family="sans-serif">Excel</text>
      </svg>`,

    'flat-sales-line': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#101220"/>
        <path d="M120 1160 H980" stroke="#242838" stroke-width="4"/>
        <path d="M120 1160 V500" stroke="#242838" stroke-width="4"/>
        <path id="flatline" d="M140 900 L320 886 L500 902 L680 884 L960 898"
              stroke="${MUTED}" stroke-width="12" fill="none" stroke-linecap="round"/>
        <path d="M140 900 L960 560" stroke="${VIOLET2}" stroke-width="8"
              stroke-dasharray="18 16" fill="none" opacity=".5"/>
      </svg>`,

    'phone-ozzo': () => `
      <svg viewBox="0 0 1080 1560" width="1080" height="1560">
        <rect width="1080" height="1560" fill="#0D0F1A"/>
        <g transform="translate(330 400)">
          <rect width="420" height="820" rx="54" fill="#14161F" stroke="#2A3448" stroke-width="6"/>
          <rect x="24" y="30" width="372" height="760" rx="36" fill="#0B0C16"/>
          <circle cx="210" cy="400" r="86" fill="${VIOLET}" opacity=".16"/>
          <text x="210" y="418" fill="${CREAM}" font-size="60" text-anchor="middle"
                font-family="sans-serif" font-weight="700">OZZO</text>
        </g>
      </svg>`,

    'empty-map': () => g.MAP_SVG(false),
    'route-map': () => g.MAP_SVG(true)
  };

  /* A product screenshot, zoomed so it is readable on a phone, with Amit held
     in the lower corner. Required by spec 5: no dialogue without its speaker
     on screen, because the voice cannot tell Rajesh and Amit apart. */
  function screenShot(name) {
    return `<div class="pan" style="position:absolute;inset:0;overflow:hidden">
      <img src="../screenshots/prepared/${name}.png" alt=""
           style="position:absolute;left:50%;top:48%;width:1480px;
                  transform:translate(-50%,-50%) scale(1.18);
                  filter:brightness(1.14) contrast(1.07)">
    </div>`;
  }

  g.buildSceneArt = function (rows, tl, ticks) {
    const host = document.getElementById('scenes');
    rows.forEach(row => {
      const key = row.cutaway;
      if (!key) return;                       // a held face, by design
      const wrap = document.createElement('div');
      wrap.className = 'layer';
      wrap.id = 'sc' + row.n;
      wrap.style.opacity = '0';
      wrap.innerHTML = key.startsWith('SCREEN:')
        ? screenShot(key.split(':', 1 + 1)[1])
        : (g.SCENE_ART[key] ? g.SCENE_ART[key]() : '');
      host.appendChild(wrap);

      /* The cutaway takes the second half of the line, so the speaker's face
         lands first and the screen pays it off. */
      const a = row.start + (row.end - row.start) * 0.42;
      const b = row.end + 0.20;
      tl(wrap, [{at: a - 0.22, o: 0, tr: 'scale(1.04)'},
                {at: a + 0.10, o: 1, tr: 'scale(1.00)'},
                {at: b - 0.10, o: 1, tr: 'scale(1.015)'},
                {at: b + 0.18, o: 0, tr: 'scale(1.03)'}]);

      /* Continuous drift so no 2-second window is ever frozen. */
      ticks.push(t => {
        if (t < a - 0.3 || t > b + 0.3) return;
        const inner = wrap.firstElementChild;
        if (inner) inner.style.transform =
          `translate(${(Math.sin(t * 0.33) * 9).toFixed(2)}px,${(Math.cos(t * 0.26) * 7).toFixed(2)}px)`;
      });

      /* The routed map draws itself on, which is the single most important
         picture in the reel. */
      if (key === 'route-map') {
        ticks.push(t => {
          const line = wrap.querySelector('#routeline');
          if (!line) return;
          const u = Math.max(0, Math.min(1, (t - a) / Math.max(0.2, (b - a) * 0.7)));
          line.setAttribute('stroke-dashoffset', String(1400 * (1 - u)));
        });
      }

      /* Amit stays visible through the product run. */
      if (key.startsWith('SCREEN:') || key === 'route-map') {
        const el = document.getElementById(row.speaker);
        if (el) {
          el.style.left = '52px';
          el.style.bottom = '150px';
          el.style.width = '312px';
          el.style.zIndex = '30';
        }
      }
    });

    /* End card: logo, one line, and the search pill. No link -- a pill sends
       people to search, which is what both competitor videos that actually got
       views did, and it costs nothing. */
    const last = rows[rows.length - 1];
    const ec = document.createElement('div');
    ec.className = 'layer';
    ec.id = 'endcard';
    ec.style.opacity = '0';
    ec.style.zIndex = '35';
    ec.innerHTML = `
      <div style="position:absolute;inset:0;background:${INK};display:flex;
                  flex-direction:column;align-items:center;justify-content:center;gap:46px">
        <img src="../../../wacrm-web/public/brand/logo-dark.png" alt=""
             style="width:620px;image-rendering:auto">
        <div style="color:${CREAM};font-size:44px;font-family:sans-serif;opacity:.92">
          Field sales app for distributors</div>
        <div style="color:${CYAN};font-size:40px;font-family:sans-serif;
                    border:3px solid ${CYAN};border-radius:999px;padding:18px 44px">
          Search "field sales tracking app"</div>
      </div>`;
    document.getElementById('stage').appendChild(ec);
    const ea = last.end + 0.35;
    tl(ec, [{at: ea - 0.25, o: 0}, {at: ea + 0.25, o: 1},
            {at: DUR - 0.30, o: 1}, {at: DUR - 0.02, o: 0}]);
  };
})(window);
```

- [ ] **Step 3: Add the empty map to line 02**

§7 calls for shop fronts *then* a map with no route. `talkdata.py` gives one cutaway per line, so line 02 shows `shopfronts` and the empty map belongs to the same beat. Add a second row by giving line 02 a compound cutaway — edit `talkdata.py` so line 2's `cutaway` is `'shopfronts+empty-map'`, then teach `buildSceneArt` to split on `+` and show the parts in sequence across the line:

```javascript
      /* inside buildSceneArt, replacing wrap.innerHTML = ... */
      const parts = key.split('+');
      wrap.innerHTML = parts.map((k, i) => {
        const inner = k.startsWith('SCREEN:')
          ? screenShot(k.split(':', 2)[1])
          : (g.SCENE_ART[k] ? g.SCENE_ART[k]() : '');
        return `<div class="part" data-i="${i}" style="position:absolute;inset:0;opacity:${i ? 0 : 1}">${inner}</div>`;
      }).join('');
```

and, after the wrapper's own `tl(...)`, cross-fade the parts:

```javascript
      if (parts.length > 1) {
        const each = (b - a) / parts.length;
        wrap.querySelectorAll('.part').forEach((pEl, i) => {
          const pa = a + each * i;
          tl(pEl, [{at: pa - 0.12, o: 0}, {at: pa + 0.12, o: 1},
                   {at: pa + each - 0.12, o: 1}, {at: pa + each + 0.10, o: 0}]);
        });
      }
```

- [ ] **Step 4: Verify every cutaway renders and every image loads**

```bash
cd /c/Wacrm/docs/marketing/video && node -e "
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { chromium } = require(path.join(ROOT, 'wacrm-web', 'node_modules', 'playwright'));
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  const p = await b.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const errs = [];
  p.on('pageerror', e => errs.push('PAGE ERROR: ' + e.message));
  await p.goto('http://localhost:4310/docs/marketing/video/reel-talk.html', { waitUntil: 'networkidle' });
  const r = await p.evaluate(() => {
    const wrapped = LINES.filter(l => l.cutaway).map(l => !!document.getElementById('sc' + l.n));
    const imgs = Array.from(document.images).map(i => ({ src: i.src.split('/').pop(), ok: i.naturalWidth > 0 }));
    return { expected: LINES.filter(l => l.cutaway).length,
             built: wrapped.filter(Boolean).length,
             endcard: !!document.getElementById('endcard'),
             broken: imgs.filter(i => !i.ok).map(i => i.src),
             total: imgs.length };
  });
  console.log(JSON.stringify(r, null, 1));
  if (errs.length) { console.error(errs.join('\n')); throw new Error('page errors'); }
  if (r.built !== r.expected) throw new Error('cutaway layers: ' + r.built + '/' + r.expected);
  if (!r.endcard) throw new Error('end card missing');
  if (r.broken.length) throw new Error('broken images: ' + r.broken.join(', '));
  console.log('scenes.js OK -- ' + r.total + ' images, all loaded');
  await b.close();
})();
"
```

Expected: `scenes.js OK -- <N> images, all loaded`, with `broken: []`.

- [ ] **Step 5: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 7 — scenes.js  ($(date '+%Y-%m-%d %H:%M'))"; echo 'All cutaway layers built, end card present, every image loads. Screenshot basenames verified against screenshots/prepared.'; } >> TALK-BUILD-LOG.md
```

---

## Task 8: The verification sweep

Everything the spec promises becomes a check that fails the build. Written before the first render, so Act 1 is judged by it rather than by eye.

**Files:**
- Create: `reel-talk-check.js`

**Interfaces:**
- Consumes: the page's `apply`, `DUR`, `LINES`, `MOUTHS`, `CHARS`.
- Produces: exit code 0 when clean, 1 with a numbered problem list otherwise. `node reel-talk-check.js [fromSeconds] [toSeconds]` limits the sweep, so Act 1 can be checked on its own.

- [ ] **Step 1: Write the checker**

```javascript
/**
 * Verify reel-talk.html by measuring the DOM, not by looking at it. The
 * desktop browser pane freezes requestAnimationFrame in the background, so
 * screenshots from there come back stale.
 *
 *   node reel-talk-check.js            whole timeline
 *   node reel-talk-check.js 0 14.5     Act 1 only
 *
 * Needs the video-preview server on :4310.
 */
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { chromium } = require(path.join(ROOT, 'wacrm-web', 'node_modules', 'playwright'));

const URL = 'http://localhost:4310/docs/marketing/video/reel-talk.html';
const STEP = 0.1;
const FROM = Number(process.argv[2] || 0);
const TO = process.argv[3] ? Number(process.argv[3]) : null;

/* What each platform's own UI covers on a 1080x1920 reel. Media may overlap
   these; words may not. Measured on TEXT INK, not element boxes -- box-based
   checking on the first reel reported 23 problems where 3 were real. */
const ZONES = [
  { name: 'top UI',      x0: 0,   y0: 0,    x1: 1080, y1: 180 },
  { name: 'caption/btn', x0: 0,   y0: 1500, x1: 1080, y1: 1920 },
  { name: 'action rail', x0: 940, y0: 900,  x1: 1080, y1: 1500 }
];

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const problems = [];
  page.on('pageerror', e => problems.push('PAGE ERROR: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') problems.push('CONSOLE: ' + m.text()); });

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => { document.getElementById('stage').style.transform = 'none'; });

  const dur = await page.evaluate(() => DUR);
  const to = TO === null ? dur : TO;

  // assets
  const broken = await page.evaluate(() =>
    Array.from(document.images).filter(i => !i.naturalWidth).map(i => i.src));
  broken.forEach(s => problems.push('asset failed to load: ' + s));

  // mouth data range
  const badMouth = await page.evaluate(() => {
    const out = [];
    for (const [n, seq] of Object.entries(MOUTHS)) {
      if (!seq.length) out.push('line ' + n + ' has no mouth frames');
      for (const s of seq) if (!(s >= 0 && s <= 4)) { out.push('line ' + n + ' shape ' + s); break; }
    }
    return out;
  });
  badMouth.forEach(s => problems.push('mouth data: ' + s));

  const samples = [];
  for (let t = FROM; t <= to + 1e-9; t += STEP) {
    const s = await page.evaluate(t => {
      apply(t);
      const stage = document.getElementById('stage').getBoundingClientRect();
      const vis = [];
      const walk = el => {
        for (const c of el.children) {
          const st = getComputedStyle(c);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          const op = parseFloat(st.opacity);
          if (!(op > 0.02)) continue;
          const r = c.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) vis.push({ id: c.id, cls: c.className, op, r: [r.left, r.top, r.right, r.bottom] });
          walk(c);
        }
      };
      walk(document.getElementById('stage'));

      /* text INK rectangles, not element boxes */
      const ink = [];
      const tw = document.createTreeWalker(document.getElementById('stage'), NodeFilter.SHOW_TEXT);
      let node;
      while ((node = tw.nextNode())) {
        if (!node.nodeValue.trim()) continue;
        const pe = node.parentElement;
        if (!pe || !(parseFloat(getComputedStyle(pe).opacity) > 0.02)) continue;
        let anc = pe, hidden = false;
        while (anc && anc.id !== 'stage') {
          if (!(parseFloat(getComputedStyle(anc).opacity) > 0.02)) { hidden = true; break; }
          anc = anc.parentElement;
        }
        if (hidden) continue;
        const rg = document.createRange();
        rg.selectNodeContents(node);
        for (const r of rg.getClientRects()) if (r.width > 1 && r.height > 1) ink.push([r.left, r.top, r.right, r.bottom]);
      }

      /* who is on screen, and is a cutaway showing */
      const faceOn = {};
      for (const who of Object.keys(CHARS)) {
        const el = document.getElementById(who);
        faceOn[who] = el ? parseFloat(getComputedStyle(el).opacity) > 0.25 : false;
      }
      const cutOn = Array.from(document.querySelectorAll('#scenes > .layer'))
        .some(l => parseFloat(getComputedStyle(l).opacity) > 0.25);
      const endOn = (() => {
        const e = document.getElementById('endcard');
        return e ? parseFloat(getComputedStyle(e).opacity) > 0.25 : false;
      })();

      const cap = document.getElementById('cap');
      const capOn = parseFloat(getComputedStyle(cap).opacity) > 0.2;

      /* a cheap signature of motion */
      const sig = vis.map(v => v.id + ':' + v.r.map(n => Math.round(n)).join(',')).join('|')
        + '#' + Object.keys(CHARS).map(w => {
            const m = document.getElementById(w + '-mouth');
            return m ? m.getAttribute('d').length : 0;
          }).join(',');

      return { stage: [stage.left, stage.top, stage.right, stage.bottom],
               n: vis.length, ink, faceOn, cutOn, endOn, capOn,
               capColor: getComputedStyle(cap).color, sig };
    }, t);
    samples.push({ t: +t.toFixed(2), ...s });
  }

  const lines = await page.evaluate(() => LINES);
  const colorOf = await page.evaluate(() => {
    const probe = document.createElement('div');
    document.body.appendChild(probe);
    const out = {};
    for (const [who, v] of Object.entries(
         { rajesh: 'var(--cream)', mahesh: 'var(--violet2)', amit: 'var(--cyan)' })) {
      probe.style.color = v;
      out[who] = getComputedStyle(probe).color;
    }
    probe.remove();
    return out;
  });

  // empty moments
  let runEmpty = 0;
  for (const s of samples) {
    runEmpty = s.n === 0 ? runEmpty + STEP : 0;
    if (runEmpty > 0.25) { problems.push(`empty screen at ${s.t}s (${runEmpty.toFixed(1)}s run)`); runEmpty = 0; }
  }

  // off-stage and text under platform UI
  for (const s of samples) {
    for (const r of s.ink) {
      if (r[0] < s.stage[0] - 1 || r[2] > s.stage[2] + 1 || r[1] < s.stage[1] - 1 || r[3] > s.stage[3] + 1)
        problems.push(`text off-stage at ${s.t}s`);
      for (const z of ZONES) {
        const zx0 = s.stage[0] + z.x0, zy0 = s.stage[1] + z.y0;
        const zx1 = s.stage[0] + z.x1, zy1 = s.stage[1] + z.y1;
        if (r[0] < zx1 && r[2] > zx0 && r[1] < zy1 && r[3] > zy0)
          problems.push(`text under ${z.name} at ${s.t}s`);
      }
    }
  }

  // frozen windows
  for (let i = 0; i + 20 < samples.length; i++) {
    const win = samples.slice(i, i + 21);
    if (win.every(s => s.sig === win[0].sig))
      problems.push(`frozen 2s window at ${win[0].t}s`);
  }

  // speaker visible during every moment of dialogue, and the right caption colour
  for (const l of lines) {
    const during = samples.filter(s => s.t >= l.start + 0.15 && s.t <= l.end - 0.15);
    const off = during.filter(s => !s.faceOn[l.speaker] && !s.endOn);
    if (off.length)
      problems.push(`line ${l.n} (${l.speaker}): speaker off screen for ${(off.length * STEP).toFixed(1)}s`
        + ` starting ${off[0].t}s -- required by spec 5`);
    const wrong = during.filter(s => s.capOn && s.capColor !== colorOf[l.speaker]);
    if (wrong.length)
      problems.push(`line ${l.n}: caption colour ${wrong[0].capColor} is not ${l.speaker}'s`);
  }

  // name chips on 1, 5, 9 only
  const chipSeen = await page.evaluate(lines => {
    const out = {};
    for (const l of lines) {
      apply(l.start + 0.4);
      const c = document.getElementById('chip');
      out[l.n] = parseFloat(getComputedStyle(c).opacity) > 0.2 && !!c.textContent.trim();
    }
    return out;
  }, lines);
  for (const l of lines) {
    const want = [1, 5, 9].includes(l.n);
    if (!!chipSeen[l.n] !== want)
      problems.push(`name chip on line ${l.n}: ${chipSeen[l.n] ? 'present' : 'missing'}, expected ${want ? 'present' : 'absent'}`);
  }

  // face/cutaway split and the 4-second rule
  const dialogue = samples.filter(s => !s.endOn);
  const facesOnly = dialogue.filter(s => Object.values(s.faceOn).some(Boolean) && !s.cutOn).length;
  const pct = dialogue.length ? (100 * facesOnly / dialogue.length) : 0;
  if (pct < 40 || pct > 55)
    problems.push(`face-only share is ${pct.toFixed(1)}%, must be 40-55% (spec 7)`);
  let headRun = 0;
  for (const s of dialogue) {
    const bare = Object.values(s.faceOn).some(Boolean) && !s.cutOn;
    headRun = bare ? headRun + STEP : 0;
    if (headRun > 4.0) { problems.push(`talking head held ${headRun.toFixed(1)}s with no cutaway ending ${s.t}s`); headRun = 0; }
  }

  console.log(`sampled ${samples.length} moments from ${FROM}s to ${to.toFixed(2)}s`);
  console.log(`face-only share ${pct.toFixed(1)}%`);
  if (problems.length) {
    console.error('\n' + problems.length + ' problem(s):');
    problems.forEach((p, i) => console.error(' ' + (i + 1) + '. ' + p));
    await browser.close();
    process.exit(1);
  }
  console.log('\nreel-talk-check: clean');
  await browser.close();
})();
```

- [ ] **Step 2: Run it against Act 1**

```bash
cd /c/Wacrm/docs/marketing/video && node reel-talk-check.js 0 14.5
```

Expected: either `reel-talk-check: clean`, or a numbered list. Fix the page until it is clean. The face-only share check will report on the Act 1 slice alone — if it reads outside 40–55% here, judge it on the full sweep in Task 11 rather than distorting Act 1 to satisfy a partial measurement.

- [ ] **Step 3: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 8 — reel-talk-check.js  ($(date '+%Y-%m-%d %H:%M'))"; echo '```'; node reel-talk-check.js 0 14.5; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 9: Render Act 1 — the founder's gate

The whole plan's real risk is whether drawn characters acting feel good enough to carry a conversation. That is the founder's judgement, cheap to answer at 14.5 seconds and expensive at 66.

**Files:**
- Create: `reel-talk-render.js`

**Interfaces:**
- Consumes: the page's `apply(t)`.
- Produces: `talk-frames/f%05d.jpg`, and `node reel-talk-render.js [fps] [seconds] [fromSeconds]`.

- [ ] **Step 1: Write the renderer**

```javascript
/**
 * Render reel-talk.html to a numbered frame sequence at 1080x1920.
 *
 * apply(t) is a pure function of time, so frames are stepped rather than
 * captured off a screen: dropped frames and background throttling cannot
 * affect the result.
 *
 *   node reel-talk-render.js [fps] [seconds] [from]
 *
 * NEVER pass animations:'disabled' to screenshot() -- it jumps every Web
 * Animation to its end state and every frame renders empty.
 */
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { chromium } = require(path.join(ROOT, 'wacrm-web', 'node_modules', 'playwright'));

const FPS = Number(process.argv[2]) || 30;
const FROM = Number(process.argv[4] || 0);
const OUT = path.join(__dirname, 'talk-frames');
const URL = 'http://localhost:4310/docs/marketing/video/reel-talk.html';

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) fs.unlinkSync(path.join(OUT, f));
  const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', e => { throw e; });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.evaluate(() => { document.getElementById('stage').style.transform = 'none'; });
  const dur = await page.evaluate(() => DUR);
  const SECS = Number(process.argv[3]) || dur;
  const total = Math.round(FPS * (SECS - FROM));
  for (let i = 0; i < total; i++) {
    const t = FROM + i / FPS;
    await page.evaluate(x => apply(x), t);
    await page.screenshot({
      path: path.join(OUT, 'f' + String(i).padStart(5, '0') + '.jpg'),
      type: 'jpeg', quality: 93, clip: { x: 0, y: 0, width: 1080, height: 1920 }
    });
    if (i % 60 === 0) process.stdout.write('\r' + i + '/' + total);
  }
  console.log('\n' + total + ' frames in talk-frames/');
  await browser.close();
})();
```

- [ ] **Step 2: Render Act 1 and encode it**

```bash
cd /c/Wacrm/docs/marketing/video && node reel-talk-render.js 30 14.5 0 && FF="$(ls -d /c/Users/Xitij/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-9.0.2-full_build/bin)" && "$FF/ffmpeg.exe" -y -framerate 30 -i talk-frames/f%05d.jpg -i audio/talk-dialogue.wav -t 14.5 -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -c:a aac -b:a 160k OZZO-reel-TALK-act1.mp4 && ls -la OZZO-reel-TALK-act1.mp4
```

Expected: a 14.5-second MP4 of roughly 3–6 MB.

- [ ] **Step 3: Pull frames out of the finished file and look at them**

Not at the page — at the file. Check the opening, mid-line, the cutaway, and the punch on line 04:

```bash
cd /c/Wacrm/docs/marketing/video && FF="$(ls -d /c/Users/Xitij/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-9.0.2-full_build/bin)" && mkdir -p talk-stills && for t in 0.6 2.4 5.0 8.4 11.0 13.2; do "$FF/ffmpeg.exe" -y -loglevel error -ss "$t" -i OZZO-reel-TALK-act1.mp4 -frames:v 1 "talk-stills/act1-$t.png"; done && ls talk-stills
```

Then open each PNG and confirm: Rajesh's mouth is open on the speaking frames and shut between them, the caption is cream and readable, the bike and shop-front cutaways appear, and nothing sits under the platform UI zones.

- [ ] **Step 4: GATE — show the founder**

Send `OZZO-reel-TALK-act1.mp4`. He judges whether the drawn characters carry a conversation. **Stop here until he answers.**

If he says it feels flat, the levers in order of effect are: stronger hand gestures (the §6 acting table), more cutaways, faster cutting, and bigger head movement. The levers that will *not* help are mouth detail and character rendering fidelity — chasing photorealism in a drawn mouth is the known failure mode.

- [ ] **Step 5: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 9 — Act 1 render + gate  ($(date '+%Y-%m-%d %H:%M'))"; echo 'OZZO-reel-TALK-act1.mp4 rendered at 30 fps, 14.5 s. Founder verdict: <record it here>'; } >> TALK-BUILD-LOG.md
```

---

## Task 10: Music and the final mix

**Files:**
- Create: `talk-bgm.py`
- Create: `talk-mix.py`

**Interfaces:**
- Consumes: `audio/talk-lines.json`, `audio/talk-dialogue.wav`.
- Produces: `music/talk-bgm.wav`, `audio/talk-mix.wav`.

- [ ] **Step 1: Write the score generator**

Create `talk-bgm.py`:

```python
# -*- coding: utf-8 -*-
"""The score for the dialogue reel, written to this cut.

Conversation needs far less music than narration -- the music is a floor, not
a voice. It drops out entirely under the 1.00 s silence before line 09, which
is the emotional centre of the reel, and lifts for the product run.

    python talk-bgm.py
"""
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 24000


def adsr(n, a=0.01, d=0.25, s=0.55, r=0.4):
    env = np.zeros(n)
    ai, di = int(n * a), int(n * d)
    ri = int(n * r)
    si = max(0, n - ai - di - ri)
    if ai:
        env[:ai] = np.linspace(0, 1, ai)
    if di:
        env[ai:ai + di] = np.linspace(1, s, di)
    if si:
        env[ai + di:ai + di + si] = s
    if ri:
        env[ai + di + si:ai + di + si + ri] = np.linspace(s, 0, ri)
    return env


def tone(f, dur, amp=0.2, harm=(1.0, 0.35, 0.16)):
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for i, h in enumerate(harm, start=1):
        x += h * np.sin(2 * np.pi * f * i * t)
    return x * adsr(n) * amp


NOTE = {'A2': 110.00, 'C3': 130.81, 'D3': 146.83, 'E3': 164.81,
        'F3': 174.61, 'G3': 196.00, 'A3': 220.00, 'C4': 261.63, 'E4': 329.63}


def main():
    with open(os.path.join(HERE, 'audio', 'talk-lines.json'), encoding='utf-8') as f:
        placed = json.load(f)
    dur = placed['dur']
    by_n = {l['n']: l for l in placed['lines']}
    n = int(SR * dur) + SR
    out = np.zeros(n)

    # a slow A-minor pad, two chords per 8 seconds
    chords = [('A2', 'C3', 'E3'), ('F3', 'A3', 'C4'),
              ('D3', 'F3', 'A3'), ('E3', 'G3', 'C4')]
    t = 0.0
    i = 0
    while t < dur:
        for f in chords[i % len(chords)]:
            seg = tone(NOTE[f], 4.2, amp=0.085)
            s = int(t * SR)
            out[s:s + len(seg)] += seg[:max(0, n - s)]
        t += 4.0
        i += 1

    # sections: quiet under Act 1-2, silent at the pre-09 beat, up for the run
    gain = np.ones(n)
    def ramp(a, b, g0, g1):
        s, e = int(a * SR), int(min(b, dur) * SR)
        if e > s:
            gain[s:e] = np.linspace(g0, g1, e - s)

    ramp(0.0, by_n[1]['start'], 0.0, 0.85)
    ramp(by_n[8]['end'], by_n[9]['start'], 0.8, 0.0)          # the silence
    gain[int(by_n[8]['end'] * SR):int(by_n[9]['start'] * SR)] = 0.0
    ramp(by_n[9]['start'], by_n[11]['start'], 0.0, 0.9)        # back in
    ramp(by_n[11]['start'], by_n[17]['end'], 0.9, 1.25)        # product run lifts
    ramp(by_n[18]['end'], dur, 1.1, 0.55)                      # end card settles
    out *= gain

    peak = float(np.abs(out).max()) or 1.0
    out = out / peak * 0.5
    pcm = (np.clip(out, -1, 1) * 32767.0).astype(np.int16)
    os.makedirs(os.path.join(HERE, 'music'), exist_ok=True)
    import wave
    with wave.open(os.path.join(HERE, 'music', 'talk-bgm.wav'), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print('wrote music/talk-bgm.wav  %.2f s' % (len(pcm) / SR))


if __name__ == '__main__':
    main()
```

- [ ] **Step 2: Write the mixer**

Create `talk-mix.py`:

```python
# -*- coding: utf-8 -*-
"""Mix dialogue over the score, ducking the music hard under every spoken line.

Dialogue needs much harder ducking than narration: three voices trading lines
leave short gaps, and music creeping back between them sounds like a montage
rather than a conversation. 14 dB under speech, with a 180 ms release.

    python talk-mix.py
"""
import json
import os
import wave

import numpy as np

import voseg

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 24000
DUCK_DB = -14.0
RELEASE = 0.18


def main():
    with open(os.path.join(HERE, 'audio', 'talk-lines.json'), encoding='utf-8') as f:
        placed = json.load(f)
    voice, sr = voseg.load_wav(os.path.join(HERE, 'audio', 'talk-dialogue.wav'))
    bgm, sr2 = voseg.load_wav(os.path.join(HERE, 'music', 'talk-bgm.wav'))
    assert sr == SR and sr2 == SR, (sr, sr2)

    n = max(len(voice), len(bgm), int(placed['dur'] * SR))
    voice = np.pad(voice, (0, n - len(voice)))
    bgm = np.pad(bgm, (0, n - len(bgm)))

    # duck wherever a line is playing, measured from the line table, not a
    # follower -- the table is exact and a follower would chatter
    duck = np.ones(n)
    g = 10 ** (DUCK_DB / 20.0)
    rel = int(RELEASE * SR)
    for l in placed['lines']:
        a, b = int(l['start'] * SR), int(min(l['end'], placed['dur']) * SR)
        duck[a:b] = np.minimum(duck[a:b], g)
        tail = min(n, b + rel)
        if tail > b:
            duck[b:tail] = np.minimum(duck[b:tail], np.linspace(g, 1.0, tail - b))
    # smooth the attack so the duck does not click
    k = np.ones(int(0.03 * SR)) / max(1, int(0.03 * SR))
    duck = np.convolve(duck, k, mode='same')

    mix = voice * 0.97 + bgm * duck
    peak = float(np.abs(mix).max()) or 1.0
    if peak > 0.97:
        mix = mix / peak * 0.97
    pcm = (np.clip(mix, -1, 1) * 32767.0).astype(np.int16)
    out = os.path.join(HERE, 'audio', 'talk-mix.wav')
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print('wrote audio/talk-mix.wav  %.2f s  peak %.3f' % (len(pcm) / SR, float(np.abs(mix).max())))


if __name__ == '__main__':
    main()
```

- [ ] **Step 3: Build and measure the mix**

```bash
cd /c/Wacrm/docs/marketing/video && python talk-bgm.py && python talk-mix.py && python vocheck.py audio/talk-mix.wav | head -6
```

Expected: both scripts report their file, and `vocheck.py` shows a duration matching `DUR` and a peak below 0 dBFS.

- [ ] **Step 4: Verify the music is actually silent at the key beat**

```bash
cd /c/Wacrm/docs/marketing/video && python -c "
import json, numpy as np, voseg
p = json.load(open('audio/talk-lines.json', encoding='utf-8'))
by = {l['n']: l for l in p['lines']}
bgm, sr = voseg.load_wav('music/talk-bgm.wav')
a, b = int(by[8]['end']*sr), int(by[9]['start']*sr)
seg = bgm[a:b]
loud = float(np.abs(seg).max()) if len(seg) else 0.0
print('silence window %.2f-%.2f s, bgm peak %.5f' % (by[8]['end'], by[9]['start'], loud))
assert loud < 0.01, 'music is not silent under the pre-line-09 beat'
print('OK: the silence is really silent')
"
```

Expected: `OK: the silence is really silent`.

- [ ] **Step 5: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 10 — music + mix  ($(date '+%Y-%m-%d %H:%M'))"; echo '```'; python vocheck.py audio/talk-mix.wav | head -5; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 11: Full render, verification on the delivered file, and subtitles

**Files:**
- Create: `OZZO-reel-TALK-hi.mp4`
- Create: `OZZO-reel-TALK-hi.srt`
- Create: `talk-srt.py`

**Interfaces:**
- Consumes: `audio/talk-lines.json`, `talkdata.LINES`, `audio/talk-mix.wav`, `reel-talk-render.js`.
- Produces: the deliverable MP4 and its subtitle file.

- [ ] **Step 1: Run the full verification sweep**

```bash
cd /c/Wacrm/docs/marketing/video && node reel-talk-check.js
```

Expected: `reel-talk-check: clean`, and a reported face-only share between 40% and 55%. Fix the page until clean — do not render a cut that fails its own checks.

- [ ] **Step 2: Render every frame**

```bash
cd /c/Wacrm/docs/marketing/video && node reel-talk-render.js 30
```

Expected: about 1,980 frames at 66 s. Takes a few minutes.

- [ ] **Step 3: Encode the MP4**

```bash
cd /c/Wacrm/docs/marketing/video && FF="$(ls -d /c/Users/Xitij/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-9.0.2-full_build/bin)" && "$FF/ffmpeg.exe" -y -framerate 30 -i talk-frames/f%05d.jpg -i audio/talk-mix.wav -c:v libx264 -preset slow -crf 19 -pix_fmt yuv420p -movflags +faststart -c:a aac -b:a 192k -shortest OZZO-reel-TALK-hi.mp4 && "$FF/ffprobe.exe" -v error -show_entries format=duration,size -show_entries stream=codec_name,width,height,r_frame_rate -of default=noprint_wrappers=1 OZZO-reel-TALK-hi.mp4
```

Expected: `codec_name=h264`, `width=1080`, `height=1920`, `r_frame_rate=30/1`, and a duration matching `DUR` within a frame.

- [ ] **Step 4: Verify sync on the delivered file, not the page**

The first Hindi film shipped out of sync and the page looked fine. Decode the MP4's own audio, find where line 09 actually begins, and pull the frame at that moment:

```bash
cd /c/Wacrm/docs/marketing/video && FF="$(ls -d /c/Users/Xitij/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-9.0.2-full_build/bin)" && "$FF/ffmpeg.exe" -y -loglevel error -i OZZO-reel-TALK-hi.mp4 -ac 1 -ar 24000 -f wav /tmp/talk-from-mp4.wav 2>/dev/null || "$FF/ffmpeg.exe" -y -loglevel error -i OZZO-reel-TALK-hi.mp4 -ac 1 -ar 24000 talk-from-mp4.wav; python -c "
import json, voseg, numpy as np
p = json.load(open('audio/talk-lines.json', encoding='utf-8'))
by = {l['n']: l for l in p['lines']}
x, sr = voseg.load_wav('talk-from-mp4.wav')
segs = voseg.phrases(x, sr, thresh_rel=0.10, min_gap=0.60)
want = by[9]['start']
near = min(segs, key=lambda s: abs(s[0] - want))
print('line 09 expected at %.2f s; nearest speech onset in the MP4 is %.2f s (drift %+.2f s)'
      % (want, near[0], near[0] - want))
assert abs(near[0] - want) < 0.25, 'the delivered file is out of sync'
print('OK: mux carries no offset')
"
```

Expected: `OK: mux carries no offset`, with drift under 0.25 s.

- [ ] **Step 5: Pull and inspect frames at the beats that matter**

```bash
cd /c/Wacrm/docs/marketing/video && FF="$(ls -d /c/Users/Xitij/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_*/ffmpeg-9.0.2-full_build/bin)" && mkdir -p talk-stills && python -c "
import json
p = json.load(open('audio/talk-lines.json', encoding='utf-8'))
by = {l['n']: l for l in p['lines']}
for n in (1, 4, 5, 8, 9, 11, 16, 17, 18):
    print('%d %.2f' % (n, by[n]['start'] + 0.45))
print('end %.2f' % (p['dur'] - 2.0))
" | while read -r n t; do "$FF/ffmpeg.exe" -y -loglevel error -ss "$t" -i OZZO-reel-TALK-hi.mp4 -frames:v 1 "talk-stills/line-$n.png"; done && ls talk-stills
```

Then open each PNG and confirm, frame by frame: the right man is on screen and speaking; his caption is in his colour (Rajesh cream, Mahesh violet, Amit cyan); name chips appear only on lines 01, 05 and 09; the routed map on line 11 shows a drawn route where line 02's map showed none; Amit is visible in the corner on lines 11–17; and the end card carries the logo and the search pill.

- [ ] **Step 6: Write the subtitle file**

Create `talk-srt.py`:

```python
# -*- coding: utf-8 -*-
"""Write OZZO-reel-TALK-hi.srt from the placed line times and the script.

Captions are burned into the picture, but a separate SRT is what YouTube reads
for indexing -- the words become searchable text rather than pixels.

    python talk-srt.py
"""
import json
import os

import talkdata as T

HERE = os.path.dirname(os.path.abspath(__file__))


def ts(sec):
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return '%02d:%02d:%02d,%03d' % (h, m, s, ms)


def main():
    with open(os.path.join(HERE, 'audio', 'talk-lines.json'), encoding='utf-8') as f:
        placed = json.load(f)
    out = []
    for i, l in enumerate(placed['lines'], start=1):
        out.append('%d\n%s --> %s\n%s\n' % (i, ts(l['start']), ts(l['end']),
                                            T.line(l['n'])['hi']))
    path = os.path.join(HERE, 'OZZO-reel-TALK-hi.srt')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(out))
    print('wrote %s -- %d cues' % (os.path.basename(path), len(out)))


if __name__ == '__main__':
    main()
```

Run it and check the cues do not overlap except where line 05 interrupts line 04:

```bash
cd /c/Wacrm/docs/marketing/video && python talk-srt.py && python -c "
import json
p = json.load(open('audio/talk-lines.json', encoding='utf-8'))
ls = p['lines']
over = [(a['n'], b['n'], round(a['end']-b['start'], 3))
        for a, b in zip(ls, ls[1:]) if b['start'] < a['end']]
print('overlaps:', over)
assert len(over) <= 1, 'unexpected overlaps: %s' % over
if over:
    assert over[0][0] == 4 and over[0][1] == 5, over
print('OK: the only overlap is line 05 cutting into line 04')
" && head -8 OZZO-reel-TALK-hi.srt
```

Expected: `OK: the only overlap is line 05 cutting into line 04`.

- [ ] **Step 7: Clean up the frame directory**

The frames are large and reproducible from the page in minutes:

```bash
cd /c/Wacrm/docs/marketing/video && du -sh talk-frames && rm -rf talk-frames && echo "talk-frames removed"
```

- [ ] **Step 8: Record in the build log**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 11 — full render  ($(date '+%Y-%m-%d %H:%M'))"; echo '```'; node reel-talk-check.js | tail -3; ls -la OZZO-reel-TALK-hi.mp4 OZZO-reel-TALK-hi.srt; echo '```'; } >> TALK-BUILD-LOG.md
```

---

## Task 12: The post copy

The video buys attention; the title and description sell. On the first reel this was measured: 988K views on a 618-subscriber channel, and the title written as a search query is what carried it.

**Files:**
- Create: `talk-social.md`

**Interfaces:**
- Consumes: nothing. This is written copy, checked by reading it.

- [ ] **Step 1: Write the copy pack**

Create `talk-social.md` with all of the following, filled in — no placeholders:

1. **YouTube title**, written as a search query a distributor would actually type, in Hinglish, under 70 characters. Build it from the buyer vocabulary already established in `../social/social-post.md`: *field sales app, salesman tracking app, sales force automation, beat plan, outlet coverage, order punching, van sales, DMS, GST billing.* The two high-intent terms almost nobody writes for are **beat plan** and **outlet coverage**.
2. **YouTube description.** First two lines carry the keywords, because that is what shows above the fold. Then the problem in three lines, then what OZZO shows, then a line saying there is no credit card needed for a trial, then `app.ozzo.co.in`.
3. **Facebook caption.** First sentence carries the keywords — since 10 July 2025 Meta lets Google index public posts from professional accounts, and Google often takes the caption's first sentence as the search-result title. The hook lives in the video thumbnail, not the caption's first line.
4. **Alt text** for the thumbnail. Free indexed text that almost nobody fills in.
5. **Hashtags** — at most five, Hindi and English mixed.
6. **A one-line note** recording that Facebook and Instagram are login-walled, so there is still no measured engagement evidence for this category on those platforms; everything measured comes from YouTube. State it rather than implying otherwise.

- [ ] **Step 2: Check the copy against its own rules**

```bash
cd /c/Wacrm/docs/marketing/video && python -c "
import io, re
s = io.open('talk-social.md', encoding='utf-8').read()
low = s.lower()
for k in ('beat plan', 'outlet coverage', 'field sales'):
    assert k in low, 'buyer vocabulary missing: ' + k
assert 'app.ozzo.co.in' in low, 'no destination URL'
assert 'alt text' in low, 'no alt text section'
assert 'login-wall' in low or 'login wall' in low, 'the FB evidence caveat is missing'
titles = re.findall(r'(?im)^\\s*(?:\\*\\*)?(?:youtube )?title(?:\\*\\*)?\\s*[:\\-]\\s*(.+)$', s)
assert titles, 'no YouTube title line found'
t = titles[0].strip().strip('*').strip()
assert len(t) <= 70, 'title is %d chars, keep it under 70: %r' % (len(t), t)
tags = re.findall(r'#\\w+', s)
assert len(tags) <= 5, 'too many hashtags: %d' % len(tags)
print('copy checks passed; title is %d chars' % len(t))
print('title:', t)
"
```

Expected: `copy checks passed`.

- [ ] **Step 3: Record in the build log and hand over**

```bash
cd /c/Wacrm/docs/marketing/video && { echo; echo "## Task 12 — post copy  ($(date '+%Y-%m-%d %H:%M'))"; echo 'talk-social.md written and checked.'; echo; echo "### Deliverables"; echo '- OZZO-reel-TALK-hi.mp4 (1080x1920, 30 fps)'; echo '- OZZO-reel-TALK-hi.srt'; echo '- talk-social.md'; } >> TALK-BUILD-LOG.md && cat TALK-BUILD-LOG.md | tail -20
```

Tell the founder the three deliverables, their paths, and that nothing was committed or deployed because `C:\Wacrm` is not a repository — these are local files he uploads by hand.

---

## Self-Review

Run after the plan is written, before execution starts.

**Spec coverage.** Every section of the spec maps to a task:

| Spec section | Task |
|---|---|
| §1 what this is, §2 decisions | context only; no task |
| §3 characters | Task 5 |
| §4 script, layout table | Task 2 (script), Task 3 (layout) |
| §5 voices, the audio decision, visual mitigations | Task 3 (placement), Task 6 (captions, chips, lead-in), Task 8 (checks) |
| §6 mouths, acting table, cutting | Task 4 (mouths), Task 5 (rig), Task 6 (per-frame drive) |
| §7 what is on screen, cutaway plan | Task 2 (data), Task 7 (art), Task 8 (ratio + 4 s checks) |
| §8 timing, Rajesh split, three safeguards | Task 1 (segmentation), Task 3 (split, grouping, sanity, `--map` gate) |
| §9 files, asset paths | Tasks 1–12; paths used verbatim in Task 7 |
| §10 verification | Task 8, plus Task 11 on the delivered file |
| §11 build order and gate | Task 9 |
| §12 gotchas | carried into Global Constraints and repeated at each point of use |
| §13 not in git | Global Constraints; build log replaces commits |

**Known gaps, deliberate, not omissions:**
- **The §6 acting table is data, not implementation.** `talkdata.py` carries `brow` and `gesture` per line, and Task 5 implements `setBrow`. The gesture *art* — the `${who}-arm` group is created empty in `chars.js` — is not drawn by any task. Whoever executes Task 5 must draw the 18 gestures in the acting table into that group, or the reel loses the single thing §6 says makes it read as people. Treat this as part of Task 5, and if it grows large, split it into its own task before starting.
- **AI-generated photo stills (§7 source 3) are not built.** The spec says nothing depends on them and sources 1 and 2 cover every line. Correct to skip.

**Placeholder scan.** No `TBD`, `TODO`, "add error handling", or "similar to Task N" remains. Two items were placeholder-shaped and are handled explicitly rather than left: the `SCREEN:` basenames in `talkdata.py` are corrected against the real library in Task 7 Step 1 with an assertion that every file exists, and the `scenes.js` stub in Task 6 Step 2 is replaced in Task 7 with a test that every cutaway layer was built.

**Type consistency.** Checked across tasks: `voseg.load_wav` returns `(x, sr)` and is called that way in `voicelay.py`, `mouths.py`, `talk-mix.py` and the tests. `voseg.phrases` returns `(start, end)` tuples, consumed as such by `split_rajesh`, `group_phrases` and `sanity`. `voicelay.build()` returns `{'dur', 'lines', '_m'}` and `mouths.build()` reads `_m` for the per-speaker offsets — `off_head`, `off_tail` for Rajesh and `off` for the others, named identically in both files. `talk-lines.json` carries `{dur, lines:[{n, speaker, start, end}]}` and is read with those keys by `mouths.py`, `talk-bgm.py`, `talk-mix.py`, `talk-srt.py` and `reel-talk-check.js`. The page's `LINES` rows additionally carry `hi`, `brow`, `chip` and `cutaway` from `talkdata.py`, which `voicelay.patch_page` must merge in — **note for the executor: `patch_page` as written emits only the four timing keys, so it must be extended to merge `talkdata.line(n)` fields, or `buildScene` and `buildCaptions` will find `row.cutaway` and `l.hi` undefined.** Fix this in Task 3 Step 3 rather than discovering it in Task 6.

**Scope.** One subsystem, one deliverable, twelve tasks with two human gates (the mapping confirmation in Task 3, the Act 1 verdict in Task 9). No decomposition needed.
