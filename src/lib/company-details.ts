/** A firm's own company details (Settings > Company Details). Pure; the form and the server use the same rules. */
import { parseGstin, parseState, type Buyer } from "./billing";
import { inputError, parseEmail, parseText } from "./platform-firm-input";

export interface CompanyDetails { legalName: string; address: string; stateCode: string; gstin: string; pan: string; billingEmail: string }

/** The columns of Firm that hold them. */
export const COMPANY_SELECT = { legalName: true, registeredAddress: true, stateCode: true, gstin: true, pan: true, billingEmail: true } as const;
interface CompanyRow { legalName: string; registeredAddress: string; stateCode: string; gstin: string | null; pan: string; billingEmail: string }

export const companyOf = (f: CompanyRow): CompanyDetails =>
  ({ legalName: f.legalName, address: f.registeredAddress, stateCode: f.stateCode, gstin: f.gstin ?? "", pan: f.pan, billingEmail: f.billingEmail });

/** Name, address and state are required together, so one of them tells whether the form was ever saved. */
export const companyReady = (c: CompanyDetails): boolean => !!c.legalName;

export const buyerOf = (c: CompanyDetails): Buyer => ({ name: c.legalName, address: c.address, gstin: c.gstin, stateCode: c.stateCode });

/** Characters 3 to 12 of a GSTIN are the holder's PAN. */
export const panOf = (gstin: string): string => gstin.slice(2, 12);

export function parseCompanyDetails(body: unknown): CompanyDetails {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw inputError("Invalid request");
  const b = body as Record<string, unknown>;
  const gstin = parseGstin(b.gstin, "The GSTIN");
  const stateCode = parseState(b.stateCode, gstin, "The state");
  if (!stateCode) throw inputError("Choose the state");
  const pan = parseText(b.pan, "PAN", 20, false).toUpperCase().replace(/\s/g, "") || panOf(gstin);
  if (pan && !/^[A-Z]{5}\d{4}[A-Z]$/.test(pan)) throw inputError("The PAN is not valid. It has 5 letters, 4 numbers and 1 letter");
  if (gstin && pan !== panOf(gstin)) throw inputError(`The PAN does not match the GSTIN, which is for PAN ${panOf(gstin)}`);
  return {
    legalName: parseText(b.legalName, "Registered name", 160, true),
    address: parseText(b.address, "Registered address", 500, true),
    stateCode, gstin, pan,
    billingEmail: b.billingEmail ? parseEmail(b.billingEmail, "Billing email") : "",
  };
}
