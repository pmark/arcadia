# Workspace backups

The Arcadia workspace holds what no repository has: the database, the loop's
records and conversations, artifacts, assets, coordinator handoffs and
settings. `arcadia backup workspace` copies it to Google Drive, and to iCloud
Drive as well if you choose. A Project's own files are separate: see
`docs/project-backups.md`.

It uses the folders Google Drive for desktop and iCloud Drive already sync on
this Mac. Arcadia never signs in to either.

## Setting it up

```bash
arcadia backup configure           # once: "Arcadia Backups" in your My Drive
arcadia backup workspace           # preview: sizes, and what is left out
arcadia backup workspace --apply   # make a copy now
arcadia backup daily on            # and one every day from now on
```

`arcadia backup configure --icloud` adds a second copy in iCloud Drive. Keep
the backup folder private: records can hold anything an agent wrote down.

## The daily copy

The Operator app looks every hour and makes a copy when the last good one is a
day old. It only runs while the app does. After each daily copy it removes old
ones: the newest 7 stay, and the newest of each of the latest 5 weeks. Google
Drive and iCloud keep what was removed in their own trash for a while. A copy
made by hand never removes anything.

`arcadia backup daily` says how it is doing, and so does the app's Health page.
If there has been no good copy for two days, the app sends a ping, provided its
pings are on (`ARCADIA_PR_FLOW_PINGS=1`).

## What a copy holds

Each copy is a dated folder inside `Arcadia workspace <name>`:

- `database.sqlite3.gz`: the database, copied by SQLite while Arcadia runs and
  checked for damage.
- `files.tar.gz`: the other files.
- `manifest.json`: every file with its SHA-256, and what was left out.

Files of 256 KB or more, other than text, are kept once in `large-files/` and
shared by every copy, so don't delete that folder. Before a copy gets its name,
its archives are unpacked and every file in them is compared, and each file
written to the synced folder is read back. Once a week every big file that the
new copy shares is read back too, and replaced if it was damaged. "Backed up" doesn't mean that the
upload has finished: Google Drive and iCloud show that themselves.

Everything in the workspace is copied except:

- **Keys and sign-ins**, by file name (`.env`, `.pem`, a name ending in `token`
  or `secret`) or because the file holds text shaped like a key. The loop's
  settings are copied without phone-push keys and the ntfy topic. This is a
  safety net, not a guarantee, and the database isn't searched.
- **Git worktrees**, `node_modules` and `.pnpm-store`. Work in a worktree is
  safe once it is committed and pushed.
- **Links**, locks and process ids.

The output lists the keys, worktrees and links that were left out.

Not covered: the repositories, sign-ins kept elsewhere on the Mac, and the Mac
itself. Use GitHub and Time Machine for those.

## Getting it back

```bash
arcadia backup restore "<dated folder>" "<new folder>"
```

This builds the workspace in a new folder and checks every file and the
database. If some big files are damaged, it restores the rest and names them. If an
archive itself is damaged, use another dated folder. It never touches the running workspace. On a new Mac, install Arcadia
and let Google Drive finish syncing first.

To switch to the restored workspace:

1. Quit the Operator app and stop Arcadia's services, so nothing writes to
   either workspace.
2. Rename the old workspace folder and keep it. Move the restored one to the
   old path, because records name files by their full path.
3. Sign in again wherever a key was left out, and turn phone pushes on again
   with `arcadia loop notify`. `manifest.json` lists them under
   `skipped`.
4. Start the services and the app, then check the Health page.

Without Arcadia, the `README.txt` beside the copies says how to unpack one by
hand.
