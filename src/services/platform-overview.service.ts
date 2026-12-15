/** The Super Admin's daily view: what needs attention, money, firms that went quiet; and the notes about one firm. */
import { platformPrisma } from "@/lib/platform-db";
import { inputError, parseText } from "@/lib/platform-firm-input";
import { effectiveLimit, isAtLimit, NON_LIVE_STATUSES } from "@/lib/project-usage";
import { addDays, daysBetween, NOTICE_DAYS, statusText, todayInIndia, type SubscriptionState, type SubscriptionStatus } from "@/lib/subscription";
import { rupees } from "@/lib/billing";
import { firmStatusOf, SUBSCRIPTION_SELECT, toDate } from "./subscription.service";
import type { PlatformActor } from "./platform-audit.service";

/** A firm with full access that saved nothing for this long is worth a call. */
export const QUIET_DAYS = 14;
const QUIET_SHOWN = 10;

/** The last day somebody in the firm saved or checked in, per firm. Opening a page leaves no trace, so this is not "last seen". */
async function lastUsed(firmId?: string): Promise<Map<string, string>> {
  const where = firmId ? { firmId } : {};
  const [activity, attendance] = await Promise.all([
    platformPrisma.activityLog.groupBy({ by: ["firmId"], where: { ...where, userId: { not: null } }, _max: { createdAt: true } }),
    platformPrisma.attendanceSession.groupBy({ by: ["firmId"], where, _max: { createdAt: true } }),
  ]);
  const last = new Map<string, string>();
  for (const { firmId: id, _max } of [...activity, ...attendance]) {
    const day = _max.createdAt && todayInIndia(_max.createdAt);
    if (day && day > (last.get(id) ?? "")) last.set(id, day);
  }
  return last;
}

/** Lines for the attention list: dates first, then invoices and the project limit. */
function reasons(s: SubscriptionStatus, today: string, unpaid: { number: string; total: number }[], atLimit: string | null): string[] {
  const soon = s.until !== null && daysBetween(today, s.until) <= NOTICE_DAYS;
  const dated = s.state === "grace" || s.state === "read_only" || ((s.state === "trial" || s.state === "active") && soon);
  return [
    ...(dated ? [statusText(s)] : []),
    ...unpaid.map((i) => `Invoice ${i.number} is unpaid (${rupees(i.total)})`),
    ...(atLimit && s.state !== "read_only" && s.state !== "suspended" ? [atLimit] : []),
  ];
}

export async function getOverview(today = todayInIndia()) {
  const monthStart = toDate(`${today.slice(0, 7)}-01`);
  const [firms, archived, unpaid, running, received, used] = await Promise.all([
    platformPrisma.firm.findMany({
      where: { archivedAt: null },
      select: {
        id: true, name: true, status: true, createdAt: true, projectLimitOverride: true, plan: { select: { projectLimit: true } }, subscription: { select: SUBSCRIPTION_SELECT },
        _count: { select: { projects: { where: { status: { notIn: [...NON_LIVE_STATUSES] } } } } },
      },
    }),
    platformPrisma.firm.count({ where: { archivedAt: { not: null } } }),
    platformPrisma.billingInvoice.findMany({ where: { status: "unpaid" }, orderBy: { issuedOn: "asc" }, select: { firmId: true, number: true, total: true } }),
    platformPrisma.billingInvoice.findMany({ where: { status: "paid", startsOn: { lte: toDate(today) }, endsOn: { gte: toDate(today) } }, select: { taxable: true, months: true } }),
    platformPrisma.billingInvoice.aggregate({ where: { status: "paid", paidOn: { gte: monthStart, lte: toDate(today) } }, _sum: { amountReceived: true } }),
    lastUsed(),
  ]);

  const counts: Record<SubscriptionState, number> = { open: 0, trial: 0, active: 0, grace: 0, read_only: 0, suspended: 0 };
  const attention: { firmId: string; name: string; state: SubscriptionState; until: string | null; lines: string[] }[] = [];
  const quiet: { firmId: string; name: string; lastUsedOn: string | null }[] = [];
  const quietBefore = addDays(today, -QUIET_DAYS);
  for (const f of firms) {
    const s = firmStatusOf(f, today);
    counts[s.state]++;
    const use = { live: f._count.projects, limit: effectiveLimit(f.plan.projectLimit, f.projectLimitOverride) };
    const lines = reasons(s, today, unpaid.filter((i) => i.firmId === f.id).map((i) => ({ number: i.number, total: Number(i.total) })), isAtLimit(use) ? `Uses ${use.live} of ${use.limit} live projects` : null);
    if (lines.length) attention.push({ firmId: f.id, name: f.name, state: s.state, until: s.until, lines });
    const lastUsedOn = used.get(f.id) ?? null;
    if (s.state !== "read_only" && s.state !== "suspended" && (lastUsedOn ?? todayInIndia(f.createdAt)) < quietBefore) quiet.push({ firmId: f.id, name: f.name, lastUsedOn });
  }
  // What ends first comes first; a firm on the list only for an invoice or its project limit comes after.
  const rank = (a: (typeof attention)[number]) => a.until ?? "9999";
  attention.sort((a, b) => rank(a).localeCompare(rank(b)) || a.name.localeCompare(b.name));
  quiet.sort((a, b) => (a.lastUsedOn ?? "").localeCompare(b.lastUsedOn ?? "") || a.name.localeCompare(b.name));

  const known = new Set(firms.map((f) => f.id));
  const open = unpaid.filter((i) => known.has(i.firmId));
  const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
  return {
    today, firms: firms.length, archived, counts, attention,
    quiet: quiet.slice(0, QUIET_SHOWN), quietMore: Math.max(0, quiet.length - QUIET_SHOWN),
    money: {
      monthly: sum(running.map((i) => Number(i.taxable) / i.months)),
      received: Number(received._sum.amountReceived ?? 0),
      unpaid: sum(open.map((i) => Number(i.total))), unpaidCount: open.length,
    },
  };
}
export type Overview = Awaited<ReturnType<typeof getOverview>>;

const NOTES_SHOWN = 100;

/** How much the firm uses ARCH OS, and what the Super Admin wrote about it. */
export async function getFirmCare(firmId: string) {
  const firm = await platformPrisma.firm.findUnique({ where: { id: firmId }, select: { id: true } });
  if (!firm) throw inputError("Firm not found", 404);
  const [people, projects, tasks, used, notes] = await Promise.all([
    platformPrisma.user.count({ where: { firmId, status: "active" } }),
    platformPrisma.project.groupBy({ by: ["status"], where: { firmId }, _count: true }),
    platformPrisma.task.count({ where: { firmId } }),
    lastUsed(firmId),
    platformPrisma.firmNote.findMany({ where: { firmId }, orderBy: { createdAt: "desc" }, take: NOTES_SHOWN }),
  ]);
  const of = (status: string) => projects.find((p) => p.status === status)?._count ?? 0;
  const total = projects.reduce((n, p) => n + p._count, 0);
  return { usage: { people, projects: total, completed: of("completed"), tasks, lastUsedOn: used.get(firmId) ?? null }, notes };
}
export type FirmCare = Awaited<ReturnType<typeof getFirmCare>>;

export async function addFirmNote(actor: PlatformActor, firmId: string, text: unknown) {
  const note = parseText(text, "The note", 2000, true);
  if (!(await platformPrisma.firm.findUnique({ where: { id: firmId }, select: { id: true } }))) throw inputError("Firm not found", 404);
  return platformPrisma.firmNote.create({ data: { firmId, text: note, createdBy: actor.email } });
}

export async function deleteFirmNote(firmId: string, noteId: string) {
  const { count } = await platformPrisma.firmNote.deleteMany({ where: { id: noteId, firmId } });
  if (!count) throw inputError("Note not found", 404);
}
