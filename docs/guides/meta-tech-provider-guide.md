# Make OZZO a Meta Tech Provider: your steps

Written 1 January 2027. Meta changes its screens often, so a button name may look a little different. If you are stuck, send me a screenshot. Hide any secret first.

**When this is done:** your customers click one button in OZZO and log in with Facebook. They do not create their own Meta app. They pay Meta directly for messages.

## The order

| Step | What | When |
|---|---|---|
| 1 | Get a Meta app for OZZO | Today |
| 2 | Verify your business | Today. Start early, because Meta gives no fixed time |
| 3 | Fill in the app details | Today |
| 4 | Switch on incoming messages | **After Step 6.** It fails before that |
| 5 | Make the login setup | Today |
| 6 | Add the settings in Vercel | After I build the button |
| 7 | Record two videos | After the button works |
| 8 | Send it to Meta for review | After the videos |
| 9 | Test with one customer | After Meta approves |

## Two safety rules

1. **Never send the App Secret to anyone, including me.** You will paste it only into Vercel.
2. The App ID and the Configuration ID are safe to send.

---

## Step 1: Get a Meta app for OZZO

**You do not need an OZZO WhatsApp number for this step.** Meta gives each new app a free test number.

**Decided on 1 January 2027: make one new app, under the OZZO business.** Your old apps stay as they are. "wacrm test" belongs to another business (AI ToolBox), and "OZZO Social poster" is for social media posts.

1. Open [developers.facebook.com/apps](https://developers.facebook.com/apps) and click **Create App**.
2. Name: `OZZO`. Email: `hello@ozzo.co.in`. Click **Next**.
3. Choose **Connect with customers through WhatsApp**. Click **Next**. For the business, choose **OZZO**, not AI ToolBox. Click through to **Go to dashboard** or **Create app**.
4. Click **Start using the API**. If Meta asks, create a WhatsApp account. You should see a **test number** in the "From" box.
5. Copy the **App ID** from the top of the page and send it to me.

**If Meta asks you to verify a developer account and the code does not come:** send me a screenshot. This is the same problem your customers have. Only OZZO has to pass it. Your customers should not.

### About a real WhatsApp number

| For | Number you need |
|---|---|
| Steps 1 to 6 | None |
| Recording the videos | The free test number should be enough |
| Testing the Connect button (before Step 8) | One spare SIM |

The spare SIM must be **yours**, able to receive an SMS or call, and **not in use on WhatsApp**. Do not use +91 97220 74310. You would have to delete its normal WhatsApp first.

## Step 2: Verify your business

You must be an **admin** of the business in Meta.

**Keep ready:**
- A document with your **registered business name and address**. Guides for India list the GST certificate, Udyam (MSME) certificate, certificate of incorporation, and shop licence.
- A document that shows your business phone number, such as a bank statement or phone bill.
- Your website: `https://ozzo.co.in`
- Your business email: `hello@ozzo.co.in`

**Steps:**
1. In your app, open **Use cases**. Click **Customize** next to WhatsApp.
2. In the left menu, click **Tech Provider onboarding**.
3. Under **Verify your business**, click **Start verification**.
4. Type your business name and address **exactly as they are on your document**.
5. Choose how Meta should contact you, and enter the code.
6. Upload your documents if Meta asks.

**You should see:** the step marked as completed, or "in review".

**Check this first:** the website calls the company "OZZO Technologies". If your document has a different name, tell me before you submit. A name that does not match is a common reason for rejection.

## Step 3: Fill in the app details

1. In your app, open **App settings**, then **Basic**.
2. Fill in these boxes:

| Box | What to enter |
|---|---|
| Display name | OZZO |
| Contact email | hello@ozzo.co.in |
| App icon | OZZO logo. No Facebook or WhatsApp logo in it |
| Category | Business, or the closest choice |
| App purpose | The choice that says your app serves **other businesses** |
| Privacy policy URL | https://ozzo.co.in/privacy |
| Terms of service URL | https://ozzo.co.in/terms |
| User data deletion | Choose the URL option: https://ozzo.co.in/privacy#whatsapp-data |
| App domains | app.ozzo.co.in and ozzo.co.in |

3. Click **Save changes**.

The data deletion section is not on the website yet. I have written it, and I will show you the words before it goes live. It must be live before Step 8.

## Step 4: Switch on incoming messages

1. In your app, open the WhatsApp **Configuration** page.
2. Enter the **Callback URL**: `https://app.ozzo.co.in/api/whatsapp/webhook`
3. In **Verify token**, type the same private word you put in Vercel in Step 6.
4. Click **Verify and save**.
5. In the list below it, switch on these four:
   - `messages`
   - `account_update`
   - `message_template_status_update`
   - `message_template_quality_update`

## Step 5: Make the login setup

**Part A: allow OZZO's website**
1. In the left menu, open **Facebook Login for Business**, then **Settings**. If it is not there, add it from your app's use cases or products.
2. Switch **on**: Client OAuth login, Web OAuth login, Enforce HTTPS, Embedded browser OAuth login, Strict mode for redirect URIs, and Login with the JavaScript SDK.
3. In **Valid OAuth redirect URIs**, add `https://app.ozzo.co.in/`
4. In **Allowed domains for the JavaScript SDK**, add `https://app.ozzo.co.in/`
5. Click **Save changes**.

**Part B: make the configuration**
1. Open **Facebook Login for Business**, then **Configurations**.
2. Click **Create configuration**. Do **not** use the ready-made template with "60" in its name. Its access may stop after 60 days.
3. Name it `OZZO Connect WhatsApp`.
4. For the login type, choose **WhatsApp Embedded Signup**.
5. If Meta asks for a version, choose version 4. If it asks for a product, choose **WhatsApp Cloud API** only.
6. If Meta asks for the token type, choose **System-user access token**. For expiry, choose **Never**.
7. For permissions, keep only `whatsapp_business_management` and `whatsapp_business_messaging`.
8. Click **Create**.
9. Copy the **Configuration ID** and send it to me.

**If "Never" is not offered:** send me a screenshot before you click Create.

**You can stop here until I finish the button.** Then do Step 6, and after it Step 4.

---

## Step 6: Add the settings in Vercel

1. Log in to Vercel and open the **wacrm** project.
2. Open **Settings**, then **Environment Variables**.
3. Add these for **Production**. If a name is already there, tell me before you change it.

| Name | Value |
|---|---|
| `META_APP_ID` | `1718346530001273` |
| `META_APP_SECRET` | In Meta: your app > App settings > Basic > App secret > Show. Copy it straight into Vercel |
| `META_SIGNUP_CONFIG_ID` | The Configuration ID from Step 5 |
| `META_SIGNUP_ACCOUNTS` | `30501611-869f-4a59-8cec-a9763d73ced8` (your own account only) |
| `META_WEBHOOK_VERIFY_TOKEN` | Any private word you choose |

4. Tell me "done". I will restart the site so it picks them up.

**You should see:** a **Connect WhatsApp** button in OZZO, in Settings > WhatsApp. Only your test account sees it for now.

## Step 7: Record two videos

Use a screen recorder. On Windows, press **Windows + Shift + R** in the Snipping Tool, or use any recorder. Meta does not accept screenshots. Keep each video to one job, and hide your customers' names and numbers.

First we connect the free test number, or your spare SIM, to your OZZO test account. I will help you with this.

**Video 1: sending a message**
1. Log in to OZZO.
2. Open the Inbox and type a message to your own phone.
3. Click Send.
4. Show the message arriving on WhatsApp. WhatsApp Web next to OZZO is easiest.

**Video 2: making a template**
1. In OZZO, open Templates.
2. Create a new template. Example: "Hello {{1}}, your order {{2}} is ready."
3. Submit it.
4. Show it in the list with its status.

It also helps to show the Connect WhatsApp button at the start of Video 2.

## Step 8: Send it to Meta for review

First check that Step 2 is complete and the data deletion page is live.

1. Go back to **Use cases > Customize > Tech Provider onboarding**.
2. Click **Begin App Review**.
3. Choose **Onboard without a partner**.
4. Ask for **advanced access** to only these two permissions. Asking for extra ones is a common reason for rejection.
5. Paste the text below for each one, and add its video.

**For `whatsapp_business_messaging`, with Video 1:**

> OZZO is a sales and CRM platform for businesses. Our business customers connect their own WhatsApp Business number to OZZO through Embedded Signup. We use whatsapp_business_messaging to let their staff send and receive WhatsApp messages with their own customers from the OZZO inbox, and to send approved template messages such as order and payment updates. The video shows a user writing a message in OZZO, sending it, and the message arriving in WhatsApp.

**For `whatsapp_business_management`, with Video 2:**

> OZZO is a sales and CRM platform for businesses. Our business customers connect their own WhatsApp Business account to OZZO through Embedded Signup. We use whatsapp_business_management to read the connected account and its phone number, subscribe to its webhooks, and let the customer create message templates and see their approval status inside OZZO. The video shows a user creating a message template in OZZO and its status in the template list.

6. If Meta asks how the reviewer can log in, tell me. I will make a test login with sample data. **Never give Meta your own password.**
7. Meta will also ask about how you handle data. Answer truthfully. Send me any question you are not sure about, and I will check the real answer in OZZO.
8. Click **Submit**. A saved draft is not reviewed.
9. If Meta shows a **Publish** or **Live** switch for the app, turn it on when it lets you.

**How long it takes:** Meta says app review takes about 24 hours on average. It can take longer. If Meta rejects it, send me the message. You can fix the problem and submit again.

## Step 9: After approval

1. Choose one friendly customer. It should be someone whose Facebook login has never had a Meta developer account.
2. Send me the company name. I will switch the button on for them only.
3. Stay on a call while they connect.
4. If it works, I will switch it on for everyone.

**What each customer needs:**
- A Facebook login that manages their business
- Their WhatsApp number, to receive a code by SMS or call
- A payment card, added in Meta after connecting

**Limit:** you can connect 10 new WhatsApp accounts in 7 days at first. Meta raises this to 200 after your checks are complete.

---

## What to send me now

- [ ] The App ID of the new OZZO app (Step 1)
- [ ] The business name exactly as on your document (Step 2)
- [ ] Configuration ID (Step 5)

## Where this comes from

- [Become a Tech Provider](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
- [App review](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)
- [Embedded Signup setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)
- [App basic settings](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/basic-settings)
- [Access verification is no longer needed](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps)
- [Documents for India](https://support.wati.io/en/articles/11463208-meta-business-verification-required-documents-by-country). This list is from Wati, not Meta. Meta's own list would not open for me.
