# Production record, 2026-12-22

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
