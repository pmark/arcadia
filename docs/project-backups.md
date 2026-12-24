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
stays within one folder and `**` crosses folders. Links are skipped. A set
that matches something that looks like a key or a sign-in file (`.env`,
`.p8`, `.pem`, "secret") is refused, and nothing is copied.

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
its name. Files that haven't changed since the latest copy aren't copied
again. Arcadia never overwrites or deletes an earlier copy.

"Backed up" means the copy is in the synced folder and matches the original.
Google Drive uploads it in the background. A file without a link in `arcadia
backup links` hasn't reached Google Drive yet; a link means Drive knows the
file, and a large one may still be uploading.

## Sharing

A link opens only for people the file is shared with, and new copies start
private. Sharing publishes the files, so it is the operator's decision and is
done in Google Drive. Share a set's folder (the first link that `arcadia
backup links` prints) and its later copies are shared the same way.

## Not covered

This doesn't back up the Arcadia workspace itself, such as its database, and
nothing runs on a schedule.
