/**
 * Archive, restore and permanent delete of a firm (docs/SAAS_PLAN.md step 4, migration 20261220_firm_archive_notes) against the real local
 * database. WRITES test rows: test_ws_kit refuses anything but archos_remed* / archos_cr_test. Section [3] deletes firms left behind by other
 * suites, as the platform role, inside transactions that are always rolled back.
 */
import { prisma, check, expectError, summary, mkFirm, mkUser, mkProject, mkTask, uid, deleteFirmNow, asRole, daysAgo } from "./test_ws_kit";
import { PlatformService } from "./src/services/platform.service";
import { FIRM_TABLES, KEPT_TABLES, purgeFirm } from "./src/services/firm-data";
import { getAuthContext } from "./src/services/auth.service";
import { addDays, dayText, todayInIndia } from "./src/lib/subscription";
import { deletableFrom, mayDelete } from "./src/lib/firm-archive";

const actor = { id: "test-admin", email: "tester@platform.local", ip: "10.0.0.1" };
const status = (code: number, text = "") => (e: any) => e?.statusCode === code && e.message.includes(text);
const ROLLBACK = new Error("rollback");

async function main() {
  console.log("[1] Dates");
  check(deletableFrom("2026-12-11T10:00:00Z") === "2027-01-10", "30 days after the day it was archived");
  check(deletableFrom("2026-12-10T20:00:00Z") === "2027-01-10", "counted in India time");
  check(!mayDelete("2026-12-11T10:00:00Z", "2027-01-09") && mayDelete("2026-12-11T10:00:00Z", "2027-01-10") && !mayDelete(null, "2099-01-01"), "not a day early, never without archiving");

  console.log("[2] Archive, restore, delete");
  const firm = await mkFirm(), admin = await mkUser(firm.id, "admin");
  await getAuthContext(admin.id);
  await expectError(() => PlatformService.deleteFirm(actor, firm.id, firm.name), status(409, "Archive the firm first"), "a working firm cannot be deleted");
  await expectError(() => PlatformService.archiveFirm(actor, firm.id, " "), status(400), "archiving needs a reason");
  await PlatformService.archiveFirm(actor, firm.id, "Left for another tool");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "FIRM_SUSPENDED", "its people are out at once");
  await expectError(() => PlatformService.archiveFirm(actor, firm.id, "again"), status(409), "it cannot be archived twice");
  await expectError(() => PlatformService.setFirmStatus(actor, firm.id, "ACTIVE"), status(409, "Restore"), "nor activated while archived");
  await expectError(() => prisma.firm.update({ where: { id: firm.id }, data: { status: "ACTIVE" } }), () => true, "the database refuses that too");
  await expectError(() => PlatformService.deleteFirm(actor, firm.id, firm.name), status(409, dayText(addDays(todayInIndia(), 30))), "it says from when it can be deleted");
  await PlatformService.restoreFirm(actor, firm.id);
  await expectError(() => PlatformService.restoreFirm(actor, firm.id), status(409), "restoring twice is refused");
  await expectError(() => getAuthContext(admin.id), (e) => e.message === "FIRM_SUSPENDED", "a restored firm stays suspended");
  await PlatformService.setFirmStatus(actor, firm.id, "ACTIVE");
  check((await getAuthContext(admin.id)).firmId === firm.id, "until it is activated");
  await PlatformService.archiveFirm(actor, firm.id, "Really left");
  await prisma.firm.update({ where: { id: firm.id }, data: { archivedAt: daysAgo(31) } });
  await expectError(() => PlatformService.deleteFirm(actor, firm.id, "wrong"), status(400, "does not match"), "the name must be typed");
  await expectError(() => PlatformService.deleteFirm(actor, firm.id, undefined), status(400), "also by a script");
  await PlatformService.deleteFirm(actor, firm.id, firm.name);
  check(!(await prisma.firm.findUnique({ where: { id: firm.id } })), "then it is gone");
  const log = await prisma.platformAuditLog.findMany({ where: { firmId: firm.id }, orderBy: { createdAt: "asc" }, select: { action: true } });
  check(log.map((l) => l.action).join() === "firm_archived,firm_restored,firm_activated,firm_archived,firm_deleted", "and every step is in the log");

  console.log("[3] Nothing blocks the delete and nothing stays behind");
  const withFirmId = (await prisma.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'firmId'`).map((r) => r.t);
  const known = new Set(FIRM_TABLES.map((t) => t.table));
  const missing = withFirmId.filter((t) => !known.has(t) && !KEPT_TABLES.includes(t));
  check(missing.length === 0, `every table with a firmId is on the list${missing.length ? `: ${missing.join(", ")} is not` : ""}`);
  // Tables no other suite leaves rows in.
  const full = await mkFirm(), lead = await mkUser(full.id, "team_lead"), { project } = await mkProject(full.id, lead.id, [lead.id], { stage: true });
  const task = await mkTask(full.id, project.id, lead.id), now = new Date(), firmId = full.id;
  await prisma.taskAssignmentOverride.create({ data: { firmId, taskId: task.id, teamLeadId: lead.id, assigneeId: lead.id, requestedDueDate: now, requiredLeadTimeDays: 3, actualLeadTimeDays: 1, reason: "x" } });
  await prisma.taskRevision.create({ data: { firmId, taskId: task.id, revisionNumber: 1, reviewerId: lead.id, feedback: "x" } });
  await prisma.timeLog.create({ data: { firmId, userId: lead.id, projectId: project.id, startTime: now } });
  await prisma.firmHoliday.create({ data: { firmId, name: uid("Holiday"), date: "2026-12-25" } });
  await prisma.projectDraft.create({ data: { firmId, userId: lead.id, data: {} } });
  await prisma.firmNote.create({ data: { firmId, text: "x", createdBy: actor.email } });
  const rowsOf = ({ table, via }: (typeof FIRM_TABLES)[number]) => (via ? `"${via.column}" IN (SELECT "id" FROM "${via.parent}" WHERE "firmId" = $1)` : `"firmId" = $1`);
  const firmOf = ({ table, via }: (typeof FIRM_TABLES)[number]) =>
    via ? `SELECT p."firmId" AS f, count(*) AS n FROM "${table}" c JOIN "${via.parent}" p ON p."id" = c."${via.column}" GROUP BY 1` : `SELECT "firmId" AS f, count(*) AS n FROM "${table}" GROUP BY 1`;
  const firms = new Map<string, string[]>();
  const empty: string[] = [];
  for (const t of FIRM_TABLES) {
    const [top] = await prisma.$queryRawUnsafe<{ f: string }[]>(`SELECT f FROM (${firmOf(t)}) x WHERE EXISTS (SELECT 1 FROM "Firm" WHERE "id" = f) ORDER BY n DESC LIMIT 1`);
    if (top) firms.set(top.f, [...(firms.get(top.f) ?? []), t.table]); else empty.push(t.table);
  }
  let ok = 0;
  for (const [id, covers] of firms) {
    try {
      await asRole("archos_platform", null, async (tx) => {
        const childIds = new Map<string, string[]>();
        for (const t of FIRM_TABLES.filter((x) => x.via)) {
          childIds.set(t.table, (await tx.$queryRawUnsafe(`SELECT "${t.via!.column}" AS id FROM "${t.table}" WHERE ${rowsOf(t)}`, id)).map((r: any) => r.id));
        }
        await purgeFirm(tx, id);
        for (const t of FIRM_TABLES) {
          const [{ n }] = t.via
            ? await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t.table}" WHERE "${t.via.column}" = ANY($1::text[])`, childIds.get(t.table))
            : await tx.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${t.table}" WHERE "firmId" = $1`, id);
          if (n) throw new Error(`${n} rows left in ${t.table}`);
        }
        throw ROLLBACK;
      });
    } catch (e: any) {
      if (e === ROLLBACK) ok++; else check(false, `firm ${id} (${covers.join(", ")}): ${String(e.message).slice(-300)}`);
    }
    if (!(await prisma.firm.findUnique({ where: { id }, select: { id: true } }))) throw new Error("a rolled back delete was saved");
  }
  check(ok === firms.size, `${ok} of ${firms.size} firms with the most data in ${FIRM_TABLES.length - empty.length} tables delete cleanly as the platform role`);
  check(empty.length === 0, `every table was tried with real rows${empty.length ? `: not ${empty.join(", ")}` : ""}`);
  await deleteFirmNow(actor, full.id);
  await expectError(() => asRole("archos_app_role", [...firms.keys()][0], (tx) => tx.firmNote.findMany()), () => true, "a firm's own database role cannot read the notes about it");

  process.exitCode = summary("archive and delete") ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
