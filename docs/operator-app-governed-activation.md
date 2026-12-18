# Existing Plan approval in the Operator app

Focus (`#/`) reads `GET /api/v1/governed-activations`. It displays
only validated standalone first-activation cards from the fixed `operator-app/`
child of Arcadia's primary operator library (`ARCADIA_OPERATOR_SCRIPT_LIBRARY`
selects the canonical parent, with the same existing default). The child and
parent must not be symlinks. Project library keys and candidate libraries are
refused. Publish Operator-only descriptor pairs and their receipts only in
this child; the unchanged Dashboard enumerates the parent nonrecursively and
cannot resolve child paths as script IDs. Never duplicate these cards at the
parent level. The app directly invokes the shared runner, not the shell launcher. No Loop Plan approval endpoint is used.

Each card displays Project, existing Plan, reviewed revision, first Action,
model, effort, complete ordered queue segment, descriptor SHA-256, authored
authority/effects and local settlement receipt. The explicit approval sends
only `{ id, digest }` to `POST /api/v1/governed-activations`. The host
revalidates the pair, restricts its subtype and compares the exact digest.
The dedicated child validates again and supplies operator context only to the
shared first-activation runner. The runner checks the digest at entry and at
its descriptor read, then retains its existing write fence and replay guards.
Its durable library receipts remain the audit trail; no Loop Plan/tasks,
Session, push, merge or production press is created.

Approval requires an explicit host-owned `ARCADIA_OPERATOR_LOGIN` equal to the
operator's authenticated Tailscale login. It is fail-closed when absent.
The app accepts this identity only from a loopback proxy, requires a `.ts.net`
HTTPS Origin with the exact Host and requires the existing Host/JSON guards.
This relies on Tailscale Serve's documented stripping of inbound identity
headers and insertion of its authenticated user identity. Local host processes
are trusted; exposing this Node listener directly to untrusted local processes
or another proxy is outside this boundary. Pairing supplies no authority.
This PR changes no host environment, Serve rule, service or permission.

Verification: use the authenticated HTTPS Tailnet app, open Focus and compare
every displayed pin to the reviewed descriptor. A different principal, foreign
Origin, missing Origin, extra body field or stale digest must refuse before
mutation. In fixtures, approve once and repeat the exact request: the same
settlement commit and one settlement remain, and origin stays unchanged.
Altered bytes after success refuse while preserving the receipt. Unsafe
publication modes and combined runner types are rejected by the shared validator.
The live MIDI Opener descriptor is neither published nor pressed by these tests.

This change includes the shared runner's optional expected-descriptor digest
fence. Shipping the app alone cannot claim this path is ready: the matching
shared source, bounded host configuration approval and an authorized service
release are prerequisites. After that release, verify the served revision,
authenticated identity and exact card before offering its live approval.

Focus keeps the card small: title, effect, a plain reason when Approve is
off (for example, no `ARCADIA_OPERATOR_LOGIN` on this host), and the full
pin folded behind "Read the full approval". An approval whose receipt says
`succeeded` shrinks to one "Approved" line with the receipt's next step and
a Got it button. "Not now" sets a card aside in this browser by its
descriptor digest; a changed descriptor shows again, and a one-line
"set aside" note brings it back. Focus reads the list again every minute.

A `running` receipt whose writing process is gone (killed at the timeout)
is marked stale, and Approve is offered again; the runner's own lock and
replay guards still apply. Card files that fail validation are listed by id
with the reason rather than dropped. Rowan's turns and Clara's TLDR get the
same cards as plain lines (`apps/web/server/approvalLines.ts`).

The installer's Tailscale step writes `ARCADIA_OPERATOR_LOGIN` (the signed-in
Tailscale login) to app.env beside `ARCADIA_ALLOW_HOSTS`.
