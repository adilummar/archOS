import type { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { inputError } from "@/lib/platform-firm-input";
import { companyOf, companyReady, COMPANY_SELECT, parseCompanyDetails, type CompanyDetails } from "@/lib/company-details";

function requireAdmin(ctx: AuthContext) {
  if (ctx.role !== "admin") throw inputError("Only an Admin can see or change the company details", 403);
}

/** Never saved yet: offer the firm's name, office address and email from the General Profile as a start. */
export async function getCompanyDetails(ctx: AuthContext): Promise<{ saved: boolean; details: CompanyDetails }> {
  requireAdmin(ctx);
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.findUniqueOrThrow({ where: { id: ctx.firmId }, select: { ...COMPANY_SELECT, name: true, address: true, email: true } });
    const details = companyOf(firm);
    if (companyReady(details)) return { saved: true, details };
    return { saved: false, details: { ...details, legalName: firm.name, address: firm.address === "TBD" ? "" : firm.address, billingEmail: firm.email } };
  });
}

export async function saveCompanyDetails(ctx: AuthContext, body: unknown): Promise<{ saved: boolean; details: CompanyDetails }> {
  requireAdmin(ctx);
  const { address, gstin, ...rest } = parseCompanyDetails(body);
  return withAuthTx(ctx, async (tx) => {
    const firm = await tx.firm.update({ where: { id: ctx.firmId }, data: { ...rest, registeredAddress: address, gstin: gstin || null }, select: COMPANY_SELECT });
    await tx.activityLog.create({
      data: { firmId: ctx.firmId, userId: ctx.userId, entity: "firm", entityId: ctx.firmId, action: "UPDATE", description: "Company details updated" },
    });
    return { saved: true, details: companyOf(firm) };
  });
}
