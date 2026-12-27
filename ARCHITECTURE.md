# Architecture

NDR Rescue is one Python app (FastAPI) with a Postgres database. It contacts customers whose cash-on-delivery parcel could
not be delivered, agrees a fix in a WhatsApp-style chat, and saves it in Dellivery's transport system, the TMS.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.png">
  <img src="docs/architecture-light.png" alt="Architecture: customers, the ops desk and a scheduler reach the Python app. The conversation agent decides with rules, asks Claude with masked text only if unsure, keeps its state in Postgres and saves confirmed changes in the Dellivery TMS.">
</picture>

In one line: **the rules or Claude understand, the code decides, and the customer confirms before anything is booked.**

## What happens to one customer message

1. The chat page sends the text to `app/server/public_routes.py`.
2. `app/agent/agent.py` takes the lock of this chat, so messages are handled one at a time. It saves the message and checks for an earlier STOP.
3. `app/agent/understand.py` reads it with rules in English, Hinglish, Hindi and Tamil.
4. If the rules find nothing, several things, or a day without a time, `app/ai/claude.py` asks Claude. `app/ai/mask.py` first removes names, phone numbers and addresses.
5. `app/agent/decide.py` picks the next step: ask, confirm, save, or pass the chat to the desk. It has no network or database code: the pincode check is passed in, so it is easy to test.
6. After the customer says yes, `app/tms/write_back.py` saves the change in the TMS. STOP is saved at once, without a question.
7. `app/agent/replies.py` answers with a fixed text from `app/agent/texts.py`.

## Parts

| Part | Job |
|---|---|
| `app/jobs.py` | Reads the TMS feed, sends first messages and one reminder, gives silent chats to the desk, finishes interrupted writes |
| `app/agent/` | Understands, decides and replies |
| `app/ai/` | Masks personal data and asks Claude |
| `app/tms/` | TMS client (retries with backoff, 30 calls a minute, pages) and safe writes |
| `app/server/` | Customer chat, ops console, guest access, webhook and test hooks |
| `app/schema.sql` | The tables, see the data model below |
| `web/` | React pages: ops console and customer chat |

## Data model

Everything is in Postgres ([app/schema.sql](app/schema.sql)). An NDR is one failed delivery. `tenant_id` stands for one TMS key,
so testers with their own key never mix with our data.

| Table | One row is | Belongs to | Important columns |
|---|---|---|---|
| `ndrs` | A failed delivery from the TMS feed | | `ndr_id`, `awb`, `reason_code`, `event` (the full TMS record) |
| `conversations` | The chat about it, at most one per failure | `ndrs` | `state` (what the agent knows and asked), `language`, `handled_by` (agent or human), `outcome` |
| `messages` | One chat message | `conversations` | `author`, `text`, `external_id` (stops duplicates) |
| `notes` | An internal note of the desk | `conversations` | `by_name`, `text` |
| `events` | One step in the timeline | `ndrs` | `type`, `at`, `by_name`. No message text or addresses |
| `tms_writes` | A change for the TMS | `ndrs` | `action`, `payload`, `idempotency_key` (unique), `status` (pending, succeeded, rejected) |
| `opt_outs` | A STOP | | `scope`: a phone number, or one shipment in the sandbox, where all failures share one number |
| `tenant_keys` | The TMS key of a tester | | `sealed_key`, encrypted |
| `locks` | A chat that is being handled now | | `holder`, `expires_at` |

Two database rules protect the bookings: `idempotency_key` is unique, and `one_final_outcome_per_ndr` allows one new delivery
or return per failure.

## Trade-offs

| Decision | Why | What it costs |
|---|---|---|
| Rules first, Claude only when they are unsure | Cheap, fast, and works when Claude is down | New wordings need new rules |
| Claude only labels a message and never writes replies | It cannot promise a refund or discount | Replies sound less personal |
| No text goes to Claude while an address is collected | Addresses stay on our server | Unusual addresses depend on the rules |
| The customer confirms before a booking | A misread message does not book a wrong slot by itself | One more message |
| A slot change after booking goes to the desk | The TMS would add a second booking | A person has to handle it |
| Read the feed even with a webhook | The webhook can miss events | More TMS calls |

## How a double booking is prevented

The TMS sometimes saves a change but its answer gets lost. So:

1. Each write is stored in our database **before** it is sent.
2. It has an idempotency key made from the failure, the confirmation and the content. A retry uses the same key, so the TMS does it once.
3. A unique index allows one final outcome per failure: a new delivery or a return. This also covers the desk.
4. The TMS answer is compared with the request. If it does not match, the write stays pending.

## Safety

- After STOP the customer gets one confirmation, then nothing, not even from the desk.
- Logs hold routes and status codes, never messages, phone numbers, addresses or keys.
- Guests need no password. The server removes phone numbers and addresses before it answers them.

## When something fails

| Failure | Result |
|---|---|
| The TMS is down | The write stays pending and a job finishes it. The customer is told it will take longer |
| Claude is down or has no key | The rules answer alone |
| The customer does not reply | One reminder, then the desk |
| The agent does not understand three messages in a row | The desk gets the chat |

## Hosting and limits

The app runs on Vercel with a Neon Postgres. cron-job.org starts the background jobs, because Vercel has no timers between requests.

- The chat is a web page. No real WhatsApp message is sent.
- "Rescued" means a new delivery is booked. The sandbox does not report whether the parcel arrived.
- The limit of 30 TMS calls a minute is counted per copy of the app.

More detail: [discovery](docs/discovery.md), [TMS behaviour](docs/tms-findings.md), [accuracy and cost](docs/evaluation.md), [hosting](docs/deploy.md).
