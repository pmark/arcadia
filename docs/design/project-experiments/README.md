# Experiments in a project

Iris · design for the project-page step of [The Lab in any project](../../proposals/lab-in-any-project.md). The operator’s approved split gives project ideas a home in that project and keeps the Lab for ideas without one. This design serves **It protects focus** and **Hands can be busy** in the [Operator vision](../OPERATOR-VISION.md).

## Put it in Views after opt-in

| Option | Consequence |
| --- | --- |
| **Choose Settings → Experiments, then Views → Experiments** | The project room stays as it is until enabled. The Lab’s list, detail, idea board and preview become part of the project’s own navigation. |
| Put experiments in the room beside ordinary work | One fewer tap, at the cost of another section on the project’s everyday page and a mixed list of trials and commitments. |
| Open the Lab with a project filter | Less project navigation work, but trying an idea takes the operator out of their project and requires explaining which place owns it. |

Use the same order on both sizes. At **390 px**, start with the project and the action. The starter form stacks above the list, and the preview action appears before the change composer. At **1440 px**, put the form beside the list and the change composer beside the experiment’s supporting sections. The same controls, reading order and route work on either device.

[Interactive sketch](../prototypes/project-experiments.html). It uses Operator’s generated tokens, with a plain canvas and sample content. Open the file in a browser from a checkout. State lasts for the tab’s current page load. Dictate inserts sample words and Open it shows a sample preview in the same tab. The build uses on-device dictation or Operator’s approved voice input and the existing sandboxed preview link.

**390 px · Phone.** Open the trial, then dictate or type. The lower sections fold away.

![Phone wireframe showing the experiment and its change form in one column.](phone.svg)

**1440 px · Desktop.** Keep the same reading order with room for the choice alongside the form.

![Desktop wireframe showing the change form and Keep or leave side by side.](desktop.svg)

## Walk through it on the phone

| Moment | What the operator sees and does |
| --- | --- |
| **Turn it on** | Unfold **Experiments · Off** in Settings. **Turn on Experiments** adds the Views entry after the host confirms. While off, only the folded opt-in row is present. |
| **Refused** | The row stays **Off** and shows the output or deployment reason. **Open Site settings** goes to the relevant setting. Unverified output keeps the switch off too. |
| **Try something** | **Try something new** shows the public warning before the first form’s fields. Keep a short reminder on subsequent public forms and change composers. Unknown visibility holds outbound writes and preserves the draft. Use the Lab’s starter control for project starters. **Start experiment** makes a branch and opens its detail. **Open it** plays its checkout. If push or PR creation fails, show the partial result and keep the playable copy. |
| **Talk a change through** | Return from the preview to **Tell Rowan what to change**. Edit the dictated or typed words, then **Send to Rowan**. Preserve unsent text. The receipt names the experiment. Replies and the updated preview appear here, with the **Idea board** below. |
| **Keep it** | In **Keep or leave**, **Keep it** creates one ordinary task naming the trial and its tested revision. Link the task after saving and on repeat presses. **Make it a project** uses the existing Lab form. |
| **Leave it** | **Leave it** ends trial follow-up and retains the branch, preview, ideas and saves. **Resume trying** reopens it. An existing adoption task has its own lifecycle. |
| **Switch it off** | **Turn off** hides the entry and stops new experiment actions. A stale management link returns to the owning project with one explanation. Turning it back on restores the same trials, ideas and saves. |

## Build contract

- **Reuse.** Put the existing [Lab form, rows and graduate form](../../../apps/web/src/views/Lab.tsx), [experiment page](../../../apps/web/src/views/ExperimentPage.tsx), idea board and preview under the project’s Views and brand. Use `@<project>/<name>` for project data and drafts and `/lab/@<project>/<name>/` for previews. Preserve standalone `/lab/<name>/`, `#/lab/<name>` and their save and idea keys.
- **Safe output.** Reuse the default-off and branch-only paths in [`lab.ts`](../../../apps/web/server/lab.ts). The host verifies that published output excludes experiments and trial branches or PRs cannot trigger a deployment. Recheck on writes. Hide **Share link** for project trials. **Your site** in the separate plan step owns site pieces and the operator’s Publish press.
- **Quiet trials.** Tag trial tasks and PRs at creation. Exclude them from waiting work, Project health, Focus, release waits, merge prompts, badges, pings and cards in every state, including failures and approvals. Show the refusal and retry in place. This needs host work because current trial tasks and PRs use ordinary work plumbing. Keep the standalone Lab’s existing behavior. The adoption task created by **Keep it** follows normal project work.
- **Access.** Use shared token panels, fields, brand and focus ring. Keep 44 px targets, wrapping at 320 px, visible labels and one reading order. Focus the destination heading and announce saves and refusals in place. Keep the keyboard and floating buttons clear of Send. Support reduced motion and transparency.

## Verify at implementation

1. Compare room, Views and counts on an untouched project. At 390 and 1440 px test safe opt-in, unsafe refusal, changed deploy config and public warning before an outbound write.
2. Dictate and edit a change on the phone. Use same-name trials in two projects and the Lab to verify isolated saves, ideas and previews. Run legacy Lab checks.
3. Force refused, running and merge-ready trials. Compare attention surfaces against baseline. Leave, resume, switch off and on, and double-tap **Keep it**. Verify one adoption task, zero trial alerts and zero publish or `main` writes.

Design basis: [DESIGN.md](../../../DESIGN.md) §§1, 5a, 6–7, [UX vision](../UX-VISION.md) §§5–7 and Web interface taste revision 2 (unreviewed). Confidence is high in the reuse and entry point because the Lab and Project already have these surfaces. The column order and placement of the fold are Iris’s design choices. Actual dictation, host policy, compatibility, and attention routing are build evidence. The sketch’s click-through is the cheap test of the riskiest interaction assumption: that the operator can get back from trying the thing and ask for a change without finding the separate Lab.
