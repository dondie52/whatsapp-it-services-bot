# Bokas Tech — AI Receptionist & Omnichannel CRM

Internal work platform for **Bokas Tech**: unified inbox (WhatsApp, Email, Web), AI receptionist, contacts, appointments, tasks, tickets, and knowledge base.

This is not a public sales website. Staff sign in at `/admin`.

## Features

- **Unified inbox** — WhatsApp, Gmail, and internal web channel with channel badges and AI/human handling modes
- **AI receptionist** — Gemini-powered replies with controlled tools (contacts, KB, bookings, tickets, tasks, escalation)
- **Human takeover** — pause AI, staff reply, return to AI with full context
- **CRM** — contacts, tasks, appointments, support tickets, knowledge base, team roles
- **Integrations** — WhatsApp (Cloud API + Baileys), Google Calendar + Gmail OAuth

## Quick start (local demo)

```bash
npm install
npm run dev
```

Open http://localhost:3000/admin

Default login:

- Email: `admin@bokastech.com`
- Password: `changeme`

Without `DATABASE_URL`, the app uses an in-memory demo store (data resets on restart).

## Environment

Copy `.env.example` to `.env`. Important variables:

| Variable | Purpose |
|----------|---------|
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Seeded Bokas Tech admin |
| `DATABASE_URL` | Postgres (optional for local demo) |
| `GEMINI_API_KEY` | Smarter AI replies |
| `GOOGLE_CLIENT_*` | Gmail + Calendar |
| `WHATSAPP_*` | Meta Cloud API |

Run migrations when using Postgres:

```bash
npm run build && npm run migrate
```

## Roles

`admin` · `manager` · `agent` · `viewer` — enforced on staff APIs.

## WhatsApp

Keep using existing Baileys QR link and/or Meta Cloud API under **Integrations** in the dashboard. Webhook: `POST /webhook`.

## Architecture

- Express 5 + TypeScript backend
- Vanilla staff dashboard (`admin/`)
- Postgres (or memory) with workspace-scoped CRM schema
- Channel egress for WhatsApp / Email / platform replies
