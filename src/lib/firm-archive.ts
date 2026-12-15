/** Archive first, delete for good later (docs/SAAS_PLAN.md step 4). Pure: the screen and the server use the same dates. */
import { addDays, todayInIndia } from "./subscription";

export const ARCHIVE_DAYS = 30;

/** The first day the firm may be deleted for good. */
export const deletableFrom = (archivedAt: Date | string): string => addDays(todayInIndia(new Date(archivedAt)), ARCHIVE_DAYS);
export const mayDelete = (archivedAt: Date | string | null, today: string): boolean => !!archivedAt && today >= deletableFrom(archivedAt);
