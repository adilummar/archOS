import { PROJECT_COMPLETED_MESSAGE } from "./project-usage";

/**
 * The database refuses changes to the work of a completed project (trigger fn_completed_project_guard, marker
 * `ARCHOS_ERR:PROJECT_COMPLETED`). Returns the error to show for it, or null for any other error.
 */
export function projectCompletedError(err: unknown): (Error & { statusCode: number; code: string; safe: true }) | null {
  const e = err as { message?: string; meta?: unknown } | null;
  if (!/ARCHOS_ERR:PROJECT_COMPLETED/.test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`)) return null;
  return Object.assign(new Error(PROJECT_COMPLETED_MESSAGE), { statusCode: 409, code: "PROJECT_COMPLETED", safe: true as const });
}
