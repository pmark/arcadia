---
title: Design Draft recommendations and agent presence
status: Layout chosen. Behavior specified for implementation.
description: See what Arcadia recommends, accept it into the draft editor, and see who is helping with the draft.
---

# Design Draft recommendations and agent presence

The operator can see and use a recommendation while Arcadia asks for a designer in the background. This is a sustained design brief for the shared draft in the Operator app. It supports the Project goal to “Turn stated outcomes into clarified, routed, executable work without the operator holding the whole portfolio in their head.” [Project mission](../../../PROJECT.md)

Iris read the Arcadia shared draft `dsg_7e6a7ae627` at revision 3. In `itm_47cfa4c9726e` the operator asked for clearer descriptions of the four types, examples, and Arcadia’s actual recommendation as a placeholder that Space inserts. In `itm_b0fe948e99e8` the operator asked to see the agent, its activity or absence, and to request an assignment with the agent identity and role made clear. The follow-up asks whether that request happens immediately if nobody is present. The design below makes it automatic. [Shared draft contract](../../loop.md#a-projects-draft-design-and-draft-plan)

## Layout

Use the existing Draft panel in the room, Plans and Docs. The room stays folded until the operator opens it. On wide screens the add controls sit in one row and support wraps below the field. On phones the same elements stack in this reading order. The examples below illustrate states for one draft.

```text
Design draft                                  Live
◌ No agent assigned · Asked Rowan, Coordinator
──────────────────────────────────────────────────
Item type  [ Step ▾ ]
A piece of work to do next.

What to keep
┌────────────────────────────────────────────────┐
│ Check VoiceOver on a draft with no agent.      │
└────────────────────────────────────────────────┘
Arcadia recommends                  [ Use recommendation ]
Space inserts it.                                  [ Add ]
```

```text
Design draft                                  Live
◉ Iris · Designer
◔ Working · Writing the draft controls
──────────────────────────────────────────────────
Item type  [ Step ▾ ]
…
```

The chosen design pairs a recommendation inside the field with a presence row below the draft heading. The text appears where it will land, the request recipient stays visible while the operator writes, and both fit in the existing panel. A card above the editor would give long recommendations more room and push the field down on phones. A crew sidebar would show more activity and lose draft context when stacked on phones. Prefilling the field would hide the distinction between an offered recommendation and text the operator chose to keep. [Current draft panel](../../../apps/web/src/components/DraftPanel.tsx)

## The four types

Always show the selected type’s description beside its selector. The examples here use this Design Draft as context and are illustrative. Evidence remains attached separately through the existing `artifact` kind.

| Type | Plain description | Example placeholder |
| --- | --- | --- |
| **Choice** | A decision about which way to go. | Show agent presence below the draft title. |
| **Constraint** | A rule this design must follow. | Keep the text field editable while assignment is pending. |
| **Suggestion** | An idea worth considering. | Offer a Use recommendation button for touch. |
| **Step** | A piece of work to do next. | Check VoiceOver on a draft with no agent. |

### What appears in the field

- With a current recommendation for the selected type, show its exact text as the empty field’s placeholder. Mark it “Arcadia recommends” and expose **Use recommendation** and “Space inserts it.” The host supplies the actual recommended text for this draft and type, with a recommendation ID and the draft revision it used. Source it from the authorized draft-scoped agent or coordinator’s explicit recommendation, or from an existing recommendation already recorded for this draft and type. A stored operator suggestion, a generic example, or the latest agent-authored item alone is insufficient evidence of a recommendation. Keep the slot independent of presence so the editor works during assignment.
- When there is no current recommendation, show the selected type’s example, labelled “Example.” Space has its usual text-editing behavior and the recommendation button is absent. Discard responses for a different draft or type. Invalidate stale recommendations on a newer draft revision and replace them only with a matching response. Preserve any text the operator has entered or accepted, including on a type change.
- Accept the displayed recommendation on one unmodified, non-repeating Space keydown in the focused, empty text field. Skip an event already handled by the platform or app, and skip the shortcut during composition, including the composition-ending keystroke. Use `preventDefault` for the acceptance keystroke only. Preserve normal input events, including spaces from soft keyboards, IMEs and dictation. Keep native button activation available for touch, Switch Control and Voice Control. Show the exact text as editable input and place the caret at its end. Field edits use the existing length limit, and the host supplies recommendations within it. Ensure the full offered text can be read before acceptance. On a narrow screen use a wrapping placeholder in a labeled text area or a visible expansion of the full recommendation beside the field.
- The button and voice command use the same guarded insertion. Insertion updates the local field only. **Add** explicitly submits through the existing consent and revision flow, and remains unavailable while the field is empty. Offer **Undo insertion** until the next edit, type change or successful Add. Undo restores the empty field with focus in it. Read the currently visible recommendation’s ID at activation, and leave the field alone if a newer state has made that recommendation unavailable.

## Presence and immediate assignment

Render one row below the heading. Use the persona’s existing insignia for identity and a status glyph for activity, with visible text. “Live” in the header remains the update connection’s label. Assignment is for this draft, so a Project’s latest commenter, the coordinator in the room, or an unrelated running worker does not count as present.

| Host state | Operator sees |
| --- | --- |
| Checking assignment | Hollow diamond · **Checking for an agent…** |
| Vacancy confirmed, request being recorded | Working ring · **No agent assigned** · Requesting a designer |
| Request recorded, awaiting assignment | Gapped ring · **No agent assigned** · Asked Rowan, Coordinator, to assign a designer |
| Designated, waiting to join | Gapped ring · **Iris · Designer** · Assigned, waiting to join |
| Joined, working | Iris insignia and working ring · **Iris · Designer** · Working · Writing the draft controls |
| Joined, idle | Iris insignia and dashed ring · **Iris · Designer** · Here · Waiting for input |
| Request refused or delivery failed | Failed glyph · **No agent assigned** · Couldn’t ask Rowan, Coordinator |
| Status unavailable after disconnect | Hollow diamond · **Agent status unavailable** |

Names in this table illustrate the normal route. Use the actual configured Project coordinator as recipient and the assigned persona’s real name, role, and reported draft activity. Iris is the default fit for design when the coordinator makes the assignment. If the request has a recorded recipient but cannot be acted on, keep “Asked [name], [role]” visible and show the recorded reason. Use the quiet status vocabulary and preserve the editor throughout. [Persona definitions](../../../src/loop/personas.ts) · [Insignia](../../../apps/web/src/components/Insignia.tsx)

**Trigger.** The first open of an actual draft by an authorized operator immediately calls a host operation to ensure a draft assignment. Direct entry through Plans or Docs counts when the panel is visible. A folded room summary, prefetched GET, background subscriber or read-only viewer only reads state. The host enforces write authority on the request operation. Keep “Checking for an agent…” while assignment is loading. If the host confirms a vacancy, it immediately records a request addressed to the Project’s coordinator for a Designer, without waiting for typing, Add, a click, or a timer. If an assignment is explicitly released while the draft is open, the same operation runs for the new vacancy. A slow update or lost connection alone is insufficient evidence of a vacancy.

**Receipt.** Check for an existing assignment or open request and create the request atomically, once per Project, draft ID and vacancy. Replay the same operation on reconnect using the same durable vacancy identity. Two open devices, remounts, and duplicate events return the same receipt. On a recoverable send failure retry through the host’s bounded delivery path with the same ID. A refusal remains visible. Show “Asked” only after the host confirms the request reached its routing queue and supplies the named recipient. Only an explicit assignment and subsequent draft-scoped heartbeat or activity from the assigned session can produce “Assigned” and “Here” respectively. On loss of freshness show status unavailable until rechecked, then resume from the authoritative assignment. Project and draft identity checks prevent late responses moving the wrong panel.

The request carries only the draft reference, vacancy and requested role. It goes through the existing authority boundary for routing to the coordinator. Sharing and agent access checks govern the handover of any draft content. The assignment request itself grants no access, creates no executable Action, and starts no Plan or worker. If launch requires separate authority, the request can still wait in the coordinator’s queue with its recorded status. [Draft authority and consent](../../loop.md#a-projects-draft-design-and-draft-plan) · [Constitution](../../../CONSTITUTION.md)

## Screen reader and voice

| Moment | Screen reader | Voice |
| --- | --- | --- |
| Focus an empty field | Programmatic label “What to keep.” Associate the type description and the full “Arcadia recommends [text]. Press Space or use Use recommendation to insert it” message with the field. Use one accessible source for the recommendation so visual placeholder styling does not read it twice. Read examples as “Example: [text].” | With this draft in shared focus, “Read the recommendation” reads the current type and exact text, or says no recommendation is available. Caption both outcomes. |
| Accept | Native **Use recommendation** works by keyboard and screen-reader activation even if Space is captured. Return focus to the field after button use. Announce once, politely, “Recommendation inserted. You can edit it before adding.” Keep the field’s actual value available for review. | “Use recommendation” applies to the confirmed draft and selected type in shared focus. It inserts into the active editor only when empty. Show the heard command and caption the same short read-back. If focus or the recommendation has changed, say which prerequisite is missing and leave the text intact. “Undo insertion” reverses it while undo is available. Dictation remains text input. |
| Presence changes | Keep a readable row after the heading. Use the shared polite announcer only for meaningful new states of the active draft, including the first receipt, assignment, meaningful activity change, refusal and departure. Coalesce rapid changes and deduplicate per draft event across surfaces. Skip heartbeats, reconnect replays and focus changes. Focus remains where it was. | “Who’s on this draft?” reads the same current status, identity, role, activity or request recipient. “Asked Rowan, Coordinator, to assign a designer” and “Iris, Designer, is writing the draft controls” are example replies. Caption them. Routine changes update the row without unsolicited app speech. |

## Visual roles and proof

| Element | Existing app treatment |
| --- | --- |
| Panel and field | Follow the shared form-control treatment. Use `surface.panel`, `surface.sunken`, `line.subtle` for the control edge, `line.strong` on hover and `line.focus` for keyboard focus. Use `ink.primary` for entered text and full-opacity `ink.muted` for the empty-field prompt inside the panel. [Screen patterns in DESIGN.md §5a](https://github.com/pmark/arcadia/blob/a41220c79/DESIGN.md#5a-screen-patterns) |
| Description and controls | `type.small` for descriptions and field text, `type.label` for control captions and status words, `space.gap.related` between related elements, `space.gap.group` between the presence and editor groups, `radius.control` and `size.target.min` for controls. |
| Agent and activity | Existing `Insignia` and `StatusGlyph` shape vocabulary. Use `status.unknown`, `working`, `waiting`, `idle` and `failed` for glyphs and semantic ink for text. Use the static glyph under reduced motion and the app’s panel treatment under reduced transparency. |

The app’s visual guide is `DESIGN.md` and the light/dark token pair, including the form patterns on `main` at `a41220c79`. The UX guide supplies quiet, captioned and keyboard-complete interaction rules. Iris has high confidence in the placement and labels because the app already renders one shared panel, an announcer and persona insignia. Draft-specific recommendation, assignment and activity data need implementation proof. The design uses the project guides directly and has no reviewed UI field guide or independent usability evidence. [DESIGN.md](../../../DESIGN.md) · [Tokens](../tokens/base.tokens.json) · [Dark tokens](../tokens/base.dark.tokens.json) · [UX vision](../UX-VISION.md)

## Ellis’s build brief

1. Extend `DraftView` or its draft-scoped read model with recommendations and authoritative presence, then connect the host’s idempotent assignment request to opening the draft. Reuse the existing draft stream and polling fallback. Presence and recommendation updates must be observable even when the draft item revision has not changed. Keep event versions separate from write base revisions. Start with a test opening one unassigned draft twice concurrently, expecting one acknowledged request to Rowan and zero launched workers. Check that read-only viewers and unresolved assignment reads produce zero requests. Cover an already assigned draft, a reconnect and an assignment release.
2. Update `DraftPanel` and its add editor with the layout, four descriptions and guarded insertion. Reuse the existing announcer and spoken command path. Test all four type examples, exact insertion by key and button, no Add before explicit submission, undo, IME and held Space, stale updates, and text preservation across type and presence changes.
3. Before shipping, run the same fixture on phone and laptop in light and dark with 200% zoom and reduced motion. With VoiceOver and keyboard, open the draft and accept by button and Space, then verify a request receipt and Iris joining are announced once without moving focus. With the microphone, use “Read the recommendation,” “Use recommendation,” and “Who’s on this draft?” Verify matching captions with sound off. Reconnect while making changes on a second device and verify a single request, current presence and preserved editor text.
