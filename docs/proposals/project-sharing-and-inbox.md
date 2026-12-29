---
arcadia: v1
type: proposal
project: arcadia
question: Should a Project's share folder and inbox folder come first, with people added by hand in Google Drive, before Arcadia gets a Google sign-in that can change who has access?
---

# Sharing a Project's files, and receiving files

Status: proposal, 2026-12-24. Tracked in #3811. It builds on Project backups (#3810, open in #3812) and
authorizes nothing. Parts marked **depends on #3812** may change with that design.

## The need

The operator wants something like a simple TestFlight for files: add email addresses that can view or
edit a file or folder, a share folder per Project (bandmates on a music Project, for example), and an inbox
folder per Project where people drop files for Arcadia to take in.

## Two findings that set the order

**The folders need no Google sign-in.** #3812 writes through the folder Google Drive for desktop already
syncs. Arcadia can create a share folder and an inbox folder the same way. The operator adds people once
in Google Drive, and everything put in the folder later is shared with them, because
[Drive folders pass their access to what is inside](https://developers.google.com/workspace/drive/api/guides/manage-sharing).

**Only managing people from Arcadia needs a sign-in**, and it is the riskiest part: it can expose private
files. So it comes last, behind its own Decision.

## Three kinds of folder, kept apart

| Folder | Who can do what | Behavior |
|---|---|---|
| **Backups** (#3812) | The operator. Others may view at most. | Dated copies, never changed. |
| **Share** | Named people view or edit. | One living folder. What's in it changes. |
| **Inbox** | Named people add files. | Arcadia copies new files in; it never treats them as instructions. |

**Never give anyone edit access to a backup folder.** An editor can change or delete the copies, and then
they are no longer a backup. For the same reason a share folder is not a backup of itself: an editor's
mistake syncs to everyone. Files that matter in it need a backup set of their own. **Depends on #3812:** sets
hold only files inside the repository today, so this needs a small addition there.

## Piece 1: the share folder

- Preview, then create, one share folder for the Project, outside the folder that holds its backups. A backup
  set may itself be named "Share" or "Inbox", so putting them side by side could give editors a backup
  folder. **Depends on #3812** for the place and naming.
- Print its link and a prepared operator step: open it, press Share, add these people.
- Putting a file in the share folder is publishing it to those people, so an agent does it only when the
  operator asked for that file to be shared. The key and sign-in file check from #3812 applies here too.
- Arcadia says plainly that it can't see who has access.

## Piece 2: the inbox folder

- One `Inbox` folder per Project, or one per person where it matters who sent a file. The synced folder
  doesn't say who added a file. Everyone who can add to a shared inbox can also see and delete what
  others put there.
- Arcadia waits until a file stops changing, copies it to a private holding place for that Project,
  checks the copy, and lists it once: "3 new files for the album". It leaves the original where it is.
- **It can't be plain Ingress.** `arcadia ingress process` hands text files to `arcadia ask` as requests and
  runs enabled Workflows on media. That is right for the operator's own notes and wrong for other
  people's files. The inbox can reuse Ingress's waiting and activity records, but its files never reach Ask,
  a Workflow or an agent's instructions.
- Nothing is opened, unpacked or run on arrival. Large files wait for the operator. A Google Doc arrives as
  a pointer, not its contents, and is listed as such.
- An inbox open to anyone with the link is not offered.

## Piece 3: people, from Arcadia

Add a person with view or edit access, list who has access, and take access away.

| Way | What it takes | Limits |
|---|---|---|
| **A. By hand in Google Drive** (recommended now) | Nothing | A few taps per person, once per folder. |
| **B. Through a coding agent's own Google Drive connector** | The operator's existing sign-in there | Google's [`share_file` tool](https://developers.google.com/workspace/drive/api/reference/mcp/tools_list/share_file) adds people, raises their access and can set an end date. Its page describes no way to lower or remove access. It can also open a file to anyone with the link, which this proposal rules out. Untested here. |
| **C. Arcadia signs in to Google** | A credential Decision | See below. |

If C is chosen later:

- Ask for the narrow [`drive.file` permission](https://developers.google.com/workspace/drive/api/guides/api-specific-auth),
  which reaches only files made or picked through Arcadia's own Google app. Folders made by Drive for desktop don't count, so Arcadia
  would create the share folder through Google, or the operator would pick it once. Full Drive access is a
  "restricted" permission over every file the operator has, and is not proposed.
- A Google app left in "Testing" [signs out after seven days](https://support.google.com/cloud/answer/15549945),
  so setup has to include publishing the app.
- Removing someone is as easy as adding them.

With B or C, every change shows the person, the folder and the access, and waits for the operator's yes.
"Anyone with the link" is never offered.

## Revival trigger for piece 3

The operator has added or removed people by hand on three occasions, or needs to do it from the phone
where Google Drive won't do.

## Question for the operator

**Recommended: folders first, people by hand (A).** It gives bandmates a working folder with no new
credential. The alternative is to go straight to C, which adds a Google setup and a Decision before anyone can share
anything.
