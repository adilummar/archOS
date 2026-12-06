/**
 * Shared rules for the New project "Complete setup" form (client + server).
 * Project code format, contractor disciplines, on-hold reasons, workload bands and input normalisation.
 */

export const PROJECT_CODE_PREFIX = "ARC";

export function formatProjectCode(year: number, seq: number): string {
  return `${PROJECT_CODE_PREFIX}-${year}-${String(seq).padStart(3, "0")}`;
}

/** Sequence number of a code in the given year, or 0 when it is not one of ours. */
export function projectCodeSeq(code: string | null | undefined, year: number): number {
  if (!code) return 0;
  const prefix = `${PROJECT_CODE_PREFIX}-${year}-`;
  if (!code.startsWith(prefix)) return 0;
  const n = Number(code.slice(prefix.length));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

export const CONTRACTOR_DISCIPLINES = [
  { value: "structural", label: "Structural" },
  { value: "architectural", label: "Architectural" },
  { value: "mep", label: "MEP" },
  { value: "electrical", label: "Electrical" },
  { value: "plumbing", label: "Plumbing" },
  { value: "hvac", label: "HVAC" },
  { value: "landscape", label: "Landscape" },
  { value: "interior", label: "Interior" },
  { value: "civil", label: "Civil contractor" },
  { value: "other", label: "Other" },
] as const;
export type ContractorDiscipline = (typeof CONTRACTOR_DISCIPLINES)[number]["value"];

export const disciplineLabel = (v: string) => CONTRACTOR_DISCIPLINES.find((d) => d.value === v)?.label ?? v;

export const HOLD_REASONS = [
  "Waiting for client approval",
  "Payment pending",
  "Client requested pause",
  "Site or permit issue",
  "Design brief changing",
  "Other",
] as const;

/** Statuses a project may be created in. Cancelling happens later from the project page. */
export const CREATE_STATUSES = ["active", "on_hold"] as const;
export type CreateStatus = (typeof CREATE_STATUSES)[number];

export const MAX_CONTRACTORS = 30;

export type WorkloadBand = "light" | "moderate" | "heavy";
/** Live (active) projects per person: 0-2 light, 3-4 moderate, 5+ heavy. */
export function workloadBand(activeProjects: number): WorkloadBand {
  if (activeProjects >= 5) return "heavy";
  if (activeProjects >= 3) return "moderate";
  return "light";
}

export interface ContractorInput {
  name: string;
  discipline: string;
}

/** Trim and validate contractors; throws a user-facing Error on bad input. */
export function normalizeContractors(input: unknown): ContractorInput[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new Error("Contractors must be a list.");
  if (input.length > MAX_CONTRACTORS) throw new Error(`At most ${MAX_CONTRACTORS} contractors can be added.`);
  return input.map((raw: unknown) => {
    const c = (raw && typeof raw === "object" ? raw : {}) as { name?: unknown; discipline?: unknown };
    const name = typeof c.name === "string" ? c.name.trim() : "";
    const discipline = typeof c.discipline === "string" ? c.discipline : "";
    if (!name || name.length > 200) throw new Error("Each contractor needs a name (up to 200 characters).");
    if (!CONTRACTOR_DISCIPLINES.some((d) => d.value === discipline)) throw new Error(`Unknown contractor discipline "${discipline}".`);
    return { name, discipline };
  });
}

/** An http(s) link or nothing. */
export function normalizeMapsLink(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "string") throw new Error("Google Maps link must be text.");
  const v = input.trim();
  if (!v) return undefined;
  if (v.length > 2000) throw new Error("Google Maps link is too long.");
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new Error("Google Maps link must be a full web address (https://…).");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Google Maps link must start with https://");
  return v;
}

export function normalizeShortText(input: unknown, label: string, max = 100): string | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== "string") throw new Error(`${label} must be text.`);
  const v = input.trim();
  if (!v) return undefined;
  if (v.length > max) throw new Error(`${label} is too long (max ${max} characters).`);
  return v;
}

/** Whole months between two YYYY-MM-DD dates (rounded), or null. */
export function durationMonths(start: string, end: string): number | null {
  if (!start || !end) return null;
  const a = new Date(start);
  const b = new Date(end);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return null;
  const days = (b.getTime() - a.getTime()) / 86_400_000;
  return Math.max(0, Math.round(days / 30.44));
}
