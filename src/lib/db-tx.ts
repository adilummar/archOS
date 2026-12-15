import { prisma } from "./db";
import { Prisma } from "@prisma/client";
import type { AuthContext } from "@/services/auth.service";
import { projectCompletedError } from "./project-completed-error";
import { readOnlyTransactionError } from "./read-only-error";

export class TenantSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TenantSecurityError";
  }
}

/** The transaction client handed to `withAuthTx` callbacks. */
export type AuthTx = Omit<
  Prisma.TransactionClient,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

/** The only database role tenant queries may run as. */
const TENANT_ROLE = "archos_app_role";

export async function withAuthTx<T>(
  ctx: AuthContext,
  callback: (tx: AuthTx) => Promise<T>
): Promise<T> {
  if (!ctx?.userId || !ctx?.firmId) {
    throw new TenantSecurityError("Unauthorized: missing tenant identity");
  }

  return prisma.$transaction(async (tx) => {
    // Perf audit C1: ONE round trip instead of three (SET LOCAL ROLE + 2x set_config).
    // `set_config('role', x, true)` is the transaction-local equivalent of `SET LOCAL ROLE x`
    // (same privilege check, same RESET at COMMIT/ROLLBACK). The CTE forces the settings to be
    // applied before `current_user` is read, and we then ASSERT that the role really switched,
    // so the tenant session fails closed if it ever does not.
    let activeRole: string | undefined;
    try {
      const rows = await tx.$queryRaw<{ active_role: string }[]>`
        WITH s AS (
          SELECT set_config('role', ${TENANT_ROLE}, true) AS r,
                 set_config('app.current_user_id', ${ctx.userId}, true) AS u,
                 set_config('app.current_firm_id', ${ctx.firmId}, true) AS f
        )
        SELECT current_user::text AS active_role FROM s`;
      activeRole = rows[0]?.active_role;
    } catch (err) {
      const detail = err instanceof Error ? err.message : "unknown error";
      throw new TenantSecurityError(`Tenant RLS role unavailable: ${detail}`);
    }
    if (activeRole !== TENANT_ROLE) {
      throw new TenantSecurityError(
        `Tenant RLS role unavailable: session role is "${activeRole ?? "unknown"}", expected "${TENANT_ROLE}"`
      );
    }

    // The subscription ended: the database itself refuses every write, whichever route or server action it comes from.
    if (ctx.readOnly) await tx.$queryRaw`SELECT set_config('transaction_read_only', 'on', true)`;

    return await callback(tx);
  }).catch((err) => { throw projectCompletedError(err) ?? (ctx.readOnly && readOnlyTransactionError(err)) ?? err; });
}
