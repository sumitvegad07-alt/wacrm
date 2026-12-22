# How to test Shift Management

*Written 22 December 2026, for the OZZO admin portal.*

This is a click-by-click test plan. You do not need a developer and you do not
need to type any commands. Everything here is done in the web portal and on one
Android or iPhone.

**Time needed:** about 40 minutes for the main tests (Part 1 to Part 5).
The last two parts (Part 6 and Part 7) need you to wait a day, so do those
whenever you can.

**What you need before you start**

1. An account on the **WFA** plan or a plan that includes WFA. Shift Management
   is a WFA feature. On a CRM-only or SFA-only plan the screen will not appear
   at all — that is correct, not a bug.
2. Two test employees. Call them **Day Rep** and **Night Rep** in this guide.
3. One phone with the OZZO app, signed in as Night Rep.
4. Your own admin login for the portal.

---

## What Shift Management actually does

Read this once. It saves you from reporting correct behaviour as a bug.

A shift is a **work pattern**: a name, a start time, an end time, an unpaid
break, how many minutes late is still acceptable, which days of the week are
working days, which holiday list applies, and how much extra time counts in one
day.

**A shift decides how a day is JUDGED on the Attendance page. It never stops
location tracking.** If a rep is punched in at 2 o'clock in the morning, the app
tracks them, shift or no shift. This is deliberate. Please do not test for
"tracking should stop outside the shift" — it should not, and it will not.

**Blank means "follow the company setting", not zero.** If you leave Working
days empty on a shift, that shift follows the company week. It does not mean the
person works zero days.

---

## Part 1 — Switch the feature on

1. Open the portal and sign in as admin.
2. Go to **Settings** (left menu).
3. Open **Modules & Features**.
4. In the **Modules** list, find **Multiple Shifts** and turn it **ON**.
5. Click **Save**.
6. Press **Ctrl + Shift + R** to do a hard refresh.
7. Look at the left side of the Settings page. A new item called
   **Shift Management** must now be there.

| Check | What you must see |
|---|---|
| 1.1 | **Shift Management** appears in Settings only after the module is ON. |
| 1.2 | Turn the module OFF again, save, hard refresh — **Shift Management** disappears. Turn it back ON before you continue. |

> **Also test this:** sign in as a user whose role does **not** have the
> **Manage Shifts** right (Settings → Team → Roles). They must not see
> Shift Management at all. If they can see it, that is a real bug — report it.

---

## Part 2 — Create a shift

1. Go to **Settings → Shift Management**.
2. Click **Add Shift**.
3. Fill it in like this:
   - **Shift name:** `Day Shift`
   - **Starts:** `10:00`
   - **Ends:** `19:00`
   - **Unpaid break (minutes):** `60`
   - **Late grace (minutes):** `15`
   - **Working days:** tick Monday to Saturday, leave Sunday unticked
   - **Holiday list:** leave blank for now
   - **Daily extra-hours cap (minutes):** leave blank
4. Click **Save**.

| Check | What you must see |
|---|---|
| 2.1 | The shift appears in the list straight away, without a refresh. |
| 2.2 | The list shows `10:00 – 19:00`. |
| 2.3 | The list shows the worked hours as **8h** — that is 9 hours minus the 60-minute unpaid break. If it says 9h, the break is not being subtracted: that is a bug. |

Now create the second one, which is the important one:

5. Click **Add Shift** again.
   - **Shift name:** `Night Shift`
   - **Starts:** `22:00`
   - **Ends:** `06:00`
   - **Unpaid break (minutes):** `30`
   - **Late grace (minutes):** `15`
   - **Working days:** leave **all unticked** (blank on purpose — see check 2.5)
   - **Holiday list:** blank
6. Click **Save**.

| Check | What you must see |
|---|---|
| 2.4 | The list shows `22:00 – 06:00 **(next day)**`. The words "next day" must be there. If they are missing, the night wrap is not being recognised. |
| 2.5 | Worked hours show **7h 30m** (8 hours minus the 30-minute break), not a negative number and not 16 hours. A negative or a huge number means the midnight wrap is calculated wrongly — that is the single most likely bug in this whole feature. |

### Things that must be REFUSED

| Check | Do this | What must happen |
|---|---|---|
| 2.6 | Add a shift with the name left empty | Save is refused, with a clear message |
| 2.7 | Add a shift with `10:00` to `10:00` | Either refused, or clearly shown as a full 24 hours. It must not show 0h and must not crash |
| 2.8 | Type a negative number in Unpaid break | Refused, or treated as 0. Never a negative |
| 2.9 | Make a break longer than the shift — a 2-hour shift with a 180-minute break | Worked hours show **0h**, never a negative |

---

## Part 3 — Assign a shift to a person

1. In **Shift Management**, find `Night Shift` and click **Assign** on that row.
2. Tick **Night Rep**.
3. Leave the start date as today.
4. Click **Assign**.

| Check | What you must see |
|---|---|
| 3.1 | Night Rep now shows `Night Shift` next to their name in the dialog. |
| 3.2 | Day Rep shows no shift at all, or shows the company default. Nobody gets a shift they were not given. |

Now test moving somebody, which is where mistakes happen:

5. Open the assign dialog on `Day Shift`.
6. Tick **Night Rep** — the person who is already on Night Shift.
7. Set the start date to **tomorrow**.
8. Click **Assign**.

| Check | What you must see |
|---|---|
| 3.3 | It saves without an error. |
| 3.4 | From tomorrow, Night Rep is on Day Shift. Today, they are still on Night Shift. The system closes the old shift the day before the new one starts; it does not delete it. |
| 3.5 | **This is the big one.** Go to the Attendance page and look at a day from LAST month for Night Rep. The old days must be judged exactly as they were before. Moving somebody to a new shift must never change how last month reads. If last month's statuses change, stop and report it — that is the most serious possible bug here. |

### 3.6 — one person cannot be on two shifts at once

**Read this before testing it.** Putting **two people on the same shift** is
completely normal and must be allowed — a whole night team shares one Night
Shift. That is not what this check is about.

This check is about **one person on two shifts on the same day**, which has no
right answer.

You cannot actually make this happen from the screen, and that is on purpose:
when you assign somebody to a new shift, the screen closes their old one the
day before the new one starts. So the honest test is:

9. Note which shift Night Rep is on today.
10. Open a **different** shift and assign Night Rep to it, starting **today**.

| Check | What you must see |
|---|---|
| 3.6 | It saves, and Night Rep is now on the new shift only — **not on both**. Open the other shift's Assign window and confirm they are no longer listed as being on it. |

> Checked directly against the live database on 22 December 2026: a second
> overlapping shift for one person is refused outright (`HTTP 409`). The
> database is the backstop; the screen simply never asks it to break the rule.

---

## Part 4 — Does the shift actually change Attendance?

This is the real test. Everything above only checks that the settings save.

1. On the phone, signed in as **Night Rep** (who is on `Night Shift`,
   22:00–06:00), punch in at about **22:10**.
2. Punch out at about **06:05** the next morning.
3. In the portal, go to **Location Tracking → Attendance** and find that day for
   Night Rep.

| Check | What you must see |
|---|---|
| 4.1 | The day reads **Present**. |
| 4.2 | It does **not** say Late Start. 22:10 is inside the 15-minute grace. |
| 4.3 | It does **not** say Short Present. They worked their hours. |
| 4.4 | Before Multiple Shifts existed, this exact day read "Late Start + Short Present" every single time, because the rep was judged against a 10:00–19:00 company day. If you still see that, the shift is not reaching the Attendance page. |

Now the deliberate faults. Do each on a different day, or use two test people.

| Check | Punch in / out | What you must see |
|---|---|---|
| 4.5 | In at **22:45**, out at 06:00 | **Late Start**, and it should say roughly **45 min** |
| 4.6 | In at 22:00, out at **03:00** | **Early Leaving**, and **Short Present** (5 hours is well under three-quarters of 7h30m) |
| 4.7 | Punch in and never punch out | **No Punch Out** |
| 4.8 | Do not punch in at all on a working day | **Absent** |

> **How Short Present is decided:** anything under **three-quarters** of the
> shift's worked hours. For a 7h30m night shift that is 5h37m. A rep who does
> 6 hours is Present; one who does 5 hours is Short Present.

---

## Part 5 — Weekly offs and holidays

1. Open `Day Shift` for editing. Working days are Monday to Saturday, Sunday
   unticked.
2. Look at **last Sunday** on the Attendance page for somebody on `Day Shift`.

| Check | What you must see |
|---|---|
| 5.1 | Sunday reads **Weekly Off**, not Absent. |
| 5.2 | Night Rep, whose shift has Working days left **blank**, follows the **company** week — not a zero-day week. Every day must not read as Weekly Off. If every day on the calendar is a weekly off, blank is being read as zero, which is a serious bug. |

Now holidays:

3. Go to **Settings → Leave Settings**, open the **Holiday Lists** tab, and
   create a list called `Test Holidays` with one holiday on a date in the
   recent past.
4. Open `Day Shift` and set **Holiday list** to `Test Holidays`. Save.
5. Look at that date on the Attendance page.

| Check | What you must see |
|---|---|
| 5.3 | That date reads **Holiday** for people on Day Shift. |
| 5.4 | It does **not** read Holiday for Night Rep, whose shift uses a different list or none. A holiday list belongs to a shift, not to the whole company. |

---

## Part 6 — Switching the feature off again

This matters because most of your customers will never turn it on, and they must
be completely unaffected.

1. Note down how a few days read on the Attendance page right now.
2. Go to **Settings → Modules & Features** and turn **Multiple Shifts** OFF.
3. Save and hard refresh.
4. Look at the same days again.

| Check | What you must see |
|---|---|
| 6.1 | Every employee is now judged against the single company shift in Organisation Settings. |
| 6.2 | Nothing errors and no day goes blank. |
| 6.3 | Turn the module back ON. The shifts you created are still there — turning the module off hides the feature, it does not delete your shifts. |

---

## Part 7 — Deactivating a shift

1. In Shift Management, click the **power** icon on the `Day Shift` row (hover
   it and the tooltip says *Archive Day Shift*).

| Check | What you must see |
|---|---|
| 7.1 | The shift is marked Archived and **leaves the table**. |
| 7.2 | A **Show 1 archived** button appears at the top. Click it and the shift comes back into view with an *Archived* badge. |
| 7.3 | Past attendance for people who were on it still reads correctly. Archiving must not rewrite history. |
| 7.4 | Click the power icon again (*Restore Day Shift*) and it is usable again. |

### Deleting a shift

There is a red **bin** icon next to the power icon.

| Check | Do this | What must happen |
|---|---|---|
| 7.5 | Create a throwaway shift and delete it without assigning anybody | It asks once, says nobody has ever been on it, and the shift is gone from the table |
| 7.6 | Delete a shift that people are on | The question **names how many people** and warns that their past attendance will be re-read against the company shift. It also tells you to use Archive instead if you want the past left alone |
| 7.7 | Say Cancel on that question | Nothing is deleted |

> **Delete and Archive are different on purpose.** Archive keeps the past
> exactly as it reads today. Delete removes the shift and everybody's
> assignment to it, so their old days get judged against the company shift
> instead. Use Delete for a shift you created by mistake; use Archive for one
> you genuinely used and have now stopped using.

### Taking somebody off a shift

| Check | Do this | What must happen |
|---|---|---|
| 7.8 | Open any shift's **Assign** window | Everybody already on a shift has a red **Take off** button |
| 7.9 | Click **Take off** for one person | They go back to "On the company shift" straight away, and the people count on the shift row drops by one |
| 7.10 | Change the date box next to somebody already on this shift | The start date is saved, and a message confirms it |

---

## What to write down when something is wrong

For each problem, note these four things. With them a fix takes minutes;
without them it takes a day of guessing.

1. **Which check number** failed (for example 4.6).
2. **The employee's name** and the **exact date**.
3. **What you expected** and **what you actually saw**.
4. A **screenshot** of the Attendance row, plus a screenshot of the shift's
   settings.

---

## Quick list to run after any future change to shifts

If you only have ten minutes, these six are the ones that matter:

- [ ] 2.4 — a night shift says "(next day)"
- [ ] 2.5 — a night shift shows the right hours, never negative
- [ ] 3.5 — moving somebody does not change last month
- [ ] 3.6 — two shifts on one day are refused
- [ ] 4.1 — a night rep who worked their shift reads Present
- [ ] 5.2 — a shift with blank working days follows the company week
