# WhatsApp IT Services Bot

24/7 WhatsApp automation for your IT services business. Auto-replies to customers, qualifies leads, answers FAQs, and alerts you when a human is needed.

## Features

- **Instant replies** via Meta WhatsApp Cloud API
- **AI-powered conversations** grounded in your FAQ knowledge base
- **Full customer flow**: greet → qualify → answer → book → handoff
- **Admin dashboard**: inbox, leads board, FAQ editor, manual takeover
- **Owner alerts** when customers need human help

## Quick Start (Local — no WhatsApp needed)

### 1. Install and run

```bash
npm install
npm run dev
```

Open http://localhost:3000/admin — password: `changeme`

Use the **Test Chat** tab to try the bot. No WhatsApp, no Postgres, and no AI key required to start.

### 2. Optional: free Google Gemini (smarter replies)

1. Get a free API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
2. Put it in `.env`:
   ```
   GEMINI_API_KEY=your_key_here
   ```
3. Restart the server

Without a key, the bot still works using FAQ keyword matching.

### 3. WhatsApp later

When you're ready, follow [Meta WhatsApp Setup](#meta-whatsapp-setup) below. Until then, Test Chat uses the same conversation engine.

---

## Features

- **Test Chat** — try the full bot flow in the admin UI before WhatsApp
- **Free AI** — Google Gemini (or FAQ-only mode with no key)
- **Instant replies** via Meta WhatsApp Cloud API (when configured)
- **Full customer flow**: greet → qualify → answer → book → handoff
- **Admin dashboard**: inbox, leads, FAQ editor, manual takeover
- **In-memory demo mode** — runs without Postgres for local testing

## Quick Start (with Postgres + WhatsApp)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env` with your credentials (see [Meta Setup](#meta-whatsapp-setup) below).

### 3. Start PostgreSQL

Use a local Postgres instance or a free Render/Supabase database. Set `DATABASE_URL` in `.env`.

### 4. Run migrations and start

```bash
npm run build
npm run migrate
npm run dev
```

- Admin dashboard: http://localhost:3000/admin
- Health check: http://localhost:3000/health
- Webhook: http://localhost:3000/webhook

For local webhook testing, use [ngrok](https://ngrok.com/) to expose port 3000.

## Meta WhatsApp Setup

### Step 1: Meta Business Account

1. Go to [business.facebook.com](https://business.facebook.com/) and create a Business account
2. Verify your business (optional for testing, required for production scale)

### Step 2: Create Developer App

1. Go to [developers.facebook.com](https://developers.facebook.com/)
2. Create a new app → choose **Business** type
3. Add the **WhatsApp** product to your app

### Step 3: Phone Number

**Important:** Your number cannot be on the phone app and the API at the same time.

- **Option A:** Migrate your current number (delete WhatsApp from phone, register with Meta)
- **Option B:** Get a new SIM/virtual number for the bot

In the WhatsApp → API Setup section:
1. Add your phone number
2. Verify via SMS/call
3. Note your **Phone Number ID** and **WhatsApp Business Account ID**

### Step 4: Access Token

1. In API Setup, click **Generate** token (temporary for testing)
2. For production, create a [System User](https://developers.facebook.com/docs/whatsapp/business-management-api/get-started#system-user-access-tokens) with permanent token
3. Set `WHATSAPP_TOKEN` in your environment

### Step 5: Webhook

1. Deploy to Render (see below) or use ngrok locally
2. In WhatsApp → Configuration → Webhook:
   - **Callback URL:** `https://your-app.onrender.com/webhook`
   - **Verify token:** same as `WHATSAPP_VERIFY_TOKEN` in your env
3. Click **Verify and Save**
4. Subscribe to the **messages** field

### Step 6: Test

Send a WhatsApp message to your business number. You should get an automated greeting within seconds.

## Deploy to Render

### Option A: Blueprint (recommended)

1. Push this repo to GitHub
2. In Render Dashboard → **New** → **Blueprint**
3. Connect your repo — Render reads `render.yaml` and creates web service + Postgres
4. Set secret env vars in Dashboard:
   - `WHATSAPP_TOKEN`
   - `WHATSAPP_PHONE_NUMBER_ID`
   - `GEMINI_API_KEY`
   - `OWNER_PHONE`
   - `OWNER_EMAIL`
5. Copy `WHATSAPP_VERIFY_TOKEN` from Render env vars into Meta webhook config
6. Set webhook URL to `https://whatsapp-it-bot.onrender.com/webhook`

### Option B: Manual

1. Create a **PostgreSQL** database on Render
2. Create a **Web Service** connected to this repo
3. Build: `npm install && npm run build`
4. Start: `npm run migrate && npm start`
5. Add all env vars from `.env.example`

**Note:** Free tier spins down after 15 min inactivity. Upgrade to Starter ($7/mo) for 24/7 uptime.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `ADMIN_PASSWORD` | Yes | Password for admin dashboard |
| `GEMINI_API_KEY` | No | Free key from [Google AI Studio](https://aistudio.google.com/apikey) — smarter replies |
| `GEMINI_MODEL` | No | Default: `gemini-2.0-flash` |
| `DATABASE_URL` | No* | PostgreSQL URL (*leave empty for in-memory demo) |
| `WHATSAPP_TOKEN` | No* | Meta token (*needed only when going live on WhatsApp) |
| `WHATSAPP_PHONE_NUMBER_ID` | No* | From Meta API Setup |
| `WHATSAPP_VERIFY_TOKEN` | For webhook | Custom string for Meta verification |
| `OWNER_PHONE` | Optional | Your number for handoff alerts |
| `OWNER_EMAIL` | Optional | Email for notifications (future) |

## Admin Dashboard

Access at `/admin` after deployment.

- **Inbox** — view all conversations, read messages, take over from bot
- **Leads** — qualified customers ready for follow-up
- **FAQs** — edit knowledge base without touching code
- **Settings** — business name, greeting, hours, handoff keywords

### Take Over a Conversation

1. Open conversation in Inbox
2. Click **Take Over** — bot pauses for this customer
3. Type and send replies manually
4. Click **Resume Bot** when done

## Conversation Flow

```
Customer messages → Greeting → Qualify (device, issue) → Answer FAQs → Book appointment → Confirm → Done
                                                                                    ↓
                                                                              Handoff → Alert owner
```

Handoff triggers when customer asks for a human, AI confidence is low, or keywords match (configurable in Settings).

## Customization

### Edit FAQs

Use the admin **FAQs** tab or insert directly into `faq_entries` table. Categories: `services`, `pricing`, `hours`, `policies`, `general`.

### Change Greeting

Admin → **Settings** → Greeting Message

### Handoff Keywords

Admin → **Settings** → Handoff Keywords (comma-separated)

## Costs (estimate)

| Service | Cost |
|---------|------|
| Meta WhatsApp Cloud API | Free tier: 1,000 conversations/month |
| Google Gemini | Free tier (generous daily limits) |
| Render Web Service | Free (with spin-down) or $7/mo Starter |
| Render PostgreSQL | Free (90 days) or $7/mo |

## Troubleshooting

**Webhook not receiving messages**
- Verify webhook URL is HTTPS and publicly accessible
- Check verify token matches exactly
- Ensure `messages` field is subscribed

**Bot not replying**
- Check Render logs for errors
- Verify WhatsApp credentials if using WhatsApp
- Without `GEMINI_API_KEY`, FAQ keyword matching still replies
- Use **Test Chat** in admin to debug without WhatsApp

**Database errors**
- Run `npm run migrate` after deploy
- Check `DATABASE_URL` is set correctly

**Free tier cold start**
- First message after idle may take 30–60 seconds
- Upgrade to Starter plan for always-on

## Project Structure

```
src/
├── index.ts              # Express server
├── config.ts             # Environment config
├── routes/
│   ├── webhook.ts        # Meta webhook handler
│   └── admin.ts          # Admin API
├── whatsapp/client.ts    # Send messages via Cloud API
├── conversation/
│   ├── engine.ts         # Message processing orchestrator
│   ├── stages.ts         # Stage transitions & handoff
│   └── prompts.ts        # AI system prompts
├── ai/gemini.ts          # Free Google Gemini + FAQ fallback
├── db/                   # Database pool, queries, migrations
└── notify/owner.ts       # Owner handoff alerts
admin/                    # Dashboard UI (static)
migrations/               # SQL schema
render.yaml               # Render Blueprint
```

## License

MIT
