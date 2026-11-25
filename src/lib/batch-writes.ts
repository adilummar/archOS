/**
 * Helpers for batched inserts (perf audit C6).
 *
 * Postgres allows at most 65 535 bind parameters per statement, so one huge createMany can fail for big templates
 * (a task row has ~12 columns). Rows are therefore inserted in chunks; 500 rows per statement stays far below the
 * limit for every table used here while keeping the statement count tiny (a 2 000-task template = 4 statements).
 */

export const CREATE_MANY_CHUNK = 500;

export async function createManyChunked<T>(
  rows: readonly T[],
  insert: (chunk: T[]) => Promise<unknown>,
  chunkSize: number = CREATE_MANY_CHUNK
): Promise<void> {
  for (let i = 0; i < rows.length; i += chunkSize) {
    await insert(rows.slice(i, i + chunkSize));
  }
}

/**
 * Strictly increasing creation timestamps, one per row (1 ms apart). Pass the number of rows you are about to
 * create so the sequence ENDS at "now" instead of running into the future (rows created by the app right afterwards
 * must still sort after these).
 * The old one-row-at-a-time inserts naturally produced increasing `createdAt` values, and several queries rely on it
 * (subtasks are listed `ORDER BY createdAt ASC`, task lists `ORDER BY createdAt DESC`). A single createMany would give
 * every row the same timestamp and make that order undefined, so it is assigned explicitly.
 */
export function createdAtSequence(totalRows = 0): () => Date {
  let t = Date.now() - Math.max(0, totalRows - 1);
  return () => new Date(t++);
}
