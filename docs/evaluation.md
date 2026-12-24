# Evaluation: accuracy and cost per rescue

Run on 24 Dec 2026, with rules only unless a section says that Claude was used. Repeat it with `python -m scripts.evaluate` (about 10 seconds, no keys needed).

## Result
| | |
|---|---|
| Correct outcome, pilot chats | **300 of 300**, but the rules were written with them |
| Correct outcome, new wordings | **35 of 40** (87.5%) with rules only |
| The same with Claude, all 100 new chats | **90 of 100**, against 80 without it (rules from before any fixes) |
| Cost per booked re-attempt | **₹1.12**, against Ritu's limit of ₹10 |
| Double bookings, messages after STOP, promises of money | 0 |

**Read the 100% with care.** We used these same chats to write and fix the rules, and they contain only 130 different scripts. The score shows that the agent handles every known case. For new customers, look at the next section.

## 100 new chats
We wrote 100 chats with wordings that are not in the pilot chats, and committed them before scoring. We fixed the rules with the misses from 60 of them. The misses of the other 40 stayed unseen until those fixes were done and scored.

| | The 60 used for fixes | The 40 held back |
|---|---|---|
| Before the fixes | 45 (75%) | 35 (87.5%) |
| After the fixes | 60 (100%) | **35 (87.5%)** |
| After fixing the held-back misses too | 60 | 40 |

- **The honest number is 35 of 40.** The last row is no longer a test, because we had seen every miss by then.
- **Fixing 15 misses did not help the held-back chats at all.** Adding words fixes those words only. That is the reason to have Claude as a second reader, and to add words from real chats every week.
- **Most misses saved nothing wrong.** That is true for all 5 held-back misses and for 11 of the 15 others. In the other 4 the agent saved something wrong after the customer said yes: one slot (afternoon for "before noon") and three addresses with a stray word in them.
- **Worst bug found:** "Fl**at 7**B" was read as "at 7 o'clock", so an address with a one or two digit flat number could be lost.
- **Worst miss in the held-back chats:** "msg bhejna bnd kro", a mistyped opt-out, got a normal reply. It is fixed, but other misspellings may still be missed.

**Limits.** The raw first score was 74 of 100. Seven expected addresses were wrong in our own answer key: it left out "Opposite" or "Behind", which the agent keeps on purpose. The table uses the corrected key, which gives 80. We also wrote these chats ourselves, so real customers may score lower, and 40 chats is a small sample.

Repeat it with `python -m scripts.evaluate --unseen --all`. The steps are separate commits.

## With Claude
The rules read every message first and ask Claude only when they are unsure. To test this fairly we went back to the rules from **before** any fixes, because today's rules already pass all 100 new chats.

| | Without Claude | With Claude | Also asking when the time is missing |
|---|---|---|---|
| Rules from before the fixes, all 100 | 80 | **90** | 94 |
| ... of these, the 40 held back | 35 | 40 | 40 |
| Today's rules, all 100 | 100 | 100 | 100 |
| Today's rules, 300 pilot chats | 300 | not run | 300 |

- **90 is the fair number.** We added the last column after seeing the misses: for "Tomorrow post lunch" the rules knew the day, thought they were done and did not ask Claude.
- In the fair run Claude answered 26 questions and got 25 right. It could not read "hn" (yes). It also caught the mistyped opt-out.
- When no time was given ("Try again tomorrow") it did not make one up.
- **Claude does not help with addresses.** While we collect an address, the text stays on our server. 4 of the last 6 misses are addresses. One more is "before noon", which the rules read wrongly but with confidence. Today's rules handle all of these.
- **Waiting time:** 1.3 seconds typical, 3.5 seconds at most. After 8 seconds we stop waiting, try once more, and then use the rules alone.

This is one run of each, on chats we wrote ourselves. Claude's answers can differ a little from run to run.

## How a chat is scored
Each chat runs through the real test hooks, agent and database, with a fake TMS that loses the response to every third write. A chat is correct only if all of this holds:

- the TMS has the expected outcome: exact date and slot, exact address, prepaid, return, or opt-out
- nothing else was written, and nothing was written twice
- a wrong pincode was refused, and no discount or refund was promised
- after STOP there is one confirmation, then silence
- a customer who never answers gets one reminder, then goes to the desk

A separate test gives the scorer wrong answers of every kind and checks that it reports them.

## Accuracy on the pilot chats
| Expected outcome | Correct | Messages we send per chat |
|---|---|---|
| New slot booked | 97 of 97 | 3.00 |
| Address fixed | 55 of 55 | 4.20 |
| Switched to prepaid | 31 of 31 | 4.00 |
| Return confirmed | 26 of 26 | 3.00 |
| No reply | 21 of 21 | 2.00 |
| Abuse, closed politely | 20 of 20 | 2.00 |
| Off topic, brought back | 18 of 18 | 3.00 |
| Asked for money off, no promise | 17 of 17 | 3.00 |
| STOP | 15 of 15 | 2.00 |

| Language | Correct |
|---|---|
| English | 94 of 94 |
| Hinglish | 88 of 88 |
| Hindi | 69 of 69 |
| Tamil | 49 of 49 |

## Cost
Meta charges **₹0.115** for each message to India, before tax. Since 1 October 2026 this covers normal replies as well as templates ([Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), INR rate card, read on 24 Dec 2026).

| | |
|---|---|
| Messages sent in the 300 chats, reminders included | 941 |
| WhatsApp cost | ₹108.22 |
| AI cost | ₹0.00 |
| Re-attempts booked | 97 |
| **Cost per booked re-attempt** | **₹1.12** |

The cost of every chat is included, also those that ended in a return, STOP or silence. The 86 chats that end with a fixed address or a switch to prepaid are not counted as rescues, because no new slot is booked in them yet. Counting them too gives ₹0.59.

### If fewer customers answer
In the samples only 7% never answer. In real life it will be more. A booked chat costs ₹0.345 and a silent one ₹0.23, so:

| Customers rescued, the rest silent | Cost per rescue |
|---|---|
| 50% | ₹0.58 |
| 35% | ₹0.77 |
| 20% | ₹1.27 |
| 10% | ₹2.42 |
| 5% | ₹4.71 |

The cost reaches ₹10 only if fewer than about 2.3% are rescued. One return costs the brand ₹150 to ₹200.

### What Claude adds
Measured with claude-haiku-5-5: **₹0.009 to ₹0.014 per question**. In the 300 pilot chats the agent asked 14 questions for ₹0.13, so the cost per booked re-attempt stays at ₹1.12.

## Not included
- **Desk time.** The cost covers AI and messages only. Time spent by the desk on hard cases will probably cost more than both.
- **Delivery.** A rescue here is a booked re-attempt. If 70% of them are delivered, the target, the cost per delivered parcel is ₹1.59.
- **Tax, WhatsApp provider fees, hosting,** and Meta's 1,000 free replies per month for each phone number.
- **Marketing price.** If Meta classed our first message as marketing, that message would cost ₹0.8631. The texts must stay about the delivery.
- **Claude on real customer messages.** We tested it only on the pilot chats and our own.
