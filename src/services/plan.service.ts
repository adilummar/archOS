import { Prisma } from "@prisma/client";
import { platformPrisma } from "@/lib/platform-db";
import { liveProjectsText } from "@/lib/project-usage";
import { inputError, parsePlanPatch, parseNewPlan, type PlanFields } from "@/lib/platform-firm-input";
import { recordPlatformAudit, type PlatformActor } from "./platform-audit.service";

type PlanRow = Prisma.PlanGetPayload<object>;
const present = (p: PlanRow) => ({ ...p, monthlyPrice: p.monthlyPrice === null ? null : Number(p.monthlyPrice) });

const limitText = (n: number | null) => (n === null ? "no limit" : liveProjectsText(n));
const priceText = (n: number | null) => (n === null ? "no price" : `Rs ${n} a month`);

/** Plans a firm can buy. Only the Super Admin portal uses this service (platform client, no tenant context). */
export const PlanService = {
  async listPlans() {
    const plans = await platformPrisma.plan.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }], include: { _count: { select: { firms: true } } } });
    return plans.map(({ _count, ...p }) => ({ ...present(p), firmCount: _count.firms }));
  },

  async createPlan(actor: PlatformActor, body: unknown) {
    const input = parseNewPlan(body);
    const base = input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "plan";
    return platformPrisma.$transaction(async (tx) => {
      if (await tx.plan.findFirst({ where: { name: { equals: input.name, mode: "insensitive" } }, select: { key: true } })) throw inputError("A plan with this name already exists", 409);
      // The key never changes afterwards, so it may stop matching the name.
      const taken = new Set((await tx.plan.findMany({ select: { key: true } })).map((p) => p.key));
      let key = base;
      for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
      const last = await tx.plan.aggregate({ _max: { sortOrder: true } });
      const plan = present(await tx.plan.create({ data: { ...input, key, sortOrder: (last._max.sortOrder ?? 0) + 10 } }));
      await recordPlatformAudit(tx, actor, "plan_created", { detail: `${plan.name}: ${limitText(plan.projectLimit)}, ${priceText(plan.monthlyPrice)}` });
      return plan;
    });
  },

  async updatePlan(actor: PlatformActor, key: string, body: unknown) {
    const patch = parsePlanPatch(body);
    return platformPrisma.$transaction(async (tx) => {
      const row = await tx.plan.findUnique({ where: { key } });
      if (!row) throw inputError("Plan not found", 404);
      if (patch.name && (await tx.plan.findFirst({ where: { key: { not: key }, name: { equals: patch.name, mode: "insensitive" } }, select: { key: true } }))) {
        throw inputError("A plan with this name already exists", 409);
      }
      const before = present(row);
      const after = present(await tx.plan.update({ where: { key }, data: patch }));
      const show: { [K in keyof PlanFields]: (v: PlanFields[K]) => string } = {
        name: (v) => `"${v}"`, description: (v) => `"${v}"`, projectLimit: limitText, monthlyPrice: priceText, isActive: (v) => (v ? "offered" : "not offered"),
      };
      const changes = (Object.keys(patch) as (keyof PlanFields)[])
        .filter((k) => before[k] !== after[k])
        .map((k) => { const f = show[k] as (v: unknown) => string; return `${k}: ${f(before[k])} to ${f(after[k])}`; });
      if (changes.length) await recordPlatformAudit(tx, actor, "plan_updated", { detail: `${before.name}. ${changes.join("; ")}` });
      return after;
    });
  },
};
