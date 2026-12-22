# Verified teaching archive

The dashboard no longer runs expiration deletes. Manual task operations are unchanged.
Only the signed maintenance route may expire a teaching task, after checking a
fresh disk receipt for that exact task ID and snapshot digest. No database
schema changes. Calendar tables are out of scope.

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
4. After approval only, use `--apply "PATH"` in the existing scheduled job.
   Each eligible task has a strict UTC date cutoff (< today minus 2 days for
   completed, < today minus 5 for other known teaching statuses). The signed
   confirmation is issued only after every snapshot and attachment in the
   batch has been written, fsynced, closed, reopened and checked. A second
   verification of the individual snapshot immediately precedes its receipt.
   The API re-reads and locks that task and related records, compares the
   complete snapshot digest and makes an atomic, narrowly scoped deletion.
   The signing account must be trusted: a remote server can verify signatures,
   not independently observe a physical disk. Monitor disk space and clock sync.

Read retries cover transient HTTP errors and network failures. Never retry
an uncertain commit blindly. If the response is lost, retain the entire
verified directory and inspect the audit event before resolving the outcome.
Partial batches never authorize deletion. Confirmations are per task: an
earlier successful transaction is not rolled back if a later one conflicts.
Unrecoverable, unsupported or missing file bytes stop the batch. Snapshot
JSON retains original names, metadata, attachment bytes, exports and scoped
task audit rows. Extracted copies are numbered to avoid untrusted filenames.
Keep all backups in a private, backed-up location outside Git.

Disable scheduled commits or remove the verifier in a subsequent package to
pause deletion. The last fail-closed rollback is db7c976, not the old v124.
For tests run npm ci, npm run build -w apps/api, then node
--experimental-test-module-mocks --test apps/api/src/*.test.mjs
apps/web/src/*.test.mjs operations/archive/*.test.mjs on Node 22, without
database credentials. All integration fixtures are synthetic and local.
