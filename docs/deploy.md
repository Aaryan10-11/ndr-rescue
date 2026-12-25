# Hosting

**Choice: Vercel, free Hobby plan, with a free Neon Postgres and a free scheduler.** Live at <https://ndr-rescue-ten.vercel.app/>.

## How it runs on Vercel

Vercel runs code only while it answers a request, and it can run several copies at once. This changes two things:

| On a normal server | On Vercel |
|---|---|
| Timers read the feed, send first messages and reminders, and finish TMS writes | [cron-job.org](https://cron-job.org) calls `POST /api/jobs/run`. Vercel's own free scheduler runs only once a day |
| One process keeps the messages of a chat in order | A lock row in Postgres does it for all copies (`Database.lock` in `app/database.py`) |

After every push to `main` Vercel builds the web pages with `npm run build`, installs `requirements.txt`, and starts
`app/main.py` (`vercel.json`). The Python app sends the web pages too, as on any other server.

## Limits to know

- **A scheduled run is short.** Vercel stops Python code once it has answered, and cron-job.org waits only 30 seconds. So one run
  works for up to 25 seconds, reads the 8 newest pages of the feed and handles up to 10 customers.
  The next run takes the next customers. Failures further back in the feed are not read.
- **First messages and reminders can come about 15 to 20 minutes late** by day, and later when more than 10
  customers wait. The brief asks for first contact within 30 minutes. A person who writes gets an answer at once.
- **The Hobby plan is for "personal or non-commercial use"** ([terms](https://vercel.com/legal/terms)). That fits a competition
  entry. A real Dellivery pilot needs Vercel Pro ($20 per user per month) or a normal server.
- **Going over a free limit stops the app.** Vercel pauses the project for up to 30 days. Neon stops the database until next month.
- The limit on wrong console passwords is counted per copy, so use a long password.
- The limit of 30 TMS requests a minute is also counted per copy. If copies go over it together, the TMS answers 429 and we wait.

### Will the free limits last?

Measured on our own computer: starting the Python app takes 2.6 seconds of CPU, and a scheduler run with 10 first messages
takes 1 second. Vercel usually has to start the app again for each run. With the schedule below that is about 1,950 runs in a
31-day month:

| Free limit per month | Scheduler, estimated | Left for visitors |
|---|---|---|
| Vercel CPU: 4 hours | 2 hours at most | 2 hours |
| Vercel memory: 360 GB-hours | about 30, at 2 GB for up to 28 seconds | 330, or 165 hours of requests |
| Neon compute: 100 CU-hours | about 65 (it stays awake 5 minutes after each run) | 35, or 140 hours of use |

The Claude library alone needs 5 more seconds to load, so the app loads it only when it first asks Claude. That one reply is slower.

Neon is the tightest. A run every 5 minutes, or all night, would use it up before the month ends. An open console also keeps
it awake, so close the tab when you are done.

## Deploy

1. **Database.** Create a [Neon](https://neon.com) project on the Free plan, region AWS Singapore. Set the largest compute
   size to 0.25 CU. Copy the **pooled** connection string (its host name contains `-pooler`).
2. **Project.** Create a [Vercel](https://vercel.com) account on Hobby, add a new project and import the GitHub repo.
   Do not deploy before the settings of step 3 are in.
3. **Settings.** On the import page or later under Environment Variables, for Production:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | the pooled Neon string |
   | `TMS_BASE_URL`, `TMS_API_KEY` | as in `.env` |
   | `CONSOLE_PASSWORD` | a new long one, not the local one |
   | `APP_SECRET`, `WEBHOOK_TOKEN`, `JOBS_TOKEN` | three different long random texts. Do not change `APP_SECRET` later |
   | `ANTHROPIC_API_KEY` | the Claude key, with a monthly spend limit set in the Claude Console |
   | `EVAL_HOOKS` | `true` |
   | `OPT_OUT_BY` | `shipment` (all sandbox failures share one phone number) |
   | `OUTREACH_PER_HOUR` | `0` until the checks below pass, then `30` |

   This prints one random text: `python -c "import secrets; print(secrets.token_hex(32))"`
4. **Deploy.** Press Deploy.
5. **Scheduler.** On cron-job.org create two jobs. Both send a `POST` to `https://<address>/api/jobs/run` with the header
   `Authorization: Bearer <JOBS_TOKEN>`, in the time zone Asia/Kolkata:

   | Job | Schedule | Why |
   |---|---|---|
   | Day | `*/15 8-20 * * *` | First messages, reminders and unfinished TMS writes |
   | Night | `0 21-23,0-7 * * *` | Nobody is messaged first at night. Only unfinished TMS writes and new failures matter |

## Check the live link

1. Open the address in a private window. If Vercel asks for a login, turn off Vercel Authentication in the project
   under Deployment Protection. Judges must get in without an account.
2. `https://<address>/healthz` must show `{"ok":true,"ai":true}`.
3. Play five chats through the test hooks:

       $env:APP_URL = "https://<address>"
       python -m scripts.check_hooks

4. Press "Open demo console", create a test failure, and answer it from a phone.
5. In cron-job.org press "Test run". The answer must be 202.
6. Set `OUTREACH_PER_HOUR` to `30` and redeploy, because Vercel reads changed settings only in a new deployment.
   New chats must appear within about 20 minutes, between 9:00 and 21:00 in India.

## While it is live (until 31 January)

- **New version:** push to `main`.
- **Guests:** anyone with the link can use the console without a password. Set `GUEST_ACCESS` to `false` and redeploy to end that.
- **Logs:** in the Vercel project. They hold routes and status codes, never messages, numbers or keys.
- **Once a week:** look at Usage in Vercel and compute hours in Neon.
- **cron-job.org turns a job off after more than 25 failures.** Turn on its email alert.

## The other way: a normal server

`Dockerfile` runs the same app with its own timers on any host that never sleeps, and `compose.yaml` runs it here
with a real Postgres (`docker compose up --build`). Prices read on 24 December 2026, before tax:

| Host | Server and database, per month | Note |
|---|---|---|
| Railway Hobby | $5, which includes $5 of usage | The simplest move if a free limit on Vercel or Neon runs out |
| Fly.io | about $8, less a $5 allowance with a card | More to set up by hand |
| Render, paid | $13 | |
| Render, free | $0 | No: sleeps after 15 minutes, and the database expires after 30 days |

It needs the same settings, without `JOBS_TOKEN`. Turn the scheduler off then, and keep the same `DATABASE_URL`, so
no opt-out is lost.

## What we tested on our own computer (24 December 2026)

The Python app on Python 3.14 with Postgres 18, against the real TMS sandbox:

| Test | Result |
|---|---|
| Two copies start at the same moment on an empty database | Both healthy |
| Five chats through the test hooks, on one copy | All correct in the TMS |
| The same five chats on both copies at once, with one TMS key | 9 of 10. One request timed out while it waited for the limit of 30 a minute |
| Two copies get "yes" four times at the same moment | Booked once |
| One copy killed while it handles "yes" to a return, the customer repeats "yes" to the other | One return, confirmed after 20 seconds |
| Vercel settings on (`VERCEL=1`): pages, five chats, scheduler run | All correct, scheduler 202 |
| Scheduler without the token | 401, and nothing runs |
| `vercel build` on Linux | Builds the pages and the app, and the built app loads |
| Docker image with its own Postgres, five chats | All correct in the TMS |

The Python version runs on Vercel: health check, login protection and five hook chats passed on the live link.

## Sources

[Vercel cron limits](https://vercel.com/docs/cron-jobs/usage-and-pricing), [Vercel Hobby](https://vercel.com/docs/plans/hobby),
[Vercel Python](https://vercel.com/docs/functions/runtimes/python), [Neon plans](https://neon.com/docs/introduction/plans),
[cron-job.org](https://cron-job.org/en/faq/), [Railway](https://docs.railway.com/pricing/plans), [Render](https://render.com/pricing),
[Fly.io](https://docs.fly.io/about/pricing)
