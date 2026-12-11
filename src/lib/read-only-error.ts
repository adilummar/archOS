import { READ_ONLY_MESSAGE } from "./subscription";

export function readOnlyError() {
  return Object.assign(new Error(READ_ONLY_MESSAGE), { statusCode: 403, code: "FIRM_READ_ONLY", safe: true as const });
}

/** A read-only firm's transactions run read-only, so PostgreSQL itself refuses a write (25006). Null for any other error. */
export function readOnlyTransactionError(err: unknown) {
  const e = err as { message?: string; meta?: unknown } | null;
  return /25006|read-only transaction/.test(`${e?.message ?? ""} ${JSON.stringify(e?.meta ?? {})}`) ? readOnlyError() : null;
}
