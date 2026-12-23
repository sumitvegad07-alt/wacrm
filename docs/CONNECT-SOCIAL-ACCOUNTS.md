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
| **OZZO Facebook Page** | **Yes** | Fully automatic. No approval from Meta needed. |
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

### Why Facebook does NOT need approval

This surprised me too, and it is worth understanding, because it saves you
two to four weeks of waiting.

Meta only reviews apps that post to **other people's** Pages. An app that posts
to a Page **you yourself administer** can stay in **Development mode** forever
and still work.

So: **do not ever switch the app to Live.** Leaving it in Development mode is
not a shortcut or a loophole — it is the supported route for exactly this case.

---

## Part 1 — Facebook (about 20 minutes)

1. Go to **developers.facebook.com** and sign in with the Facebook account that
   **administers the OZZO Page**. This must be the same account.
2. Top right: **My Apps** → **Create App**.
3. App name: **OZZO Social Poster**. Put your own email as the contact.
4. If it asks what you are building, choose **Other**, then **Business**.
5. On the app's dashboard, find **Facebook Login** and click **Set up**.
6. In the left menu: **Facebook Login** → **Settings**.
   In **Valid OAuth Redirect URIs**, paste this exactly:

   ```
   https://partner.ozzo.co.in/api/social/connect/facebook/callback
   ```

   Click **Save changes**.
7. In the left menu: **App settings** → **Basic**.
   You will see **App ID** and **App Secret** (click **Show** to reveal it).
   Leave this tab open — you need both in a moment.
8. **Check the top of the screen says the app is in Development mode.**
   Leave it there. Do not press "Go live" or "Publish".

### Where those two values go

1. Go to **vercel.com**, open the **ozzo-partner** project.
2. **Settings** → **Environment Variables**.
3. Add these two. Tick **Production**, **Preview** and **Development** for each.

   | Name | Value |
   |---|---|
   | `META_APP_ID` | the App ID |
   | `META_APP_SECRET` | the App Secret |

4. Click **Save**.

---

## Part 2 — LinkedIn (about 20 minutes)

1. Go to **linkedin.com/developers** and sign in with **your own** LinkedIn
   account — the one you want the posts to come from.
2. Click **Create app**.
3. App name: **OZZO Social Poster**.
4. It will ask for a **LinkedIn Page**. Choose the **OZZO company page**.
   LinkedIn requires this to create any app. It does **not** mean the app can
   post to that page — see the explanation above.
5. Upload the OZZO logo, tick the legal box, and create the app.
6. Open the **Products** tab. Request these two:
   - **Sign In with LinkedIn using OpenID Connect**
   - **Share on LinkedIn**

   Both are self-serve. They usually switch on within a few minutes, and
   neither needs a review. **Do not request Community Management** — that is
   the one that is closed.
7. Open the **Auth** tab. Under **Authorized redirect URLs**, add exactly:

   ```
   https://partner.ozzo.co.in/api/social/connect/linkedin/callback
   ```

8. On the same **Auth** tab you will see **Client ID** and **Primary Client
   Secret**.

### Where those two values go

Same place as before — Vercel, **ozzo-partner**, Environment Variables:

| Name | Value |
|---|---|
| `LINKEDIN_CLIENT_ID` | the Client ID |
| `LINKEDIN_CLIENT_SECRET` | the Primary Client Secret |

---

## Then tell me

Once all four values are in Vercel, say so. I will then build:

- a **Connect Facebook** and **Connect LinkedIn** button on the Social screen
- the posting itself, so an approved post actually goes out
- a **Reconnect** button for when LinkedIn's 60 days run out
- a **Copy caption** button for the OZZO company page you post by hand

You will never see a key again after this. The tokens are stored in the
database and refreshed behind the Reconnect button.

---

## If something goes wrong

- **"URL blocked" when connecting Facebook** — the redirect URL in step 6 does
  not match exactly. It must have no spaces and no trailing slash.
- **LinkedIn says a product is "pending"** — wait a few minutes and reload.
  If it stays pending for a day, tell me which product.
- **You cannot find App Secret** — it is under App settings → Basic, behind a
  **Show** button, and it may ask for your Facebook password.

Nothing here can break the daily job. The pictures will keep being drawn every
morning at 8:00 whether these accounts are connected or not.
