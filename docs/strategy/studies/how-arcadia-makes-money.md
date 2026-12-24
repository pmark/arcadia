---
type: study
slug: how-arcadia-makes-money
project: arcadia
status: ongoing
started: 2026-12-13
next_review: 2027-02-08
owner: operator
---

# Study: how Arcadia makes money

**Status: ongoing.** This is a living study, not a Plan or a Decision. It
records what we think now, why, and the experiments that will change our
minds. It creates no work and grants no authority. Update the log at the
bottom whenever an experiment reports or a fact below changes.

**Current focus (2026-12-23):** finished work from the operator's live products
reaches customers every week ([`NORTH_STAR.md`](../../../NORTH_STAR.md)). On
2026-12-17 the operator put off the beta planned for 2026-12-18. The beta
comparison (E1) and the experiments that need outside makers or paying strangers
wait until weekly releases are reliable. Their dates below, and the 2027-02-08
decision date, need resetting when they resume.

## The question

The operator asked: what are the main ways Arcadia could make money (agencies,
individuals, enterprise, a directory or marketplace, a cloud-hosted
subscription, tapping existing services), how do we choose, how soon could
revenue come, and what exactly would solo makers pay for? He does not want to
compete head-to-head with existing players.

## Current conclusion

From Mira (Investigator, one top-tier pass, 2026-12-13), which replaced an
earlier draft offer sheet in the same conversation:

> Don't build a paid Arcadia tier yet. Earn from PPN and the portfolio, with
> Arcadia as the engine behind them, and keep Arcadia free and open. Sell
> Arcadia itself only if, by Feb 8, 2027, Martin plus two strangers use it
> weekly for a month and three strangers pay for one named outcome.

## What we found

Each finding is marked fact, inference or unknown, with a confidence level.

1. **[fact, high] Running coding agents is now free or bundled.** T3 Code and
   Orca are free and MIT-licensed, and run on your own subscriptions. Claude
   Code has Remote Control with phone push, cloud scheduled tasks, channels
   (Telegram, Discord, iMessage) and voice mode. Codex runs from the ChatGPT
   phone app, and GitHub Agent HQ runs Claude and Codex from GitHub Mobile.
   Enjoy charges $14.99 a month for a local "superagent" on plans you already
   have. Kody sells hosted shared agent memory and credentials to teams.
2. **[fact, high] Model vendors already ship much of the Operator app's
   shape.** Claude Projects has a coordinator, threads, decision cards,
   checklists, reminders and remote control.
3. **[fact, high] Arcadia's workers run headless `claude -p`
   (`src/loop/harness/claude.ts`).** In May 2026 Anthropic announced that
   Agent SDK and `claude -p` use would move to a separate credit at API rates.
   It paused the change on June 15 and promised notice before any new
   version.
4. **[inference, high] No paid tier can rest on what vendors bundle.** That
   rules out orchestration, phone remote, push, scheduling, voice, chat front
   doors and "watch and fix." Keep the worker layer swappable (Claude, Codex,
   later local models).
5. **[fact, high] Arcadia has no outside users yet.** It had 1 GitHub star on
   2026-12-13, and only the operator is known to use it.
6. **[fact, high] PPN already has a paid offer for its niche,** and its
   competitors charge that niche monthly for sites with hosting and support.
   (Prices are kept out of this public file.)
7. **[inference, medium] The realistic money over the next 12 months is the
   portfolio:** PPN first, then Number Trek's and MIDI Opener's in-app
   purchases, with Arcadia as the engine.
8. **[inference, medium] "Maintain and grow a portfolio" is real pain but a
   weak self-serve product for developers.** Free monitoring exists, and
   Sentry Seer writes fix PRs. The stronger wedge is Arcadia as the engine of
   a productized service: PPN sites plus a care plan.
9. **[inference, medium] Solo makers pay for outcomes in a niche:** a live
   site, an approved App Store release, working payments. Arcadia's single
   step list for agents and the operator is its best kernel. So far it is
   proven only for the operator.
10. **[decision, 2026-12-13] Full accessibility for blind users is no longer
    the goal or a product.** The operator weighed a premium Mac app built for
    blind makers and backed away from it. What stays is a **mostly hands-free
    voice mode**, so he can keep a development flow going while doing
    something else, such as cleaning the house. That is a personal-use
    feature, not near-term revenue.
11. **[inference, medium] Arcadia itself would realistically make little in
    its first year.** At a good 3–5% free-to-paid rate, even modest monthly
    revenue needs thousands of active free users, and Arcadia has none yet.
12. **[unknown] Still open:**
    - whether Arcadia beats a Claude Project on real work;
    - whether Martin keeps using it;
    - PPN's lead flow;
    - whether Anthropic brings back the credit split;
    - whether any stranger pays.

## Options and where they stand

| Option | Verdict now | Revives when |
| --- | --- | --- |
| Paid tier for self-hosted solo makers | Not yet | E3 and E6 pass |
| Cloud-hosted subscription | No | Head-to-head with Lovable and Replit, and it carries model costs. Revives only if outside users ask for hosting and stay |
| Agencies | Later | Outside makers stay and an agency asks |
| Enterprise | No | Not a fit for a solo founder |
| Directory or marketplace | Year 2 at the earliest | Thousands of apps built with Arcadia |
| Referral links (Cloudflare, Stripe, hosting) | Pocket change, fine to add | Any time, at no cost |
| Portfolio revenue (PPN, Number Trek, MIDI Opener) | **Yes, first** | Now |

The 2026-12-13 draft offer sheet (two monthly tiers, founding members and a
fixed-price rescue service) is shelved. It resold things vendors
bundle, and it priced tiers before any outsider had used Arcadia.

## Experiments

The operator approves anything that publishes, spends money or uses
credentials. E1 is pulled into the beta week.

| Id | What | Window | Pass | Fail |
| --- | --- | --- | --- | --- |
| E1 | Arcadia vs a Claude Project on PPN-2, PPN-1 and one new project | Through 2026-12-17 (beta gate) | All three merge through the app; zero terminal commands; operator time no higher than in the Project; quality no worse; one done from the phone | Two or more misses pause outside-facing work |
| E2 | Vendor bake-off: wire one PPN error alert to a Claude cloud scheduled task that opens a draft fix PR | One evening, after the beta | Works within 60 minutes, so we drop any hosted "watch" idea | Doesn't work, so the idea stays open |
| E3 | Martin's month | Starts at install; judged 4 weeks later | Active at least 3 days a week in at least 3 of 4 weeks; 8 or more merged PRs across 2 or more projects; "very disappointed" to lose it; names unprompted what he'd pay for | Fewer than 2 active weeks, or he goes back to plain Claude Code |
| E4 | PPN demand | Until 2027-01-25 | Enough consultations and at least 1 paid site (thresholds kept privately) | Too few consultations, so point Arcadia at PPN's marketing |
| E5 | The next PPN site, delivered as Arcadia steps | By 2027-01-31 | 8 or fewer operator hours | More than 12 hours, or the work leaves the app |
| E6 | Strangers pay for one named outcome, through one page and a real payment link | 2027-01-04 to 2027-02-01, only if E1 passes | At least 300 visitors and at least 3 distinct non-friend payers | Under 300 visitors means distribution is the problem |

**Decision point, 2027-02-08:**

- E3 and E6 both pass: start work on selling Arcadia itself.
- E3 or E6 fails: no work on Arcadia revenue before July 2027.
- Anything else counts as not passed, and the July pause applies too. That
  covers E3 with exactly 2 active weeks, E6 with 300 or more visitors but fewer
  than 3 distinct non-friend payers, and E6 skipped because E1 failed. The
  operator can override this with a new decision, recorded in the log.

## Strongest dissent

The money might be in the tool after all. 80% of Lovable's builders are not
technical, and Enjoy sells a local superagent at $15 a month. A calm,
voice-first "run my apps" product might win a niche, and waiting gives it
away. What settles it: run E4 and E6 side by side, and give the next quarter
to whichever brings in paying strangers first. What weakens the dissent:
Arcadia today needs a Mac, GitHub, a terminal and Claude Pro or Max. Non-coders
won't set that up, and Arcadia has no channel to reach them.

## Sources

All retrieved 2026-12-13.

- Products: [T3 Code](https://t3.codes), [Orca](https://orca.dev),
  [Enjoy](https://enjoy.dev), [Kody](https://kody.codes)
- Claude Code docs: [scheduled tasks](https://code.claude.com/docs/en/routines),
  [Remote Control](https://code.claude.com/docs/en/remote-control),
  [channels](https://code.claude.com/docs/en/channels)
- Codex and GitHub: [Codex from anywhere](https://openai.com/index/work-with-codex-from-anywhere/),
  [Claude and Codex on GitHub Agent HQ](https://github.blog/news-insights/company-news/pick-your-agent-use-claude-and-codex-on-agent-hq/)
- Anthropic billing and policy:
  [OAuth ban clarified](https://www.theregister.com/2026/02/20/anthropic_clarifies_ban_third_party_claude_access),
  [credit split announced](https://www.techtimes.com/articles/317625/20260602/anthropic-ends-subscription-subsidy-agents-june-15-credit-pool-replaces-flat-rate-access.htm),
  [credit split paused](https://agentconn.com/blog/anthropic-agent-sdk-credit-walkback-claude-p-saved-2026/)
- Lovable: [over $500M ARR](https://dealroom.co/news/134215-lovable-hits-500m-annualised-revenue-as-ai-app-builders-boom/),
  [over $600M ARR](https://aimagazine.com/news/lovable-europes-vibe-coding-platform-crosses-us-600m-arr)
- Maintenance tools: [Sentry Seer autofix](https://docs.sentry.io/product/ai-in-sentry/seer/autofix),
  [UptimeRobot free plan](https://uptimerobot.com/free-uptime-monitoring/)
- Conversion benchmarks: [what good free-to-paid conversion looks like](https://www.lennysnewsletter.com/p/what-is-good-free-to-paid-conversion)
- Blind and low-vision developers: [1.7% of developers](https://arxiv.org/html/2404.17036v1)

## Log

- **2026-12-13:** The study opened in the Arcadia Relay project ("Choose how
  Arcadia makes money"). An earlier draft (a self-hosted Pro tier, then a
  hosted companion with Plus and Pro tiers) was replaced by Mira's
  conclusions above. The North Star was rewritten to match. The operator set
  the beta release (2026-12-18) as the exclusive focus.
- **2026-12-13, later:** The operator considered selling a premium Mac app with every
  accessibility feature a blind user needs, then backed away from the
  full-blind-access vision. He kept a mostly hands-free voice mode for his own
  flow ("clean my house while maintaining a development flow state"). That is
  now a post-beta Action in the plan.
- **2026-12-23:** The operator approved a new North Star: "Every week, finished
  work from my live products reaches customers, and my part is a few prepared
  minutes, even when it's hard to start." Releases that reach customers are the
  measure and revenue is the check on them. The conclusion above is unchanged.
  The beta, outside makers and paying strangers now wait.
