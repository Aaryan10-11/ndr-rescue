# Hosting

**Choice: Railway, Hobby plan, Singapore.** Nothing is deployed yet.

## What the app needs

- **It must never sleep.** Polling, first messages, reminders and unfinished TMS writes run inside the server.
- **A Postgres that is still there on 31 January.** It holds opt-outs and bookings.
- One small server. In our test the app and Postgres used about 75 MB of memory each.

## Hosts compared (prices read on 24 December 2026, before tax)

| Host | Server and database, per month | Nearest region | Verdict |
|---|---|---|---|
| **Railway Hobby** | $5, which includes $5 of usage. We expect to stay inside it | Singapore | **Chosen.** Cheapest that stays on, and can deploy from a folder |
| Fly.io | about $8 ($3.69 server at the US price, $4 database), less a $5 monthly allowance with a card | Singapore for both | Could cost less, but more to set up by hand |
| Render, paid | $13 ($7 server, $6 database) | Singapore | Good, but costs more. The backup choice |
| Render, free | $0 | Singapore | No: sleeps after 15 minutes, so reminders stop. The database expires after 30 days |
| Railway trial | $0, $5 of credit once | Singapore | No: ends after 30 days, before 31 January |

From 25 December to 31 January Railway bills twice: $10, about ₹900.

Prices: [Railway](https://docs.railway.com/pricing/plans), [Render](https://render.com/pricing),
[Render free](https://render.com/docs/free), [Fly.io](https://docs.fly.io/about/pricing),
[Fly.io Postgres](https://docs.fly.io/mpg).

## Setup files

- `Dockerfile` builds the image. Any of these hosts can run it.
- `.dockerignore` keeps `.env` and local data out of it.
- `compose.yaml` runs the same image with a real Postgres on your computer: `docker compose up --build`, then
  http://localhost:3100. It reads `.env`.

There is no `railway.json`: Railway stops reading that file on 1 January 2027. The few settings are listed below instead.

## Deploy to Railway

1. Create the account and choose Hobby. In the workspace's usage page set a hard limit of $10, the lowest allowed.
   At the limit Railway takes the app offline, so also turn on the email alert.
2. In this folder:

       npm i -g @railway/cli
       railway login
       railway init
       railway add --database postgres
       railway up

   `railway up` skips everything in `.gitignore`, so `.env` stays on your computer. The first start fails
   with "Set TMS_BASE_URL". That is expected: the settings come next.
3. In the app service, under Variables:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (the name must match the database service) |
   | `TMS_BASE_URL`, `TMS_API_KEY` | as in `.env` |
   | `CONSOLE_PASSWORD` | a new long one, not the local one |
   | `APP_SECRET`, `WEBHOOK_TOKEN` | new long random texts. Do not change `APP_SECRET` later |
   | `ANTHROPIC_API_KEY` | the Claude key, with a monthly spend limit set in the Claude Console |
   | `EVAL_HOOKS` | `true` |
   | `OPT_OUT_BY` | `shipment` (all sandbox failures share one phone number) |
   | `OUTREACH_PER_HOUR` | `0` until the checks below pass, then `30` |
   | `PORT` | `3000` |
   | `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `15`, so open requests can finish. The default is 0 |

4. In the app service, under Settings: region Singapore, 1 replica, health check path `/healthz`, restart policy
   Always, Serverless off. Put the database in Singapore too.
5. Run `railway domain` to get the public https address.

## Check the live link

`https://<address>/healthz` must show `{"ok":true,"ai":true}`. Then play five chats through the test hooks:

    $env:APP_URL = "https://<address>"
    npm run check:hooks

Log in to the console, create a test failure, and answer it from a phone. Set `OUTREACH_PER_HOUR` to `30`, and after a
few minutes check that new chats appear (only between 9:00 and 21:00 in India).

## While it is live

- **New version:** `railway up`. The old one keeps running until the new one is healthy.
- **Logs:** `railway logs`. They hold routes and status codes, never messages, numbers or keys.
- **Railway is down or too expensive:** deploy the same `Dockerfile` on Render with the same variables. Without a
  database backup the old chats and opt-outs are lost, so take one with `pg_dump` first if you can.

## What we tested on our own computer (24 December 2026)

The image, limited to 512 MB, with Postgres 18 and the real TMS sandbox:

| Test | Result |
|---|---|
| Five chats through the test hooks | All correct in the TMS |
| Server killed after "tomorrow evening", customer says "yes" to the next copy | Booked once |
| Two copies running, as in a deploy, both get "yes" at the same moment | Booked once |
| Customer said STOP, server killed, customer writes again | No reply |
| Database goes away and comes back | Health check fails, then recovers without a restart |
| Started without `DATABASE_URL` or `APP_SECRET` | Refuses to start, so opt-outs cannot be silently lost |
| Normal stop | Finishes within 1 second |

Not tested: Railway itself, and the exact `node:24-alpine` base image. We built on a Node 20 Alpine image we already had, and
ran the same code in production mode on Node 24 outside Docker.
