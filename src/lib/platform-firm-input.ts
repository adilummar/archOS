/**
 * Validation for what the Super Admin may set on a firm. Pure (no database), so every rule here is unit-tested.
 * The platform client bypasses row-level security, so a request body must never reach `firm.update` unchecked.
 */

export const PLAN_TYPES = ["starter", "professional", "enterprise"] as const;
export type PlanType = (typeof PLAN_TYPES)[number];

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
// Sign-in names such as "name@123" are in use, so a dot after the @ is not required.
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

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

export function parsePlanType(value: unknown): PlanType {
  if (typeof value !== "string" || !(PLAN_TYPES as readonly string[]).includes(value)) throw inputError("Unknown plan");
  return value as PlanType;
}

export function parseEmail(value: unknown, label = "Email"): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) throw inputError(`${label} is not a valid email address`);
  return email;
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
  planType?: PlanType;
}

/** The only fields PATCH /platform/firms/{id} may change. Status, modules and the web address have their own rules. */
export function parseFirmPatch(body: unknown): FirmPatch {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const patch: FirmPatch = {};
  for (const [key, value] of Object.entries(body)) {
    switch (key) {
      case "name": patch.name = parseText(value, "Firm name", 120, true); break;
      case "email": patch.email = parseEmail(value, "Contact email"); break;
      case "phone": patch.phone = parseText(value, "Phone", 40, false); break;
      case "address": patch.address = parseText(value, "Address", 500, false); break;
      case "planType": patch.planType = parsePlanType(value); break;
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
  planType: PlanType;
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
    phone: parseText(b.phone, "Phone", 40, false) || undefined,
    address: parseText(b.address, "Address", 500, false) || undefined,
    planType: b.planType === undefined || b.planType === null || b.planType === "" ? "starter" : parsePlanType(b.planType),
    adminName: parseText(b.adminName, "Admin name", 120, true),
    adminEmail,
  };
}
