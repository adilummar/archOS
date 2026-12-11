import { AuthContext } from "./auth.service";
import { withAuthTx } from "@/lib/db-tx";
import { featureCache } from "@/lib/tenant-cache";

/**
 * Enabled feature keys for the caller's firm.
 * Perf audit C2: this used to open its own database transaction (6 round trips) on EVERY request.
 * The result is now cached in-process per firm (TTL 30 s) and explicitly invalidated by
 * invalidateFirmCaches() whenever the platform changes a firm's features/status (see platform.service).
 * Not-found results are never cached.
 */
async function getEnabledFeatures(ctx: AuthContext): Promise<string[] | null> {
  try {
    return await featureCache.getOrLoad(ctx.firmId, async () => {
      const firm = await withAuthTx(ctx, async tx => {
        return tx.firm.findUnique({
          where: { id: ctx.firmId },
          select: { enabledFeatures: true }
        });
      });
      if (!firm) throw new FirmNotFound();
      return { value: firm.enabledFeatures };
    });
  } catch (err) {
    if (err instanceof FirmNotFound) return null;
    throw err;
  }
}

class FirmNotFound extends Error {}

export async function requireFeature(ctx: AuthContext, feature: string) {
  const enabled = await getEnabledFeatures(ctx);

  // "CRM|FINANCE": either module opens it (the Clients page comes with both).
  if (!enabled || !feature.split("|").some((f) => enabled.includes(f))) {
    throw new Error(`FEATURE_DISABLED:${feature}`);
  }
}
