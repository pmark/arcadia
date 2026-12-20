# Workspace backup

This opt-in tool makes dated, checksum-verified local copies of the resolved
Arcadia workspace in existing Google Drive Desktop and iCloud Drive folders on
macOS. It does not schedule backups, connect to cloud accounts, or verify cloud
uploads. It does not back up the Mac, external Git repositories, or separately
hosted Operator app state.

## Preview

From the Arcadia checkout, run

```sh
pnpm workspace-backup
```

The normal workspace resolver selects the workspace. Use `--workspace <path>`
to explicitly select another. Preview lists the scope and file count and writes
no backup. Review the scope before copying. Workspace content can be sensitive
even when filenames do not indicate secrets.

## Save local copies

Create or choose existing folders inside Google Drive Desktop's My Drive and
iCloud Drive in Finder. Use their absolute paths in this command, replacing
the examples with your own paths.

```sh
pnpm workspace-backup --google "/absolute/path/in/My Drive/Arcadia Backups" --icloud "/absolute/path/in/iCloud Drive/Arcadia Backups" --apply
```

The tool checks that each destination resolves inside the expected macOS
provider folder. This checks the local folder location, not account identity or
sync status. A receipt reports each local copy separately. Check the provider's
own interface for upload completion. A failed destination may retain a hidden
partial directory. Successful copies and earlier backups are preserved.

## Coverage and limits

The snapshot includes the SQLite database via SQLite's online backup API,
including committed WAL data. It also includes regular files under
`projects`, `mission_logs`, `artifacts`, `skills`, `prompts`, `reports` and
`inbox`, plus `OPERATOR_CONTEXT.md` when present. Files are read as encountered,
so document changes concurrent with the backup may span different moments.
The database is internally consistent. Hidden files, symlinks and filenames
containing common secret indicators are skipped. This is not a content scan.
The entire config directory, credentials, runtime files and other workspace
files are excluded. Keep required configuration and credentials separately
using your approved secure process. Review sensitive documents before choosing
cloud destinations.

## Verify and restore

Use the snapshot directory printed in the local receipt. Verification checks the
manifest, file hashes and SQLite integrity. Restore requires a new absolute
directory outside the snapshot and never overwrites an existing directory.

```sh
pnpm workspace-backup --verify "/absolute/path/to/arcadia-snapshot"
pnpm workspace-backup --verify "/absolute/path/to/arcadia-snapshot" --restore "/absolute/path/to/new-isolated-restore"
```

The restored directory is a verified recovery copy of the covered files.
It is not automatically activated as a workspace. Reconstruct excluded
configuration securely and review the copy before any separate activation.
If restore fails, inspect the newly created target before retrying with a
different directory. Checksums detect corruption and do not authenticate a
snapshot against deliberate modification.

For an isolated rehearsal, initialize a separate workspace using
`pnpm arcadia init <new-workspace>`, then stop any processes using that
workspace before transferring the verified recovery copy into it. Preserve
the recovered `database/arcadia.sqlite3` and covered directories. Review the
generated `config/arcadia.json`, intent and template registries, coding-agent
profiles, provider adapters and Ask rules against your approved configuration.
Restore any required credentials separately through the approved secure process.
Do not point the running host at the rehearsal workspace until its configuration
and recovered data have been reviewed. External repository paths in the database
may still refer to the original host.
