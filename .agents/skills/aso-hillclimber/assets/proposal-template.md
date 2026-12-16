# <App>: App Store metadata proposal (test N)

Date: YYYY-MM-DD · Store: us, en-US · Status: draft, not staged
Evidence: Astro research app `<App> ASO Research YYYY-MM-DD`, `research.md`, `evidence.json`.

## 1. Where we are today
| | Now |
|---|---|
| Title | |
| Subtitle | |
| Keywords | |
| Ratings | |
| Last window | Shown N times → N page views → N <goal metric> |
| Search ranks | Phrases in top 10, top 50 |
| Last test verdict | (last `measure` line in `_ai/aso/<store>/log.jsonl`) |

## 2. Why it ranks this way (hypotheses with numbers)

## 3. Keep the winners, drop the losers
| Keep | Why |
|---|---|

| Drop | Why |
|---|---|

## 4. The proposed changes

### Title — `<text>` (N/30)
| Phrase it targets | Popularity (5-100) | Difficulty | Small apps in top 10 | Competitors in top 10 | Now | Expected at next measure (estimate) |
|---|---|---|---|---|---|---|

Why:

### Subtitle — `<text>` (N/30)
(same table)

### Keywords — `<text>` (N/100)
(same table; keyword-field phrases are one tier lower)

### Promotional text — N/170 (not searched, no review needed)
> 

## 5. What we expect
Ranks (by tier), the goal metric, and the funnel math to reach it. Label all of it as estimates. State whether keywords alone can reach the goal and name the funnel step with the biggest drop; other levers are the owner's call.

**Self-check**
| Check | Result |
|---|---|
| Research rows with popularity ≥ 20 vs rows searched | |
| Words in title, subtitle and keyword field checked against features | |
| `check_metadata.py` result | |
| Title/subtitle targets by tag | |
| Already-live phrases and their capped tiers | |
| Funnel source and window | |

## 6. How we'll judge it
Day 0 = version live. At the next measure (7+ days): Astro ranks for phrases tagged Proposed; App Store Connect → Sources → App Store Search; goal metric.

Tiers: A = top 10 likely · B = 11–30 likely, top 10 possible · C = top 50 at best.
