# Project backups to Google Drive

Some files a Project needs never go into Git: store videos, screenshots,
recordings, exports. `arcadia backup` copies them to Google Drive and prints
links to them.

It uses the folder Google Drive for desktop already syncs on this Mac.
Arcadia never signs in to Google, holds no Google credential and never changes
who can open a file.

## Once per workspace

```bash
arcadia backup configure             # "Arcadia Backups" in your My Drive
arcadia backup configure "<folder>"  # or any other folder inside Google Drive
```

The choice is kept in the workspace's `config/arcadia.json`:

```json
{ "backup": { "googleDrive": { "folder": "/Users/you/Library/CloudStorage/GoogleDrive-you/My Drive/Arcadia Backups" } } }
```

## Once per Project

Commit `.arcadia/backup.json` to the Project's repository. Each set gets its
own folder in Google Drive, so put files that you'd share with different
people in different sets.

```json
{
  "format": "arcadia-project-backup-v1",
  "sets": [
    { "name": "Store media", "include": ["build/store-video/*.mp4", "fastlane/screenshots/**/*.png"] }
  ]
}
```

Paths are relative to the repository, and may name files Git ignores. `*`
stays within one folder and `**` crosses folders, so a whole folder is
`folder/**`. Links, and other checkouts inside this one, are skipped. If a set
matches something that looks like a key or a sign-in file (`.env`, `.p8`,
`token.json`, a private key inside a text file), the run is refused and
nothing is copied. That check is a safety net, not a guarantee: name the files
you mean, and read the preview.

## Backing up

From the Project's checkout, or the worktree that has the files:

```bash
arcadia backup run           # preview: what would be copied
arcadia backup run --apply   # copy it
arcadia backup links         # links to the latest copy
```

`--repo <path>` reads another checkout, `--set <name>` picks one set and
`--json` prints JSON.

Each copy is a new dated folder,
`<folder>/<project>/<set>/2026-12-24/`, with a `backup-manifest.json` of
SHA-256 hashes. Every file is read back and compared before the folder gets
its name. A set in which nothing changed isn't copied again, once every file in
the latest copy has been read and still matches; if one file changed, the whole
set is copied. Arcadia never overwrites or deletes an earlier copy. A run that
is killed partway can leave a hidden `.partial-` folder, which is safe to
delete.

"Backed up" means the copy is in the synced folder and matches the original.
Google Drive uploads it in the background. A file without a link in `arcadia
backup links` hasn't reached Google Drive yet; a link means Drive knows the
file, and a large one may still be uploading.

## Sharing

A link opens only for people the file is shared with. A copy has the sharing of
the folder it lands in: private, until someone shares that folder. Sharing
publishes the files, so it is the operator's decision and is done in Google
Drive.

Sharing a set's folder (the first link that `arcadia backup links` prints)
covers its later copies too: from then on, every `arcadia backup run --apply`
for that set publishes to those people. Give people view access only: an editor
could change or delete the copies. To share one copy only, share its dated
folder or a single file.

## Not covered

This doesn't back up the Arcadia workspace itself, such as its database:
`docs/workspace-backup.md` covers that. Project backups don't run on a
schedule.
