# Production record, 2026-12-22

## Calendar release (supersedes the API and web checkpoints below)

- CloudRun qleda-api-126, build 2620603869: v125 isolated package plus
  only the apps/api/src/server.ts delta of a67ddec. Keep the archive
  verifier provisioned separately. Do not deploy the entire development tree.
- Web: run `node releases/calendar-entry.mjs OUTPUT_DIRECTORY` at this
  revision after installing locked dependencies. The builder verifies the
  production bundle fingerprint, preserves its UI, and incorporates only
  the calendar refresh, navigation and five-tap changes. Use the original
  web-20261211 assets, then overlay assets/index-01f4a7f5c1c9.js and index.html
  in that order. The previous JS remains available for reverting the HTML.
- No changes to the database, scheduled jobs, keepalive or API settings.

## Recovery checkpoints

Branch HEAD is a development candidate, not a production deployment. Select
the specific component below. Do not run legacy startup or cleanup scripts
against a production database when comparing versions.

| Checkpoint | Component | State on 2026-12-22 |
| --- | --- | --- |
| `abd8d1b` | API, qleda-api-125 (build 2620598857) | Released. Backup only; the dashboard no longer runs expiration deletion. |
| `c6f9551` | Windows launcher | Installed separately. Exit-code logging fix, no API redeployment. A manual check is not proof of a scheduled run. |
| `ac1ddb7` | Offline recovery tools | Isolated MySQL import and readback, not a production restore. |
| `d4a5662` | Portal authorization adapter | Tested offline. Not enabled; requires verified sessions and server-side grants before rollout. |
| `71197f4`, `11d71fa` | Exam transactions and upcoming schedule | Tested offline. Release compatible API before integrating the web changes with the actual production frontend. |
| `4f12e08`, `4f13d44` | Subtask date reads and timing | Tested offline. No production latency or billing result implied. |

The v125 API release did not replace the static frontend or keepalive function.
See [archive operations](../operations/archive/README.md) for verifier handling.
Never commit signing material, data snapshots, personal records or uploads.
Restoring code does not restore deleted records.

## Pre-fix baseline (comparison only)

The first commit on codex/production-20261222 records the pre-fix state.

- API: qleda-api-124, build 2616524831, package 1796440905, built from TypeScript
  with Dockerfile.api. The source ZIP SHA-256 was
  2EF480F434E1DD26BF6A4CB213865A1B08471A3A6CC85CEA0564DBA163284824.
  The original dist directory was stale and is deliberately excluded.
- Frontend: the immutable production entry and bundled assets are under
  web-20261211. To reconstruct the static site into an empty directory, copy
  that directory's contents and add pdfjs/, winter-cabin-diorama.png and
  winter-cabin-diorama-v8.png from apps/web/public. 406 files in total.
  The JS SHA-256 is 5EEE786A73F772BE14695262BF128A628F957120285B60252B43C3BBA311D9BE.
  apps/web/src is the editable development tree, NOT a byte-identical rebuild
  of that release. The unused legacy selector keeps its old env-only setting.
- Keepalive: live function source, trigger toronto-day-hourly,
  cron 0 0 0-10,20-23 * * * * (UTC+8); code applies the Toronto schedule.
- Never restore credentials from Git. Reuse the target service's protected
  settings. This is a code backup, not a backup of MySQL or private storage.
- Warning: v124 can delete expired teaching tasks after serving the dashboard
  even if the PC did not back up. Compare in isolation, not against a live DB.
  Historical notes or scripts are not authority for a production deployment.
