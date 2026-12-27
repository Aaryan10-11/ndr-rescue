# NDR Rescue

A chat agent for Dellivery. When a cash-on-delivery attempt fails, it writes to the customer in their language, agrees
what to do next, saves it in the TMS, and gives the difficult cases to the ops desk.

**[Open the live app](https://ndr-rescue-ten.vercel.app/)** and press "Open demo console". No password is needed.

## Demo video

[![Watch the demo video on YouTube](https://img.youtube.com/vi/mYBU0wG9jrI/maxresdefault.jpg)](https://youtu.be/mYBU0wG9jrI)

Click the picture to watch it on YouTube: https://youtu.be/mYBU0wG9jrI

## Architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture-light.png" alt="Architecture: customers, the ops desk and a scheduler reach the Python app. The conversation agent decides with rules, asks Claude with masked text only if unsure, keeps its state in Postgres and saves confirmed changes in the Dellivery TMS.">
</picture>

The green path is a customer's reply: chat, agent, then the TMS after the customer confirms. For the interactive version, download
[docs/architecture.html](docs/architecture.html) and open it in a browser.

## Documents

- [Architecture: how it works and why](ARCHITECTURE.md)
- [Discovery note](docs/discovery.md)
- [TMS behaviour we verified](docs/tms-findings.md)
- [Evaluation: accuracy and cost per rescue](docs/evaluation.md)
- [Hosting on Vercel: setup, limits and checks](docs/deploy.md)

## Run it

Needs Python 3.14 and Node 22+ (Node only builds the web pages). Copy `.env.example` to `.env`, then set `TMS_API_KEY`,
`CONSOLE_PASSWORD` and `APP_SECRET`. These commands are for Windows PowerShell:

    python -m venv .venv
    .venv\Scripts\Activate.ps1
    pip install -r requirements-dev.txt
    npm install
    npm run build
    python run_local.py

Open http://localhost:3000 and press "Open demo console", or log in with the password. "New test failure" creates a failed delivery in the sandbox. "Open customer
chat" lets you answer as the customer. No real WhatsApp message is ever sent.

Without `DATABASE_URL`, `run_local.py` starts its own Postgres in `.postgres`. This needs Postgres installed. Without
`ANTHROPIC_API_KEY` the agent uses its rules only.

`docker compose up --build` runs the production setup instead, with its own Postgres, on http://localhost:3100.

## How it works

The server is Python (FastAPI, asyncpg, httpx). The web pages are a small React app.

| Part | What it does |
|---|---|
| `app/jobs.py` | Reads the whole feed every 10 minutes, writes to the newest failures first, sends one reminder after 2 hours, gives silent chats to the desk 2 hours later, finishes interrupted TMS writes |
| `app/agent/` | `understand.py` reads the message with rules, `decide.py` picks the next step, `replies.py` answers from fixed, reviewed texts in English, Hinglish, Hindi and Tamil. `agent.py` runs the three in order |
| `app/ai/` | Asks Claude only when the rules find nothing, several things, or a day without a time. Names, numbers and addresses are removed first |
| `app/tms/` | TMS client with rate limit and retries. Each write is saved before it is sent and keeps its idempotency key, so a lost response never books twice |
| `app/server/` | Test hooks, customer chat, webhook, console API and login. `app.py` puts all parts together |
| `app/database.py`, `app/schema.sql` | Postgres connection, tables and the lock for each chat |
| `web/` | Ops console and customer chat |

The console opens on the **dashboard**: four key numbers and the queue with its filters below them. A row opens the **shipment**
(parcel, chat, actions, notes, audit trail). **Reports** has all the numbers. A banner shows when a customer asks for a person.
Files in `web/src`: `Console.tsx` is the frame, login and banner, `Dashboard.tsx` puts `Queue.tsx` below the numbers, `Workspace.tsx`
puts `ShipmentPanel.tsx`, `ChatPanel.tsx` and `ActionsPanel.tsx` next to each other, `Reports.tsx` is the last screen.

The first version of the server was in TypeScript. We rewrote it in Python and compared both on 1,000 chats: 999 were
identical. In the last one the old version asked a customer to confirm twice, and the new one books at once.

## Rules the code enforces

- Messages in one chat are handled one at a time, also when several copies of the app run. A lock row in Postgres guards it.
- One final outcome per failure, for the agent and the desk together. A unique index in Postgres guards it.
- After STOP nobody can message the customer, not even the desk.
- Deleting a chat only takes it off the queue. The record stays, because the feed still has the failure and the agent would
  otherwise write to that customer again. If the customer writes, the chat comes back.
- Desk staff and the agent use the same path to the TMS. After a booking only the address and the payment can still change, after a return nothing.
- The audit trail keeps the name typed at login. The desk shares one password, so the name is not proof of identity.
- Guests ("Open demo console") need no password. They see the shared queue and can work in it, but the server takes phone
  numbers, addresses and deleted chats out of every answer (`app/server/guest.py`). They get encrypted chat ids, because a
  real id opens the customer's page. `GUEST_ACCESS=false` turns this off.
- Internal notes and staff names never reach the customer or the AI.
- The agent cannot promise refunds, discounts or free delivery, because the AI never writes replies.
- First messages and reminders go out from 9:00 to 21:00 in India.
- Logs hold routes and status codes, never messages, phone numbers, addresses or keys.

## Test hooks

On when `EVAL_HOOKS=true`.

    POST /api/eval/conversations                {"awb", "tms_api_key"} -> {"conversation_id", "messages": [{"text"}]}
    POST /api/eval/conversations/{id}/messages  {"text"}               -> {"messages": [{"text"}]}

## Checks

    python -m pytest
    python -m scripts.evaluate                       # scores the 300 pilot chats and the cost per rescue, offline
    python -m scripts.evaluate --unseen --all        # the same for our own 100 chats
    python -m scripts.evaluate --unseen --all --live # with real Claude calls, about ₹0.20
    python -m scripts.check_tms                      # writes to throwaway failures in the sandbox
    python -m scripts.check_hooks                    # five chats against a running server and the sandbox
    npm run typecheck                                # the web pages

The tests also play all 300 pilot conversations and our own 100 with every third TMS response lost.
