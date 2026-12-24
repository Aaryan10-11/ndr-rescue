# Evaluation: accuracy and cost per rescue

Run on 24 Dec 2026 with rules only. No Claude calls were made. Repeat it with `npm run eval` (about 10 seconds, no keys needed).

## Result
| | |
|---|---|
| Correct outcome | **300 of 300** sample chats |
| Cost per booked re-attempt | **₹1.12**, against Ritu's limit of ₹10 |
| Double bookings, messages after STOP, promises of money | 0 |

**Read the 100% with care.** We used these same chats to write and fix the rules, and they contain only 130 different scripts. The score shows that the agent handles every known case. It does not predict the score on new customers, which will probably be lower.

## How a chat is scored
Each chat runs through the real test hooks, agent and database, with a fake TMS that loses the response to every third write. A chat is correct only if all of this holds:

- the TMS has the expected outcome: exact date and slot, exact address, prepaid, return, or opt-out
- nothing else was written, and nothing was written twice
- a wrong pincode was refused, and no discount or refund was promised
- after STOP there is one confirmation, then silence
- a customer who never answers gets one reminder, then goes to the desk

A separate test gives the scorer wrong answers of every kind and checks that it reports them.

## Accuracy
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

### What a Claude key would add
The agent would have asked Claude about 14 of the 499 customer messages. With the length limit we set, one question costs at most about ₹0.10. That adds about ₹0.01 per booked re-attempt. This is a calculation, not a measurement.

## Not included
- **Desk time.** The cost covers AI and messages only. Time spent by the desk on hard cases will probably cost more than both.
- **Delivery.** A rescue here is a booked re-attempt. If 70% of them are delivered, the target, the cost per delivered parcel is ₹1.59.
- **Tax, WhatsApp provider fees, hosting,** and Meta's 1,000 free replies per month for each phone number.
- **Marketing price.** If Meta classed our first message as marketing, that message would cost ₹0.8631. The texts must stay about the delivery.
- **Claude's own accuracy.** It has not been tested yet.
