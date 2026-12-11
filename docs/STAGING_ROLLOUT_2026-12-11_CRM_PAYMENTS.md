# Staging release, 2026-12-11: clients, leads and payment schedules (DONE)

- From 7a9f10e to **01a8540** (TASKS.md rows 175 to 178). Owner's go: "Release Steps 1 and 2". Production was not part of it.
- Migrations: `20261221_clients_leads`, `20261222_payment_schedule` (35 in total). Rehearsed twice in one transaction on archos_staging before,
  0.2 s, rolled back, structure and row counts identical. Only change to existing rows: 5 clients lost the made-up email no-email@example.com.
- Backups in /var/backups/archos_staging: `archos_staging_pre_crm_20261211_132928.dump` (read in full), `release_prev_7a9f10e_20261211_132928.tgz`,
  `next_prev_7a9f10e_20261211_132928`, `rowcounts_before_20261211_132928.txt`.
- BUILD_ID cQABG8LOi5jD4NRZWqqP0. Health 200 one second after the restart, no new line in the error log, archos-prod and EL SCORE not restarted by it.
- Checked on the server as Admin, Team Lead and Staff of archdemo and Admin of z-plus-studio: Finance overview, payments, leads, clients, alerts,
  who is refused, and that one firm cannot see the other's rows (test rows rolled back).
- CRM and FINANCE switched on for `archdemo` only (owner: "Use archdemo"), logged in PlatformAuditLog. Undo: take both out of its modules in Super Admin.
- Not checked: the new screens on staging in a browser. The templates of archdemo have no payment stages, so nothing is suggested there.

Rollback: extract release_prev over /opt/archos-staging, restore the .next copy, `npx prisma generate`, `pm2 restart archos-staging`. The old code
runs on the new database. A database restore discards everything written after the dump.
