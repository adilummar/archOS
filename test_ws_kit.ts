/**
 * Shared fixtures and assertions for the work-session test suites (test_work_session_lifecycle_m1.ts,
 * test_db_guards_m5.ts, test_resolution_declarations_m6.ts).
 *
 * SAFETY: refuses to run unless DATABASE_URL points at the disposable local database named `archos_remed*`.
 * Run with:  DATABASE_URL=... PLATFORM_DATABASE_URL=... npx ts-node --transpile-only -O '{"module":"commonjs","moduleResolution":"node"}' -r tsconfig-paths/register <file>
 */
import { PrismaClient } from "@prisma/client";
import type { AuthContext } from "./src/services/auth.service";

const url = process.env.DATABASE_URL || "";
if (!/@(localhost|127\.0\.0\.1):\d+\/archos_(remed|cr_test)[a-z0-9_]*\?/.test(url)) {
  throw new Error("REFUSING TO RUN: DATABASE_URL must be the disposable local database archos_remed* or archos_cr_test");
}

export const prisma = new PrismaClient();

let passed = 0;
let failed = 0;
const failures: string[] = [];
export function check(cond: unknown, label: string) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    failures.push(label);
    console.log(`  FAIL  ${label}`);
  }
}
export async function expectError(fn: () => Promise<unknown>, test: (e: any) => boolean, label: string) {
  try {
    await fn();
    check(false, `${label} (expected an error, none thrown)`);
  } catch (e: any) {
    const ok = !!test(e);
    if (!ok) console.log(`        got: ${e?.code ?? ""} ${e?.statusCode ?? ""} ${String(e?.message).slice(0, 160)}`);
    check(ok, label);
  }
}
export function summary(name: string) {
  console.log(`\n=== ${name}: ${passed} passed, ${failed} failed ===`);
  if (failed) console.log("FAILED:\n - " + failures.join("\n - "));
  return failed;
}

let seq = 0;
const run = Date.now().toString(36);
export const uid = (p: string) => `${p}_${run}_${++seq}`;
export const ctxOf = (u: { id: string; firmId: string; role: string }): AuthContext => ({ userId: u.id, firmId: u.firmId, role: u.role });
export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
export const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

export async function mkFirm(opts: { attendance?: boolean } = {}) {
  const id = uid("firm");
  return prisma.firm.create({
    data: {
      id, name: id, slug: id, address: "x", phone: "1", email: `${id}@t.local`,
      enabledFeatures: opts.attendance === false ? ["DASHBOARD", "PROJECTS", "TASKS", "STAFF"] : ["DASHBOARD", "PROJECTS", "TASKS", "STAFF", "ATTENDANCE"],
    },
  });
}
export async function mkUser(firmId: string, role: "admin" | "team_lead" | "staff" | "accounts", name?: string) {
  const id = uid(role);
  return prisma.user.create({ data: { id, firmId, email: `${id}@t.local`, name: name ?? id, role, passwordHash: "x", designation: "Designer" } });
}
export async function mkProject(firmId: string, teamLeadId: string | null, memberIds: string[], opts: { stage?: boolean } = {}) {
  const id = uid("prj");
  const project = await prisma.project.create({ data: { id, firmId, name: id, teamLeadId, status: "active" } });
  for (const userId of memberIds) await prisma.projectStaff.create({ data: { projectId: id, userId, status: "active" } });
  const stage = opts.stage ? await prisma.projectStage.create({ data: { projectId: id, name: "S1", order: 1, status: "in_progress" } }) : null;
  return { project, stage };
}
export async function mkTask(firmId: string, projectId: string, assigneeId: string | null, status = "todo", stageId?: string | null) {
  const id = uid("task");
  return prisma.task.create({ data: { id, firmId, projectId, assigneeId, assignerId: assigneeId, title: id, status, stageId: stageId ?? null } });
}
/** Inserts an OPEN session directly (setup only), optionally backdated. */
export async function mkOpenSession(firmId: string, taskId: string, userId: string, startedAt: Date, clientRevisionId?: string) {
  return prisma.taskWorkSession.create({
    data: { id: uid("ws"), firmId, taskId, userId, startedById: userId, startEvent: "start", startedAt, fromStatus: "todo", clientRevisionId: clientRevisionId ?? null },
  });
}
export const openSessions = (userId: string) => prisma.taskWorkSession.findMany({ where: { userId, endedAt: null } });

/** Runs SQL as the tenant runtime role inside a transaction that is always rolled back unless `commit` is true. */
export async function asRole<T>(role: string, firmId: string | null, fn: (tx: any) => Promise<T>, extra: string[] = []): Promise<T> {
  class Rollback extends Error { constructor(public value: T) { super("rollback"); } }
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
      if (firmId) await tx.$executeRawUnsafe(`SELECT set_config('app.current_firm_id', '${firmId}', true)`);
      for (const s of extra) await tx.$executeRawUnsafe(s);
      const v = await fn(tx);
      throw new Rollback(v);
    });
  } catch (e: any) {
    if (e instanceof Rollback) return e.value;
    throw e;
  }
}

/** Deletes a test firm for good the way the Super Admin does, as if it had been archived 40 days ago. */
export async function deleteFirmNow(actor: { id: string | null; email: string; ip: string | null }, firmId: string) {
  const { PlatformService } = await import("./src/services/platform.service");
  await PlatformService.archiveFirm(actor, firmId, "test");
  const { name } = await prisma.firm.update({ where: { id: firmId }, data: { archivedAt: daysAgo(40) } });
  await PlatformService.deleteFirm(actor, firmId, name);
}
