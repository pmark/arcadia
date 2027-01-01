# One conversation with Coe, across every project

Status: **draft for the plan step "Design the one conversation"** (2027-01-01). Nothing here is built or approved.
The step's worker checks it against the app as it is then, changes what no longer fits, and finishes it.

The operator talks to one coordinator about everything. Arcadia works out which project each message belongs to, shows
where it went, and lets the operator move it. Messages stay stored with their own project.

- Sketch: [one-conversation.html](../prototypes/one-conversation.html), drawn with the app's own styles. Serve the
  repository root and add `?state=talk`, `idea`, `unclear`, `move`, `moved`, `none`, `find` or `stuck`, and
  `&scheme=dark`. Its projects and messages are invented.
- The sketch says Coe. The app shows the name set in Settings, Agent names.

## Where it lives

It opens from the message box that is already on the screen. The box stays where it is and the conversation rises above
it. On a phone it fills the screen. At 1440 px it is a 520 px column on the right, and the screen behind stays usable.
Close returns to the same place.

It adds no screen to check and no count. It replaces the separate Talk page (`views/ZenTalk.tsx`) and the floating
companion's conversation, so there is one way to talk, not three. A project's room stays. It shows the same stored
messages for that project only.

| Part | Built from |
|---|---|
| Message box, question with choices | `components/AskBox.tsx` with no project set |
| Message, reply, day | `Message` and `dayWords` in `views/Conversation.tsx` |
| Project and thread over a message | `components/ThreadMark.tsx`, with the project's name added |
| Move and Undo | `views/RoutedPair.tsx`, with other projects added |
| Start under an idea | `components/StartIdea.tsx` |
| Find | `findMessages` in `views/Conversation.tsx`, grouped by thread |

## What each state does

**A message (`talk`).** The line above it names the project in bold, then the thread. It wraps and is never cut. It
opens the thread. It shows once for a run of messages in the same thread, as thread marks do today. When Arcadia had to
work out what "that" meant, the reply says how it read it.

**Move (`move`, `moved`).** Move sits beside the time of the newest message the operator sent. On an older one it
appears on tap, on hover and on keyboard focus. It offers recent threads first, each with its project, then a new thread,
then No project. Typing finds any other. Moving takes the message and any reply to it along, and
leaves no copy. If that reply was about the wrong thread, the coordinator answers again in the new one, and the sketch
shows only the new answer. The confirmation says what
happened to work that had already begun, and Undo puts it back.

**An idea (`idea`).** It gets its own thread and one button, Start. The reply says nothing has started.

**The project is unclear (`unclear`).** The question appears over the box and the message waits in it. Nothing is sent,
started or changed until the operator chooses. The likeliest projects come first, at most two, then Another project and
No project. Writing a clearer message answers it too.

**It fits no project (`none`).** The line says No project. The message is kept in the coordinator's own record, never in
a project chosen by guess, and no project's work can read it. Move files it later. If it becomes work, Start first asks
which project, or offers a new one.

**Work that couldn't be picked up (`stuck`).** Arcadia saves the work and tries again once by itself, silently. Only if
that fails does one message arrive, in the same thread: what is safe, what isn't known, and the choices. It never says
session, context or handoff. It makes no card and sends no ping.

## Finding an older thread

Press the glass, or say "find the press kit". Results are threads, not single messages: the thread's name, its project,
when it was last used, and the line that matched. Choosing one opens the conversation at that place. The box then shows
what it is about, as it does today, until the operator removes it. Asking "where did we land on the press kit?" works
too: the answer links to the thread.

## Privacy between projects

Seeing every project in one place is for the operator. An agent answering about one project gets that project's messages
only. Something from another project is added only when the operator's message names it or can't be answered without it:
just that part, never the other project's history, and the reply says where it came from. Arcadia decides this before the
agent starts; the agent can't fetch more. A No project message is read by the coordinator alone.

## Rules it keeps

- Only tokens, the six type sizes and 44 px targets from [DESIGN.md](../../../DESIGN.md).
- Amber appears once, on the thread that waits for a choice.
- Checked in the sketch with a script in Chromium, 2027-01-01: no sideways scrolling at 320, 390 and 1440 px, every control at least 44 px, light and dark.
  Not checked: a real phone, a screen reader, the keyboard open over the box, or real messages.

## To settle when the step runs

1. **The box on the home screen.** Another change is adding a message box that stays in view there. This design
   assumes that box opens the conversation. If it lands differently, change the opening, not the conversation.
2. **Does the stuck message count as needing the operator?** Recommended: yes, once, in the one existing count, because
   the work has stopped. The count itself belongs to the change that merges the overlapping lists.
3. **Where No project messages are stored.** Messages are stored per project today, so the build step has to add one
   record for the coordinator. It must not be a made-up project, or it would appear in the portfolio.
4. **Opening speed.** Load the newest messages first and older ones on scroll. The build step measures it.
