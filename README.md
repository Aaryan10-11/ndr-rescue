# NDR Rescue

A chat agent for Dellivery. When a cash-on-delivery attempt fails, it writes to the customer in their language, agrees
what to do next, saves it in the TMS, and gives the difficult cases to the ops desk.

**[Open the live app](https://ndr-rescue-ten.vercel.app/)** and press "Open demo console". No password is needed.

## Test logins

| Who | How to enter | What they can do |
|---|---|---|
| Guest | Press "Open demo console" on the [live app](https://ndr-rescue-ten.vercel.app/). No name or password | Everything needed for a test: create a test failure, open the customer chat, take over, book, see reports. Phone numbers, addresses and deleted chats are hidden |
| Customer | In a shipment, press "Open customer chat" | Answer the agent in English, Hinglish, Hindi or Tamil. No login |
| Desk staff | Any name and the `CONSOLE_PASSWORD` from the server settings | The same, with phone numbers, addresses and deleted chats. The live password is not in this repo, on purpose |
| Automated tests | The [test hooks](#test-hooks) with your own sandbox key | Play a customer through the API |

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

## Feature status

| Brief | Feature | Status |
|---|---|---|
| M1 | Discovery note | Done: [docs/discovery.md](docs/discovery.md) |
| M2 | TMS client: retries, backoff, rate limit, pagination, idempotent writes | Done. The rate limit is counted per copy of the app |
| M3 | Agent: a conversation per failure reason, four languages, slot, address with pincode check, landmark, prepaid, confirmation, one reminder, polite close | Done |
| M4 | Write-back and a timeline per shipment | Done |
| M5 | Ops console: live list, filters, chat, human takeover, metrics | Done. "Rescued" means a new delivery is booked, because the sandbox does not report deliveries |
| M6 | Safety: masking, no refund or discount promises, STOP | Done |
| G1 | Evaluation on the 300 sample chats and cost per rescue | Done: 300 of 300, 35 of 40 on new wordings held back from us, ₹1.12 per booked delivery. [How to read this](docs/evaluation.md) |
| G2 | Settings per brand | Not built. The brand name is used in the chat, but the tone and rules are the same for all brands |
| Bonus | Pincode serviceability check | Done |
| Bonus | Replies in Hindi and Tamil script | Done |
| Bonus | Voice call to customers who do not reply | Not built. They go to the desk |
| | Real WhatsApp messages | Not built. The customer chat is a web page |
| | TMS webhook | Built, but the format is not documented, so it is not verified with a real event. Reading the feed does the work |

## Run it

Needs Python 3.14 and Node 22+ (Node only builds the web pages). Copy `.env.example` to `.env`, then set `TMS_API_KEY`,
`CONSOLE_PASSWORD` and `APP_SECRET`. These commands are for Windows PowerShell:

    python -m venv .venv
    .venv\Scripts\Activate.ps1
    pip install -r requirements-dev.txt
    npm install
    npm run build
    python run_local.py

Open http://localhost:3000 and press "Open demo console", or log in with the password. "New test failure" creates a
failed delivery in the sandbox. "Open customer chat" lets you answer as the customer. No real WhatsApp message is ever sent.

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

## AI usage log

**In the product.** Claude (`claude-haiku-5-5`) only labels a customer message that the rules cannot read with confidence.
It sees masked text, never writes a reply and never decides what to book. Without a key the rules work alone.

**While building.** I used Claude Code (Claude Opus 5.6). It wrote most of the code, tests and documents from my
instructions. I chose the scope and direction, tried the app and asked for changes.

| Work | What AI did | How it was checked |
|---|---|---|
| Understanding the task | Summarised the brief, the call and the data, drafted the discovery note | Counts taken from the 2,000 events |
| TMS integration | Wrote the client and the safe writes | Calls to the real sandbox, see [what we found](docs/tms-findings.md), and tests that lose every third response |
| Agent rules and texts | Wrote the rules and the replies in four languages | All 300 sample chats, then 100 new chats |
| The 100 new chats | Wrote them too, so they are weaker evidence than real customers | Committed before scoring, 40 held back until the fixes were scored |
| TypeScript to Python | Rewrote the server, because I know Python and must be able to explain it | Old and new version compared on 1,000 chats, 999 identical |
| Console | Built the pages from a reference picture and my change requests | Tried in the browser on wide and narrow screens |
| Architecture diagram and documents | Drew and wrote them | Compared with the code |

**Mistakes that the checks found, now fixed**

- "Flat 7B" was read as "at 7 o'clock", so some addresses were lost.
- "msg bhejna bnd kro", a mistyped STOP, got a normal reply.
- "Can I get 20% discount?" was read as a street while an address was being collected.

**Where I did not use AI:** the live agent does not use it to write replies, choose an action, or read a message while it collects an address.
