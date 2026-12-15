/**
 * Validation for what the Super Admin may set on a firm. Pure (no database), so every rule here is unit-tested.
 * The platform client bypasses row-level security, so a request body must never reach `firm.update` unchecked.
 */

/**
 * First path segments that belong to the app itself. A firm's slug is the first segment of all its pages (/<slug>/dashboard),
 * so a firm with one of these would collide with our own pages.
 */
export const RESERVED_SLUGS = new Set([
  "api", "client", "contractor", "super", "super-admin", "admin", "platform", "login", "logout", "signup", "sign-up", "register",
  "onboarding", "change-password", "health", "static", "public", "assets", "favicon", "favicon-ico", "www", "app", "mail", "support",
  "help", "pricing", "billing", "terms", "privacy", "status", "about", "blog", "docs",
]);

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// A real address: something@domain.tld. "test2@123" (no dotted domain) is refused. Accounts that already have such a sign-in name
// can still sign in (the sign-in route does not use this); a NEW address must pass.
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/;
const PHONE_CHARS_RE = /^\+?[0-9 ()\-.]+$/;

/** An error whose message is safe to show, with the HTTP status the route should answer with. */
export function inputError(message: string, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode, safe: true });
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

export function slugifyFirmName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "firm";
}

export function parseSlug(value: unknown): string {
  const slug = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (slug.length > 60 || !SLUG_RE.test(slug)) throw inputError("The web address may use only letters, numbers and single dashes");
  if (isReservedSlug(slug)) throw inputError(`"${slug}" is reserved by ARCH OS. Choose another web address`, 409);
  return slug;
}

/** Shape only: whether the plan exists and is offered is checked where it is saved. */
export function parsePlanType(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 60) throw inputError("Unknown plan");
  return value;
}

/** A live-project limit. null (or an empty box) = no limit of its own. */
export function parseProjectLimit(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 100000) throw inputError("The project limit must be a whole number from 1 to 100000, or empty for no limit");
  return n;
}

/** Monthly price in rupees, before GST. null (or an empty box) = not priced. */
export function parseMonthlyPrice(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 10_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) {
    throw inputError("The price must be an amount in rupees, with at most two decimals");
  }
  return n;
}

export interface PlanFields {
  name: string;
  description: string;
  projectLimit: number | null;
  monthlyPrice: number | null;
  isActive: boolean;
}

export function parsePlanPatch(body: unknown): Partial<PlanFields> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const patch: Partial<PlanFields> = {};
  for (const [key, value] of Object.entries(body)) {
    switch (key) {
      case "name": patch.name = parseText(value, "Plan name", 60, true); break;
      case "description": patch.description = parseText(value, "Description", 200, false); break;
      case "projectLimit": patch.projectLimit = parseProjectLimit(value); break;
      case "monthlyPrice": patch.monthlyPrice = parseMonthlyPrice(value); break;
      case "isActive":
        if (typeof value !== "boolean") throw inputError("Invalid request");
        patch.isActive = value;
        break;
      default: throw inputError(`"${key.slice(0, 40)}" cannot be changed here`);
    }
  }
  if (Object.keys(patch).length === 0) throw inputError("Nothing to change");
  return patch;
}

export function parseNewPlan(body: unknown): PlanFields {
  const p = parsePlanPatch(body);
  if (!p.name) throw inputError("Plan name is required");
  return { name: p.name, description: p.description ?? "", projectLimit: p.projectLimit ?? null, monthlyPrice: p.monthlyPrice ?? null, isActive: p.isActive ?? true };
}

export function parseEmail(value: unknown, label = "Email"): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!isValidEmail(email)) throw inputError(`${label} is not a valid email address`);
  return email;
}

export function isValidEmail(value: string): boolean {
  const email = value.trim();
  return email.length > 0 && email.length <= 254 && EMAIL_RE.test(email) && !email.includes("..");
}

/** A phone number: an optional leading +, then digits with spaces, dashes, dots or brackets; 7 to 15 digits. Empty is allowed unless required. */
export function parsePhone(value: unknown, label = "Phone", required = false): string {
  const text = parseText(value, label, 40, required);
  if (!text) return "";
  const digits = text.replace(/\D/g, "");
  if (!PHONE_CHARS_RE.test(text) || digits.length < 7 || digits.length > 15) {
    throw inputError(`${label} must be a phone number such as +91 98765 43210 (7 to 15 digits)`);
  }
  return text;
}

/** What decides "same name": case and spacing do not make a different firm. */
export function normalizeFirmName(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function parseText(value: unknown, label: string, max: number, required: boolean): string {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw inputError(`${label} must be text`);
  const text = value.trim();
  if (required && !text) throw inputError(`${label} is required`);
  if (text.length > max) throw inputError(`${label} is too long (${max} characters at most)`);
  return text;
}

export interface FirmPatch {
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  planType?: string;
  projectLimitOverride?: number | null;
}

/** The only fields PATCH /platform/firms/{id} may change. Status, modules and the web address have their own rules. */
export function parseFirmPatch(body: unknown): FirmPatch {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const patch: FirmPatch = {};
  for (const [key, value] of Object.entries(body)) {
    switch (key) {
      case "name": patch.name = parseText(value, "Firm name", 120, true); break;
      // Shape only here: the strict email / phone rules apply when the value CHANGES (checked in updateFirm against the saved value),
      // so an edit form that sends back an older value (a "name@123" login, phone "TBD") can still be saved.
      case "email": patch.email = parseText(value, "Contact email", 254, true).toLowerCase(); break;
      case "phone": patch.phone = parseText(value, "Phone", 40, false); break;
      case "address": patch.address = parseText(value, "Address", 500, false); break;
      case "planType": patch.planType = parsePlanType(value); break;
      case "projectLimitOverride": patch.projectLimitOverride = parseProjectLimit(value); break;
      default: throw inputError(`"${key.slice(0, 40)}" cannot be changed here`);
    }
  }
  if (Object.keys(patch).length === 0) throw inputError("Nothing to change");
  return patch;
}

export interface NewFirmInput {
  name: string;
  slug?: string;
  email: string;
  phone?: string;
  address?: string;
  planType: string;
  adminName: string;
  adminEmail: string;
}

export function parseNewFirm(body: unknown): NewFirmInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const b = body as Record<string, unknown>;
  const adminEmail = parseEmail(b.adminEmail, "Admin email");
  return {
    name: parseText(b.name, "Firm name", 120, true),
    slug: b.slug ? parseSlug(b.slug) : undefined,
    email: b.email ? parseEmail(b.email, "Firm email") : adminEmail,
    phone: parsePhone(b.phone, "Phone") || undefined,
    address: parseText(b.address, "Address", 500, false) || undefined,
    planType: b.planType === undefined || b.planType === null || b.planType === "" ? "starter" : parsePlanType(b.planType),
    adminName: parseText(b.adminName, "Admin name", 120, true),
    adminEmail,
  };
}
