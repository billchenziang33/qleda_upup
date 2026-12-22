# Verified teaching archive

The dashboard no longer runs expiration deletes. Manual task operations are unchanged.
This release is backup-only. The signed route is not given a transaction
and returns 403 for a signed commit. The Windows runner refuses apply mode and
requires the server to report backup-only. No database schema changes.
Calendar tables are out of scope.

## Windows setup and deployment sequence

1. With approval, as the scheduler's Windows account run
   `node operations/archive/windows.mjs --self-test`, then `--init` once.
   Windows DPAPI protects the signing key for this account. Never copy
   archive-key.dpapi to CloudRun, Git or the archive. Do not run the script
   as another account or point it at an untrusted checkout.
2. Copy only %LOCALAPPDATA%/QULEDA-Archive/archive-verifier.pem into
   apps/api/assets/ in the isolated deployment package. Verify the existing
   service, settings and source manifest before release. Absent verifier
   means all maintenance requests are denied. The dashboard stays non-destructive.
3. Run `node operations/archive/windows.mjs --backup-only "PATH"`.
   Check the exit code, manifest and extracted files. An empty candidate set
   is not a live end-to-end test. Do not use dashboard as a cleanup signal.
   For a manual verification only, append `--include-next-day` to also
   copy tomorrow's candidates. The manifest marks these early backups.
4. Copy client.mjs and windows.mjs to qleda_archive_signed_20261222 beside
   the scheduled launcher. Use run-backup-only.cmd as the launcher template.
   Normal selection uses a strict UTC date cutoff (< today minus 2 days for
   completed, < today minus 5 for other known teaching statuses). The batch
   is written, fsynced, closed, reopened and checked, then checked again
   after renaming. Unchanged eligible tasks may be backed up on multiple days.
   Monitor disk space, clock sync and the scheduled exit code.

Read retries cover transient HTTP errors and network failures.
The transaction path is for isolated tests only. Enabling cleanup requires
separate approval and another code release, not a command-line switch.
Unrecoverable, unsupported or missing file bytes stop the batch. Snapshot
JSON retains original names, metadata, attachment bytes, exports and scoped
task audit rows. Extracted copies are numbered to avoid untrusted filenames.
Keep all backups in a private, backed-up location outside Git.

The last fail-closed rollback is db7c976, not the old v124.
For tests run npm ci, npm run build -w apps/api, then node
--experimental-test-module-mocks --test apps/api/src/*.test.mjs
apps/web/src/*.test.mjs operations/archive/*.test.mjs on Node 22, without
database credentials. All integration fixtures are synthetic and local.

## Full recovery drill (separate from scheduled task backups)

Run `node operations/archive/restore-native.mjs PRIVATE_BACKUP MYSQL_HOME`
on Windows with a trusted MySQL 8.0 distribution and a private logical capture.
This tool cannot target an existing server. It creates a new rehearsal directory,
uses an unpredictable shared-memory channel, checks that networking and file
imports are disabled, imports the captured schema subset and rows, compares
all ordered row digests, and shuts down its own server. Preserve the capture
and readback.json privately. The data directory contains sensitive data, too.

The capture format is deliberately narrow. schema.json records ordered
information_schema tables, columns, indexes and foreign keys. Each table's
JSON file contains ordered {b,h} pairs: canonical Base64 and SHA-256 of the
UTF-8 MySQL JSON_ARRAY of all columns, ordered by the primary key. capture.json
version 1 records {t,n,sig} per table (name, count and uppercase hex XOR of
the first 15 hex digits of each SHA-256). Only finalize after pre/post
counts, fingerprints and metadata agree. This check detects ordinary drift;
separate read queries are NOT a transactional snapshot or point-in-time recovery.
objects.json contains {key,size,etag,modified} for the qleda/ prefix. Store
its contents under objects/ without that prefix. Compare the listing before
and after download and reject missing or unsupported multipart ETags.
Run only against a trusted, locally captured directory. The checks detect
corruption, not malicious replacement of both data and checksums.
The scheduled teaching backup does not produce a full database capture.
