import { Prisma } from "@prisma/client";
import { platformPrisma } from "@/lib/platform-db";
import { invalidateFirmCaches } from "@/lib/tenant-cache";
import { inputError } from "@/lib/platform-firm-input";
import {
  financialYear, invoiceNumber, parseInvoice, parsePayment, parseSellerSettings, parseSubscriptionChange, PAYMENT_METHODS, rupees, taxOn,
  type Buyer, type PaymentInput, type Seller, type SellerSettings,
} from "@/lib/billing";
import { dayText, nextPeriodStart, periodEnd, STATE_LABELS, subscriptionStatus, todayInIndia, type SubscriptionFacts } from "@/lib/subscription";
import { dayOf, factsOf, toDate } from "./subscription.service";
import { reminderFor } from "@/lib/reminders";
import { buyerOf, companyOf, companyReady, COMPANY_SELECT } from "@/lib/company-details";
import { recordPlatformAudit, type PlatformActor } from "./platform-audit.service";

type Tx = Prisma.TransactionClient;
type InvoiceRow = Prisma.BillingInvoiceGetPayload<object>;
type SettingsRow = Prisma.BillingSettingsGetPayload<object>;
/** The subscription as it was before a payment, and what the payment changed it to. */
interface Undo { kind: string; endsOn: string | null; cancelledAt: string | null; planType: string; setEndsOn: string }

const presentSettings = ({ legalName, address, stateCode, gstin, email, phone, sacCode, invoicePrefix, paymentNote, gstRate }: SettingsRow): SellerSettings =>
  ({ legalName, address, stateCode, gstin, email, phone, sacCode, invoicePrefix, paymentNote, gstRate: Number(gstRate) });

function present({ undo: _undo, ...i }: InvoiceRow) {
  return {
    ...i, seller: i.seller as unknown as Seller, buyer: i.buyer as unknown as Buyer,
    issuedOn: dayOf(i.issuedOn), startsOn: dayOf(i.startsOn), endsOn: dayOf(i.endsOn), paidOn: i.paidOn && dayOf(i.paidOn),
    taxable: Number(i.taxable), gstRate: Number(i.gstRate), cgst: Number(i.cgst), sgst: Number(i.sgst), igst: Number(i.igst), total: Number(i.total),
    amountReceived: i.amountReceived === null ? null : Number(i.amountReceived),
  };
}
export type Invoice = ReturnType<typeof present>;

const factsText = (f: SubscriptionFacts | null) =>
  !f || f.kind === "open" ? STATE_LABELS.open : `${f.kind} until ${dayText(f.endsOn!)}${f.cancelled ? ", cancelled" : ""}`;

/** One billing change at a time, for the whole platform: invoice numbers must not repeat or skip. */
const lockBilling = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('archos_billing'))`;

async function firmOf(tx: Tx, id: string) {
  const firm = await tx.firm.findUnique({ where: { id }, select: { id: true, name: true, address: true, email: true, status: true, planType: true, subscription: true, ...COMPANY_SELECT } });
  if (!firm) throw inputError("Firm not found", 404);
  return firm;
}

async function lastInvoicedDay(db: Pick<Tx, "billingInvoice">, firmId: string): Promise<string | null> {
  const last = await db.billingInvoice.aggregate({ where: { firmId, status: { not: "cancelled" } }, _max: { endsOn: true } });
  return last._max.endsOn && dayOf(last._max.endsOn);
}

/** Records the payment and moves the subscription to the end of the paid period. */
async function applyPayment(tx: Tx, actor: PlatformActor, invoice: InvoiceRow, p: PaymentInput): Promise<InvoiceRow> {
  const firm = await firmOf(tx, invoice.firmId);
  const sub = firm.subscription;
  const total = Number(invoice.total);
  // Never shorten what was already paid for or agreed.
  const setEndsOn = sub?.kind === "paid" && sub.endsOn && sub.endsOn > invoice.endsOn ? sub.endsOn : invoice.endsOn;
  const undo: Undo = {
    kind: sub?.kind ?? "open", endsOn: sub?.endsOn ? dayOf(sub.endsOn) : null, cancelledAt: sub?.cancelledAt?.toISOString() ?? null,
    planType: firm.planType, setEndsOn: dayOf(setEndsOn),
  };
  const changed = { kind: "paid", endsOn: setEndsOn, cancelledAt: null };
  await tx.subscription.upsert({ where: { firmId: firm.id }, create: { firmId: firm.id, ...changed }, update: changed });
  if (firm.planType !== invoice.planKey) await tx.firm.update({ where: { id: firm.id }, data: { planType: invoice.planKey } });
  const amountReceived = p.amountReceived ?? total;
  const paid = await tx.billingInvoice.update({
    where: { id: invoice.id },
    data: { status: "paid", paidOn: toDate(p.paidOn), method: p.method, reference: p.reference, amountReceived, undo: undo as unknown as Prisma.InputJsonValue },
  });
  await recordPlatformAudit(tx, actor, "invoice_paid", {
    firm, detail: `${invoice.number}: ${rupees(amountReceived)} by ${PAYMENT_METHODS[p.method].toLowerCase()}${amountReceived !== total ? ` (invoice total ${rupees(total)})` : ""}. Paid until ${dayText(undo.setEndsOn)}`,
  });
  return paid;
}

const PAGE = 50;

/** Subscriptions, payments and GST invoices. Only the Super Admin portal uses this service (platform client, no tenant context). */
export const BillingService = {
  async getSettings(): Promise<SellerSettings> {
    const row = (await platformPrisma.billingSettings.findUnique({ where: { id: 1 } })) ?? (await platformPrisma.billingSettings.create({ data: { id: 1 } }));
    return presentSettings(row);
  },

  async saveSettings(actor: PlatformActor, body: unknown): Promise<SellerSettings> {
    const next = parseSellerSettings(body);
    const before = await this.getSettings();
    return platformPrisma.$transaction(async (tx) => {
      const after = presentSettings(await tx.billingSettings.update({ where: { id: 1 }, data: next }));
      const changes = (Object.keys(after) as (keyof SellerSettings)[]).filter((k) => before[k] !== after[k]).map((k) => `${k}: "${before[k]}" to "${after[k]}"`);
      if (changes.length) await recordPlatformAudit(tx, actor, "billing_details_changed", { detail: changes.join("; ") });
      return after;
    });
  },

  /** Subscription, next period and invoices for the firm page. */
  async getFirmBilling(firmId: string, today = todayInIndia()) {
    const firm = await firmOf(platformPrisma, firmId);
    const [invoices, last, settings] = await Promise.all([
      platformPrisma.billingInvoice.findMany({ where: { firmId }, orderBy: [{ financialYear: "desc" }, { sequence: "desc" }], take: PAGE }),
      lastInvoicedDay(platformPrisma, firmId),
      this.getSettings(),
    ]);
    const status = subscriptionStatus(factsOf(firm.subscription), firm.status, today);
    const unpaid = invoices.filter((i) => i.status === "unpaid").at(-1);
    const s = firm.subscription;
    const company = companyOf(firm);
    // The firm's own company details; until it has entered them: the last invoice, else what is known about the firm.
    const buyer: Buyer = companyReady(company) ? buyerOf(company)
      : s?.billName ? { name: s.billName, address: s.billAddress, gstin: s.billGstin, stateCode: s.billState }
      : { name: firm.name, address: firm.address === "TBD" ? "" : firm.address, gstin: company.gstin, stateCode: company.gstin.slice(0, 2) };
    return {
      today, status, nextStart: nextPeriodStart(status, last, today), invoices: invoices.map(present),
      buyer, company: companyReady(company) ? company : null,
      reminder: reminderFor({
        firmName: firm.name, to: company.billingEmail || firm.email, status, unpaid: unpaid ? { number: unpaid.number, total: Number(unpaid.total) } : null, seller: settings, today,
      }),
      seller: { ready: !!settings.legalName, gstin: settings.gstin, stateCode: settings.stateCode, gstRate: settings.gstRate },
    };
  },

  /** Set the subscription by hand: extend a trial, agree a later date, record that the customer is leaving. */
  async changeSubscription(actor: PlatformActor, firmId: string, body: unknown) {
    const next = parseSubscriptionChange(body);
    await platformPrisma.$transaction(async (tx) => {
      await lockBilling(tx);
      const firm = await firmOf(tx, firmId);
      const before = factsOf(firm.subscription);
      const row = {
        kind: next.kind, endsOn: next.endsOn ? toDate(next.endsOn) : null,
        cancelledAt: next.cancelled ? firm.subscription?.cancelledAt ?? new Date() : null,
      };
      await tx.subscription.upsert({ where: { firmId }, create: { firmId, ...row }, update: row });
      await recordPlatformAudit(tx, actor, "subscription_changed", { firm, detail: `${factsText(before)} to ${factsText(next)}. Reason: ${next.reason}` });
    });
    invalidateFirmCaches(firmId);
    return this.getFirmBilling(firmId);
  },

  async createInvoice(actor: PlatformActor, firmId: string, body: unknown, today = todayInIndia()): Promise<Invoice> {
    const input = parseInvoice(body, today);
    const saved = await platformPrisma.$transaction(async (tx) => {
      await lockBilling(tx);
      const firm = await firmOf(tx, firmId);
      const plan = await tx.plan.findUnique({ where: { key: input.planKey } });
      if (!plan || (!plan.isActive && firm.planType !== plan.key)) throw inputError("Choose a plan that is offered");
      const settingsRow = await tx.billingSettings.findUnique({ where: { id: 1 } });
      if (!settingsRow?.legalName) throw inputError("Enter your business details on the Billing page first", 409);
      const { gstRate, invoicePrefix, ...seller } = presentSettings(settingsRow);

      const endsOn = periodEnd(input.startsOn, input.months);
      const clash = await tx.billingInvoice.findFirst({
        where: { firmId, status: { not: "cancelled" }, startsOn: { lte: toDate(endsOn) }, endsOn: { gte: toDate(input.startsOn) } },
      });
      if (clash) throw inputError(`Invoice ${clash.number} already covers ${dayText(dayOf(clash.startsOn))} to ${dayText(dayOf(clash.endsOn))}. Cancel it first, or start later`, 409);

      const fy = financialYear(today);
      const sequence = ((await tx.billingInvoice.aggregate({ where: { financialYear: fy }, _max: { sequence: true } }))._max.sequence ?? 0) + 1;
      const tax = taxOn(input.taxable, { ...seller, gstRate }, input.buyer.stateCode);
      const invoice = await tx.billingInvoice.create({
        data: {
          number: invoiceNumber(invoicePrefix, fy, sequence), financialYear: fy, sequence, issuedOn: toDate(today),
          firmId, firmName: firm.name, planKey: plan.key, planName: plan.name, months: input.months, startsOn: toDate(input.startsOn), endsOn: toDate(endsOn),
          seller: seller as unknown as Prisma.InputJsonValue, buyer: input.buyer as unknown as Prisma.InputJsonValue,
          taxable: input.taxable, ...tax, createdBy: actor.email,
        },
      });
      const bill = { billName: input.buyer.name, billAddress: input.buyer.address, billGstin: input.buyer.gstin, billState: input.buyer.stateCode };
      await tx.subscription.upsert({ where: { firmId }, create: { firmId, ...bill }, update: bill });
      await recordPlatformAudit(tx, actor, "invoice_created", { firm, detail: `${invoice.number}: ${plan.name}, ${dayText(input.startsOn)} to ${dayText(endsOn)}, ${rupees(tax.total)}` });
      return input.payment ? applyPayment(tx, actor, invoice, input.payment) : invoice;
    });
    invalidateFirmCaches(firmId);
    return present(saved);
  },

  async payInvoice(actor: PlatformActor, id: string, body: unknown, today = todayInIndia()): Promise<Invoice> {
    const payment = parsePayment(body, today);
    const saved = await platformPrisma.$transaction(async (tx) => {
      await lockBilling(tx);
      const invoice = await tx.billingInvoice.findUnique({ where: { id } });
      if (!invoice) throw inputError("Invoice not found", 404);
      if (invoice.status !== "unpaid") throw inputError(`This invoice is already ${invoice.status}`, 409);
      return applyPayment(tx, actor, invoice, payment);
    });
    invalidateFirmCaches(saved.firmId);
    return present(saved);
  },

  /** The number stays used. Cancelling a paid invoice puts the subscription back, unless it was changed since. */
  async cancelInvoice(actor: PlatformActor, id: string, reason: string): Promise<Invoice & { datesRestored: boolean }> {
    if (typeof reason !== "string" || !reason.trim() || reason.length > 200) throw inputError("Say why the invoice is cancelled (200 characters at most)");
    const { saved, datesRestored } = await platformPrisma.$transaction(async (tx) => {
      await lockBilling(tx);
      const invoice = await tx.billingInvoice.findUnique({ where: { id } });
      if (!invoice) throw inputError("Invoice not found", 404);
      if (invoice.status === "cancelled") throw inputError("This invoice is already cancelled", 409);
      const firm = await tx.firm.findUnique({ where: { id: invoice.firmId }, select: { id: true, name: true, planType: true, subscription: true } });
      let datesRestored = false;
      if (invoice.status === "paid" && firm) {
        const later = await tx.billingInvoice.findFirst({ where: { firmId: firm.id, status: "paid", startsOn: { gt: invoice.startsOn } }, select: { number: true } });
        if (later) throw inputError(`Invoice ${later.number} is paid for a later period. Cancel that one first`, 409);
        const undo = invoice.undo as unknown as Undo | null;
        const sub = firm.subscription;
        if (undo && sub?.kind === "paid" && sub.endsOn && dayOf(sub.endsOn) === undo.setEndsOn && !sub.cancelledAt) {
          await tx.subscription.update({
            where: { firmId: firm.id },
            data: { kind: undo.kind, endsOn: undo.endsOn ? toDate(undo.endsOn) : null, cancelledAt: undo.cancelledAt ? new Date(undo.cancelledAt) : null },
          });
          if (firm.planType === invoice.planKey && undo.planType !== firm.planType) await tx.firm.update({ where: { id: firm.id }, data: { planType: undo.planType } });
          datesRestored = true;
        }
      }
      const saved = await tx.billingInvoice.update({ where: { id }, data: { status: "cancelled", cancelledAt: new Date(), cancelReason: reason.trim() } });
      await recordPlatformAudit(tx, actor, "invoice_cancelled", {
        firm: { id: invoice.firmId, name: invoice.firmName },
        detail: `${invoice.number} (was ${invoice.status}). Reason: ${reason.trim()}${datesRestored ? ". Subscription dates put back" : ""}`,
      });
      return { saved, datesRestored };
    });
    invalidateFirmCaches(saved.firmId);
    return { ...present(saved), datesRestored };
  },

  async getInvoice(id: string): Promise<Invoice> {
    const row = await platformPrisma.billingInvoice.findUnique({ where: { id } });
    if (!row) throw inputError("Invoice not found", 404);
    return present(row);
  },

  /** Newest first; pass the last row's id as `cursor` for the next page. */
  async listInvoices(opts: { status?: string | null; cursor?: string | null } = {}) {
    const rows = await platformPrisma.billingInvoice.findMany({
      where: opts.status ? { status: opts.status } : undefined,
      orderBy: [{ financialYear: "desc" }, { sequence: "desc" }], take: PAGE + 1, ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, PAGE);
    return { rows: page.map(present), nextCursor: rows.length > PAGE ? page[page.length - 1].id : null };
  },
};
