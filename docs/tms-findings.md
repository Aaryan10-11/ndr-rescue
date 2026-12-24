# TMS behaviour verified on the sandbox (24 Dec 2026)

The public docs are thin. These were observed by calling the sandbox with throwaway NDRs.

| Observed | What we do |
|---|---|
| Address and payment-mode updates leave the NDR `open` with no `next_attempt` | Still agree and book a re-attempt afterwards |
| Both are also accepted after a re-attempt is booked, and the booking stays | The desk can correct the address or switch to prepaid without booking twice |
| Same Idempotency-Key and same body: one timeline event | Always send a key; retry with the same key |
| Same key, **different** body: `200` with the old result, change ignored | Include the payload in the key; compare the response with what we asked for |
| New key: a second `REATTEMPT_SCHEDULED` event, even with one already booked | Our database allows one final outcome per NDR |
| A re-attempt is accepted after `RTO_CONFIRMED` | Same database rule |
| `per_page` is capped at 50 | 2,000 events need 40 calls, over a minute at 30/min |
| 500s count towards the 30/min limit; 429 sends `Retry-After` in seconds | Every attempt, including retries, goes through the limiter |
| Sunday: `422 SUNDAY`. Out of range: `422 BAD_DATE`. Unserved pincode: `422 NOT_SERVICEABLE` | Never retry a 4xx other than 429 |
| Pincode lookup returns `valid` and `serviceable` separately | Different customer messages for a typo and an unserved area |
| `/v1/ndr` keeps the original address after an update | Read the current address from `/v1/shipments/{awb}` |
| Sandbox NDRs share one phone number and one courier remark | Rely on `reason_code`; do not apply opt-out by phone to sandbox NDRs |
| Webhook registration accepts any string as a URL | A 200 does not prove the webhook works; keep polling |

Not verified: webhook payload format, and how long the TMS remembers an idempotency key.
