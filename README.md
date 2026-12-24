# NDR Rescue

A chat agent for Dellivery. When a cash-on-delivery attempt fails, it writes to the customer in their language, agrees
what to do next, saves it in the TMS, and gives the difficult cases to the ops desk.

- [Discovery note](docs/discovery.md)
- [TMS behaviour we verified](docs/tms-findings.md)
- [Evaluation: accuracy and cost per rescue](docs/evaluation.md)
- [Hosting on Vercel: setup, limits and checks](docs/deploy.md)

## Run it

Needs Node 22+. Copy `.env.example` to `.env`, then set `TMS_API_KEY` and `CONSOLE_PASSWORD`.

    npm install
    npm run build
    npm run dev

Open http://localhost:3000 and log in. "New test failure" creates a failed delivery in the sandbox. "Open the customer's
chat" lets you answer as the customer. No real WhatsApp message is ever sent.

Without `DATABASE_URL` the data is kept in `.data`. Without `ANTHROPIC_API_KEY` the agent uses its rules only.

`docker compose up --build` runs the production setup instead, with a real Postgres, on http://localhost:3100.

## How it works

    TMS feed, webhook ─> jobs.ts ─> agent.ts <─> customer chat
                                      │   └────> ops console
                                      └─> write-back.ts ─> TMS

| Part | What it does |
|---|---|
| `src/jobs.ts` | Reads the whole feed every 10 minutes, writes to the newest failures first, sends one reminder after 2 hours, gives silent chats to the desk 2 hours later, finishes interrupted TMS writes |
| `src/agent/` | Reads the message with rules, decides in plain code, answers from fixed, reviewed texts in English, Hinglish, Hindi and Tamil |
| `src/ai/` | Asks Claude only when the rules find nothing, several things, or a day without a time. Names, numbers and addresses are removed first |
| `src/tms/` | TMS client with rate limit and retries. Each write is saved before it is sent and keeps its idempotency key, so a lost response never books twice |
| `src/server/` | Test hooks, customer chat, webhook, console API and login. `start.ts` builds the app for both ways of running it: `src/main.ts` as a server with timers, `src/vercel.ts` on Vercel, where a scheduler starts the jobs |
| `web/` | Ops console and customer chat |

## Rules the code enforces

- Messages in one chat are handled one at a time, also when several copies of the app run. A lock row in Postgres guards it.
- One final outcome per failure, for the agent and the desk together. A unique index in Postgres guards it.
- After STOP nobody can message the customer, not even the desk.
- The agent cannot promise refunds, discounts or free delivery, because the AI never writes replies.
- First messages and reminders go out from 9:00 to 21:00 in India.
- Logs hold routes and status codes, never messages, phone numbers, addresses or keys.

## Test hooks

On when `EVAL_HOOKS=true`.

    POST /api/eval/conversations                {"awb", "tms_api_key"} -> {"conversation_id", "messages": [{"text"}]}
    POST /api/eval/conversations/{id}/messages  {"text"}               -> {"messages": [{"text"}]}

## Checks

    npm run typecheck
    npm test
    npm run eval           # scores the 300 pilot chats and the cost per rescue, offline
    npm run eval -- unseen all  # the same for our own 100 chats
    npx tsx --env-file=.env scripts/eval.ts unseen all live  # with real Claude calls, about ₹0.20
    npm run check:tms      # writes to throwaway failures in the sandbox
    npm run check:hooks    # five chats against a running server and the sandbox

`npm test` also plays all 300 pilot conversations and our own 100 with every third TMS response lost.
