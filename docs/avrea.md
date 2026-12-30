# Running GitHub Actions on Avrea

[Avrea](https://avrea.com) runs GitHub Actions jobs on its own machines. The
workflow files, checks and pull requests stay on GitHub. Only the machine
changes, and one line per job chooses it.

Avrea's facts below were read from its site and docs on 2026-12-26. Prices and
image versions change, so check [pricing](https://avrea.com/pricing) and
[runners](https://docs.avrea.com/runners/) before relying on one.

## Which repositories should use it

- **Private and active: yes.** GitHub gives private repositories a fixed monthly
  allowance, shared across the account. When it runs out, GitHub refuses to start
  any job, and the check fails within seconds without running anything. GitHub
  currently charges nothing for jobs on
  [self-hosted runners](https://docs.github.com/en/billing/concepts/product-billing/github-actions),
  which is how Avrea's machines appear to it.
- **Public, such as Arcadia: no.** GitHub's standard machines are free there, and
  using Avrea would spend its credit for nothing.
- **No workflows: nothing to do** until the repository gets its first one.
- **New or copied: check it the same day.** A private repository started from the
  Lab template or another repository keeps that copy's `runs-on` lines. Until
  they are changed, its jobs use the shared GitHub allowance.

## Setting up a repository

1. **Give Avrea access.** In the [Avrea console](https://console.avrea.com/),
   the GitHub App must cover the repository. If it was installed for selected
   repositories only, every new private repository must be added by hand;
   choosing "All repositories" avoids that. Change it under GitHub's
   [Installed GitHub Apps](https://github.com/settings/installations) → Avrea →
   Configure. Only the operator can do this.
2. **Change the label** on each job that should move:

   ```yaml
   jobs:
     test:
       runs-on: avrea-ubuntu-latest-2-vcpu   # was ubuntu-latest
   ```

   Keep the job's name, so any required check still matches.
3. **Open a pull request and read its checks.** A `pull_request` workflow runs
   the version in the pull request, so the change tests itself. A workflow that
   runs only on a push or a schedule, or whose `paths` filter skips the change,
   does not: start it by hand or watch its first run. **Never merge while a moved
   job is still queued.** A job Avrea can reach starts within about 15 seconds.
4. **Confirm which machine ran it.** The runner's name starts with `avrea-`:

   ```bash
   gh api repos/<owner>/<repo>/actions/runs/<run-id>/jobs \
     --jq '.jobs[] | "\(.name): \(.conclusion) on \(.runner_name)"'
   ```

If the repository runs `actionlint`, list the Avrea labels in
`.github/actionlint.yaml`. To undo the move, put `ubuntu-latest` back.

## Which jobs to move

Move tests, type checks, lint and builds. Leave a job on GitHub's machines when
it holds a production credential, such as a Cloudflare deploy token, unless the
operator has said that credential may go to Avrea. Deploys are short and rare, so
they use little of GitHub's allowance. The cost is that a deploy still stops if
that allowance runs out.

Leave a job that reports another job's failure on GitHub's machines when the job
it watches moves to Avrea. With each on a different provider, one outage or one
spent allowance cannot silence both.

## Choosing a machine

Start with `avrea-ubuntu-latest-2-vcpu`. Go bigger only when a job is slow and
its processor is busy: twice the machine costs twice as much per minute, so it
pays only if the job takes less than half the time.

| Label | Processors / memory | Price per minute |
| --- | --- | --- |
| `avrea-ubuntu-latest-1-vcpu` | 1 / 4 GB | $0.002 |
| `avrea-ubuntu-latest-2-vcpu` | 2 / 8 GB | $0.004 |
| `avrea-ubuntu-latest-4-vcpu-8gb` | 4 / 8 GB | $0.006 |
| `avrea-ubuntu-latest-4-vcpu` | 4 / 16 GB | $0.008 |
| `avrea-ubuntu-latest-8-vcpu` | 8 / 32 GB | $0.016 |
| `avrea-macos-latest-8-vcpu` | 8 / 24 GB | $0.08 |

- `latest` is moving from Ubuntu 24.04 to 26.04. If a job depends on the
  version, pin it: `avrea-ubuntu-24.04-2-vcpu`.
- A Mac minute costs as much as 20 minutes on the starting machine. Build iOS
  apps on the operator's own Mac where possible.

## Cost, and what happens when the credit runs out

An Avrea organization gets $12 of credit a month, about 3,000 minutes on the
starting machine. It resets monthly and does not carry over. All the
repositories in the organization share it, so one busy repository can stop the
others. A second organization with the same admin gets no credit of its own.

- **No payment method:** nothing can be charged. When the credit is gone, new and
  waiting jobs are **cancelled** in every repository until the next month.
- **With a payment method:** jobs continue at the prices above. There is no limit
  by default, so set one under Settings → Billing. Adding a payment method or
  raising a limit is the operator's decision.

To make the credit last, cancel test runs that a newer push has replaced. If the
workflow already has a `concurrency` block, edit that one:

```yaml
concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}
```

Do not add this to a workflow that deploys: even without cancelling, GitHub
drops an older waiting run when a newer one joins the same group.

## Files a job uploads

Moving a job to Avrea does not move what it saves with `actions/upload-artifact`.
Those files stay on GitHub, whose private repositories share a storage allowance:
[500 MB on the Free plan, 1 GB on Pro](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
Beyond it, GitHub charges the same budget that its machines use. Upload only what
someone opens, and set `retention-days` to a few days, because each file counts
for every hour it is kept.

```bash
gh api "repos/<owner>/<repo>/actions/artifacts?per_page=100" \
  --jq '[.artifacts[] | select(.expired | not) | .size_in_bytes] | add / 1e6'   # MB, newest 100
```

## Caching

The usual caches (`actions/cache`, `cache: pnpm` in `setup-node`) work unchanged
and are served from Avrea. Package downloads are cached too, without setup. Each
repository gets 25 GB, and entries unused for 7 days can be removed.
See [Avrea's cache docs](https://docs.avrea.com/cache/overview/).

## When something goes wrong

| What you see | Likely cause | What to do |
| --- | --- | --- |
| Job fails in seconds with "recent account payments have failed or your spending limit needs to be increased" | The job is still on a GitHub machine and the allowance is spent | Move the job to Avrea, or have the operator raise GitHub's budget |
| Job stays queued and never starts | Avrea's app does not cover the repository, or the label is misspelled | Step 1 above, then compare the label with [Avrea's list](https://docs.avrea.com/runners/). Re-run the job if it does not start once access is given |
| Jobs are cancelled before they start, in every repository | Avrea's credit or spending limit is used up | Check Settings → Billing in the Avrea console |
| A tool is missing or behaves differently | The Ubuntu version changed | Pin `avrea-ubuntu-24.04-2-vcpu` |
| Only fails on Avrea | Unknown | Open the job in the Avrea console and use its SSH tab while it runs, or `avr job ssh <job-id>` |

## Command line

Optional. `brew install avrea-com/tap/avr`, then `avr auth device-login`.

```bash
avr run list             # recent runs
avr run diagnose <run>   # why a run failed
avr job ssh <job-id>     # open a shell in a running job
```

`avr skill install` teaches a coding agent the same commands.
[Full reference](https://docs.avrea.com/cli/).
