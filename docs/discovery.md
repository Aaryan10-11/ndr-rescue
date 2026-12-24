# Discovery note: NDR Rescue pilot

Sources: client brief, kick-off call, 2,000 NDR events, 300 sample chats, and our own sandbox tests.

## Problem
About 18% of COD shipments fail on the first attempt. The desk reaches about 35% of those customers, usually after the courier has marked the parcel for return. Each return costs the brand ₹150 to ₹200.

The main problem is **speed and reach**: many failures are fixable if we reach the customer before the return starts.

## Users
| User | Needs |
|---|---|
| Customer | A quick fix in their own language, and a way to stop messages |
| NDR desk (Fatima, 40 people) | See every chat, take over, and handle only the hard cases |
| Ops head (Ritu) | Rescue numbers, cost per rescue, no broken promises |
| TMS team (Karan) | No overload and no duplicate bookings |
| Brands and couriers | Fewer returns; correct information on the next run |

## Process
**Today:** delivery fails → NDR in the TMS → spreadsheet → manual call → manual update, often too late.

**Pilot:** delivery fails → NDR picked up → chat starts → fix agreed and confirmed → written to the TMS → desk handles exceptions.

## What the data says
| Reason | Events | Share | First thing we try |
|---|---|---|---|
| Not reachable | 757 | 38% | New slot |
| Address issue | 462 | 23% | House number, landmark, pincode |
| Future delivery requested | 270 | 14% | New slot |
| Refused | 266 | 13% | Confirm the return, or a new slot if they want it |
| COD not ready | 245 | 12% | Switch to prepaid |

- 613 customers (31%) have no language on file, and Hinglish is never recorded. We start with a guess and follow the customer's replies.
- The 300 sample chats contain only 130 distinct scripts, so a high score on them is weak evidence.

## Success metrics
| Metric | Baseline | Target | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | Returned ÷ shipped, by brand |
| Re-attempt success | Not given | above 70% | Delivered ÷ re-attempts we booked |
| Median time to resolve | Not given | under 2 hours | Failed attempt to outcome written |
| First contact | Not given | within 30 minutes | Failed attempt to first message |
| Cost per rescue | Not given | below ₹10 | AI and messaging cost ÷ rescues |
| Duplicate bookings, messages after STOP | Not given | 0 | Audit of the timeline |

**"Rescued" needs care.** The sandbox never reports a delivery, so the pilot console counts a rescue when a re-attempt is booked. A real rollout must count parcels actually delivered.

## Scope
**In:** NDR intake, chat in English, Hindi, Hinglish and Tamil, new slot, address fix, switch to prepaid, confirmed return, one reminder, opt-out, TMS write-back, timeline, ops console with takeover.

**Out:** real WhatsApp numbers (needs business approval), refunds, discounts, order changes, courier routing, payment collection (the TMS sends the link), and voice calls.

## Risks
| Risk | Response |
|---|---|
| Double booking when a response is lost | Save the write first, retry with the same key, one final outcome per NDR |
| 30 calls a minute per key | Live chats go ahead of polling. Peak volume may need a higher limit |
| Personal data reaching an AI provider | Mask phones and addresses in our code before any AI call |
| A promise we cannot keep | The AI interprets messages; replies come from approved templates |
| Wrong reschedule | Confirm before writing; full timeline for investigation |
| Messaging after STOP | Check opt-out before every send |

## Questions for Dellivery
1. What do the 18% and 31% each measure? If only 18% of shipments fail once, 31% of all shipments cannot be returning, so the bases must differ.
2. If a customer changes the slot after booking, can the TMS replace it, or does the courier see both? Until we know, those go to the desk.
3. Does an opt-out cover one shipment, one brand, or every brand? We assume every shipment for that phone number.
