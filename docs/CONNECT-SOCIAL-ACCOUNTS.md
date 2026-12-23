# Connecting OZZO's social accounts

This is the part only you can do. It is all done on websites — there is nothing
to type into a black screen.

Set aside about **45 minutes**. You can stop halfway and come back.

---

## The one rule

**Never paste an App Secret, Client Secret, key or token into a chat — including
with me.** Every one of them goes straight into Vercel, which you are already
signed in to. If I ever appear to ask you for one, I am wrong. Ignore it.

---

## What is possible, and what is not

Checked again on 23 December 2026, because this decides the whole plan.

| Account | Can it post by itself? | What it means for you |
|---|---|---|
| **OZZO Facebook Page** | **Yes** | Fully automatic, and the token never expires. |
| **Your own LinkedIn profile** | **Yes** | Automatic, but you re-click **Reconnect** about every 60 days. |
| **OZZO LinkedIn company page** | **No** | You copy and paste it yourself. See below. |
| **Instagram** | Not yet | You have no Instagram account. Nothing to connect. |

### Why the OZZO LinkedIn page cannot post by itself

Posting to a *company page* needs LinkedIn's Community Management API. That
needs a formal application, business vetting, and a screen recording of the
app for their reviewers. **LinkedIn's own page currently says they are not
accepting new access requests, because of resource constraints.**

So I am not going to promise it. What you get instead: when you approve a post,
the Social screen gives you a **Copy caption** button and the picture to
download. Posting it on the OZZO page takes you about 20 seconds by hand.

If LinkedIn reopens applications later, this becomes a small change.

### Facebook: the trap we hit, and the way past it

**What went wrong.** The Facebook app had a product called **Facebook Login for
Business** installed. That product refuses to work until a permission named
`public_profile` is raised to **Advanced** access — and Meta's own page says
Advanced access requires **business verification**: company documents, sent to
Meta, reviewed over days or weeks.

So the obvious route — a "Connect Facebook" button that signs you in — is shut.

**What works instead.** Skip the sign-in flow entirely.

You administer both the app and the Page, and the app sits in **Development
mode**. In that mode Meta lets you mint a posting token by hand. A Page token
made from a long-lived user token **never expires** — so you do this once and
never again.

No review. No verification. No Connect button to build or maintain.

**Do not ever switch the app to Live.** Development mode is not a loophole here;
it is the supported route for an app that only posts to its owner's own Page.

---

## Part 1 — Facebook app basics (done)

Already finished on 23 December 2026:

- App **OZZO Social poster** created, left in **Development** mode
- Redirect URL added (harmless to keep, even though we no longer use it)
- `META_APP_ID` and `META_APP_SECRET` saved in Vercel

Nothing more to do here.

---

## Part 2 — LinkedIn (done)

Already finished on 23 December 2026:

- App **OZZO Sales Poster** created
- **Verified** against the OZZO Technologies page — this is the step that
  unlocks the greyed-out **Auth** tab. LinkedIn never explains that. If the
  Auth tab ever looks dead again, go to **Settings → Verify**.
- Products added: **Share on LinkedIn** and **Sign In with LinkedIn using
  OpenID Connect**. Neither needed a review.
- Redirect URL added:
  `https://partner.ozzo.co.in/api/social/connect/linkedin/callback`
- `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` saved in Vercel

The Auth tab also confirms the token lasts **2 months**. That is why LinkedIn
gets a Reconnect button and Facebook does not.

---

## Part 3 — The Facebook Page token (about 10 minutes)

This is the one step left. Do it in the browser where you are signed in as the
Facebook account that **administers the OZZO Page**.

### Step 1 — Get a user token

1. Go to **developers.facebook.com/tools/explorer**
2. Top right, **Meta App** dropdown → choose **OZZO Social poster**
3. Next dropdown, **User or Page** → choose **User token**
4. In **Permissions**, add these three by typing each one:
   - `pages_show_list`
   - `pages_manage_posts`
   - `pages_read_engagement`
5. Click **Generate Access Token**
6. A Facebook window opens. Sign in, and when it asks which Pages, make sure
   the **OZZO Page is ticked**. Approve.

You now have a token in the box at the top. It only lasts a couple of hours —
that is expected. The next step fixes it.

### Step 2 — Make it long-lived

1. Click the blue **(i)** icon next to the token, then **Open in Access Token
   Tool**. (Or go to **developers.facebook.com/tools/debug/accesstoken** and
   paste the token in.)
2. At the bottom of that page, click **Extend Access Token**.
3. You now have a second, longer token. It lasts 60 days. Copy it.

### Step 3 — Turn it into a Page token

1. Go back to the **Graph API Explorer**.
2. Clear the **Access Token** box and paste the long one from step 2.
3. In the request box, where it says something like `me?fields=id,name`,
   replace it with just:

   ```
   me/accounts
   ```

4. Click **Submit**.
5. The answer below lists your Pages. Find the OZZO Page and note two things
   from its block:
   - `"id"` — a long number. This is the **Page ID**.
   - `"access_token"` — a long string. This is the **Page token**.

**That Page token does not expire**, because you made it from a long-lived user
token. You will not have to repeat this.

### Step 4 — Put them in Vercel

Go to **vercel.com** → **ozzo-partner** → **Settings** → **Environment
Variables** → **Add Environment Variable**. Tick **Production**.

| Name | Type | Value |
|---|---|---|
| `FACEBOOK_PAGE_ID` | Config | the `id` number |
| `FACEBOOK_PAGE_TOKEN` | Secret | the `access_token` string |

Click **Save**.

### Step 5 — Check it really never expires

Worth 30 seconds, because it is the whole point of doing it this way.

1. Go to **developers.facebook.com/tools/debug/accesstoken**
2. Paste the **Page token**
3. Click **Debug**
4. Look at the **Expires** row. It should say **Never**.

If it says a date instead, the user token in step 2 was not extended. Redo
step 2 and step 3.

---

## Then tell me

Once `FACEBOOK_PAGE_ID` and `FACEBOOK_PAGE_TOKEN` are in Vercel, say so. I will
then build:

- the **posting itself**, so an approved post actually goes out to the Facebook
  Page every morning
- a **Connect LinkedIn** button, and a **Reconnect** button for when LinkedIn's
  60 days run out
- a **Copy caption** button for the OZZO company page you post by hand

You will never see a key again after this.

---

## If something goes wrong

- **Graph API Explorer will not let me add `pages_manage_posts`** — check the
  **Meta App** dropdown is on *OZZO Social poster* and not another app, and
  that the dropdown below it says **User token**, not Page token.
- **The Pages list comes back empty** — you are signed in to Facebook as an
  account that does not administer the OZZO Page. Sign in as the right one.
- **Expires does not say Never** — the user token was not extended. Redo
  step 2, then step 3.
- **LinkedIn's Auth tab is greyed out** — the app is not verified. Settings tab
  → **Verify** → **Generate URL** → open that URL and approve.
- **LinkedIn says a product is "pending"** — wait a few minutes and reload.
  If it stays pending for a day, tell me which product.

Nothing here can break the daily job. The pictures will keep being drawn every
morning at 8:00 whether these accounts are connected or not.
