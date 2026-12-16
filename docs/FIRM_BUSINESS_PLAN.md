# Firm business plan: leads, clients, milestone payments, invoices, accounts

Asked for by the owner on 2026-12-11: "for a firm they need accounts related things also crm also like new lead conversion, also payments also
milestone based payments, and much more". Status: owner accepted every suggestion on 2026-12-11. Step 1 is built
locally (b7d4f16, migration 20261221_clients_leads) and step 2 too (01a8540, migration 20261222_payment_schedule), both on staging since 2026-12-11 (01a8540). The modules CRM and FINANCE are on for archdemo only.
Step 3a (invoices) is on staging since 2026-12-14. Step 3b (payments received, TDS, advances, credit notes; migration 20261225_receipts) and the payment hold (migration 20261226) are on staging since 2026-12-15 (9c8e879); numbers are RC/yy-yy/nnnn and CN/yy-yy/nnnn without the firm prefix (GST 16-character limit). Step 3c (who owes what, statements, reminders, overdue alert; migration 20261228_invoice_reminders, TASKS row 221) and step 4 (proposals; migration 20261229_proposals, TASKS row 224) are on staging since 2026-12-16 (c37e427, docs/STAGING_ROLLOUT_2026-12-16_ME_LEAVE.md). Step 5 (expenses and project profit; migration 20261230_expenses) is built locally 2026-12-16 (TASKS row 226), migration applied to local archos_cr_test only, not on staging. Step 6 (extra work; migration 20261231_variation_orders) is built locally 2026-12-16 (TASKS row 227), migration applied to local archos_cr_test only, not on staging.

This is the firm's own business with its clients. It is separate from Super Admin billing (ARCH OS invoicing the firms, docs/SAAS_PLAN.md).

## The whole flow

Lead -> Proposal -> Won: client + project -> Payment schedule (milestones) -> Stage finished: ready to bill -> Invoice -> Payment received -> Profit

Each arrow carries the details forward, so nobody types the same thing twice.

## What exists today (checked in the code 2026-12-11)

| Part | Today |
|---|---|
| CRM page (leads board, notes, follow-up date, lost reason) | Screen only. Saved in one browser, not in the database. "Convert to project" makes no real project |
| Finance page (expenses, invoices, salary), project Finance tab, Variation Orders | Screens only, same problem |
| Clients | Real table (name, company, phone, email, address, GSTIN), but there is no Clients page and only a name and email can be entered |
| Project value, agreed fee, fee type | Real. Only the Admin can see or change them; the Accounts role cannot |
| Template stage "payment milestone" and percentage | Real and editable in Settings, but NOT copied to a project: nothing uses it |
| Firm's registered name, address, state, GSTIN, PAN | Real since 2026-12-11 (Settings > Company Details). This becomes the seller on the firm's invoices |
| GST calculation, GSTIN check, financial-year numbering, amounts, print layout | Real, built for Super Admin billing. Reused |
| Accounts role | Exists, but has almost nothing to do yet |
| File uploads | Do not exist. No receipts or signed proposals can be attached yet |

CRM and Finance stay hidden from firms (marked "not ready" in src/lib/modules.ts) until each one uses real data.

## Steps

Each step works on its own and can go to staging alone.

### Step 1. Clients and leads (CRM): DONE locally 2026-12-11
- **Clients page:** list, search, add and edit: name, company, phone, email, address, state, GSTIN. Shows the client's projects. Warns about a likely
  duplicate (same phone, email or GSTIN).
- **Leads:** board and list. New, Contacted, Proposal sent, Negotiation, Won, Lost. Name, phone, project type, location, expected fee, source,
  person responsible.
- **Follow-ups:** next date and note, full history of calls and notes, "Follow up today / overdue" list, an Alert Centre rule.
- **Lost** needs a reason; a lost lead can be reopened.
- **Convert:** opens the normal New Project form, filled in. Uses an existing client or makes one. The lead, client and project stay linked.
  A lead converts once. The live-project limit of the firm's plan applies as usual; if it is reached, the lead stays Won and can be converted later.
- **Figures:** open leads, expected value, won and lost this month, share won per source.

### Step 2. Payment schedule (milestones) on a project: DONE locally 2026-12-11
- The agreed fee is split into milestones: name, percentage or fixed amount, linked stage (optional), expected date.
  Example: Advance 10%, Concept 20%, Working drawings 40%, Completion 30%.
- Filled in from the template's payment stages, then editable per project. The total must equal the agreed fee before it is confirmed.
- Status is worked out, never typed: Upcoming, Ready to bill (linked stage completed), Billed, Part paid, Paid.
- When a stage is completed, Admin and Accounts get an alert "Ready to bill". No invoice is made by itself.
- Changing the fee later needs a reason and is kept in a history. Milestones already billed cannot be changed.

### Step 3. Invoices and payments
**3a DONE locally 2026-12-12**: invoice settings (prefix, SAC, GST rate, due days, how to pay, terms; Admin edits, Accounts reads), drafts from
the Payments tab or Finance (whole scheduled payments + free lines), number on issue (PREFIX/26-27/0001, one series per firm and financial
year, under a lock), seller details frozen, GST CGST+SGST / IGST / none, issued = locked by trigger, cancel with reason keeps the number and
frees the payments, print / save as PDF, "Billed" on the schedule, billed payments locked and out of ready-to-bill and its alert, a project or
client with an issued invoice cannot be deleted, Clients page opens with FINANCE too. Not in 3a: payments received, TDS, advances, credit notes.
Owner 2026-12-12: build in three parts, each released alone: **3a** invoices (draft, number, issue, print, cancel), **3b** payments received with TDS,
advances and credit notes, **3c** who owes what, statements, reminders, overdue alert. Numbers: prefix chosen by the firm, restarting every April.
Advances are kept against the client and project and used up on the next invoice. Corrections: cancel in 3a, credit notes in 3b.
- Invoice from one or more milestones, or a free line (site visit charge, printing). Draft, then Issued.
- The firm's own number series and prefix, starting again each April, for example CDA/26-27/0001. No gaps and no repeats.
- GST: same state CGST + SGST, other state IGST, firm without GSTIN: no tax and the heading is "Invoice".
- An issued invoice cannot be edited or deleted. It is cancelled, or corrected with a credit note.
- **Receipts:** part payments, several payments for one invoice, advances before any invoice, method and reference.
- **TDS:** business clients often keep back income tax from architects' fees and pay the rest. "Received" and "TDS deducted" are entered
  together and both settle the invoice. Without this, such invoices would look unpaid forever. A yearly TDS list per client is included.
- Print / save as PDF from the browser, ready-written reminder text for email or WhatsApp, an overdue alert.
- **Who owes what:** outstanding per client and project, by age (0-30, 31-60, 61-90, over 90 days). Client statement.
- **Finance dashboard:** billed, received, outstanding, ready to bill, expected in the next 30 days.

### Step 4. Proposals: DONE locally 2026-12-16 (see "Step 4 decisions" below)
- Scope, what is included and not included, fee, payment schedule, validity date, terms. Printable, numbered, with versions (R0, R1).
- Accepted: the fee and schedule go straight into the project (steps 1 and 2). Firms can keep standard texts.

### Step 5. Expenses and project profit: DONE locally 2026-12-16 (see "Step 5 decisions" below)
- Staff enter expenses (travel, printing, site visit), the Admin or Accounts approves, then marks it paid back. Optional "charge to the client".
- Fixed costs of the firm (rent, software) and payments to consultants per project.
- **Project profit:** fee received and billed, minus expenses, minus staff time (hours already recorded x cost rate). Admin only.

### Step 6. Extra work (variation orders): DONE locally 2026-12-16 (see "Step 6 decisions" below)
- Extra scope with fee and days. Client's approval is recorded by the firm. Approved: adds to the agreed fee and makes a new milestone.

### Later, when needed
Accountant export (CSV first, then Tally format), online payment links, client portal showing invoices, automatic emails, salaries, e-invoicing
for large firms, recurring (monthly retainer) invoices, receipt photos (needs file storage first).

## Rules that apply to every step

1. **Money is private.** Amounts are never sent to Staff or Team Leads, not even hidden in the data. Milestones live in their own table,
   because stage rows are sent to everybody on the project. Activity log lines that Staff can read carry no amounts.
2. **Who does what** (question 1): Admin everything; Accounts clients, schedule, invoices, payments, expenses; Team Lead sees only
   "ready to bill / billed" without amounts; Staff only their own expenses.
3. **A completed project is read-only for work, not for money.** The last payment usually comes after completion, so invoices and payments stay
   open. Cancelled projects can still be billed for work done.
4. Amounts are stored exactly (Decimal), in rupees. Totals are calculated on the server.
5. Invoice, receipt and credit note records are protected in the database like Super Admin invoices (issued = locked). Deleting a project or a
   client that has an issued invoice is refused.
6. Every new table: tenant isolation (RLS), an entry in src/services/firm-data.ts (delete and data download), and tests that one firm cannot see
   another's money and that Staff and Team Leads get no amounts.
7. Two modules the Super Admin can sell: **CRM** (steps 1 and 4) and **FINANCE** (steps 2, 3, 5, 6). The Clients page comes with either.
8. Numbers, tax and wording need an accountant before the first real invoice: SAC code, GST on advances, TDS, credit notes, invoice layout.

## Notes from step 1
- A lead's expected fee is not copied to the project's agreed fee: the agreed fee is set on the project (step 2 asks for it).
- Leads are not written to the activity log (it is read widely); each lead keeps its own history.
- Anybody can be given a lead. Only an Admin or Team Lead can make the project from it.
- The Clients page opens with the CRM module only; step 3 must open it for FINANCE as well.

## Payment hold (owner, 2026-12-15)
- A payment can hold back a chosen stage ("Hold back stage until paid" in the schedule editor). The stage's tasks cannot be started until the payment is paid: marked paid by Admin or Accounts (day + note), or its invoice settled by receipts. An Admin can release the stage early with a reason. Undo paid needs a reason. All recorded in the activity log without amounts.
- A payment cannot hold the stage it is billed on (it would never become ready to bill).
- Payment schedules, the Payments tab and ready-to-bill alerts are Admin + Accounts only. Team Leads and Staff only see "Waiting for payment" on a held stage.
- Migration 20261226_payment_release; test_payment_hold.ts.

## Step 3c decisions (owner, 2026-12-16)
- Age counts from the due date: Not due yet, 1-30, 31-60, 61-90, over 90 days late.
- "Invoice overdue" alert: Admin + Accounts only, no amounts, the day after the due date (days can be changed in alert rules), warning, critical after the escalation days.
- Reminders: ready-written text, Copy / Open in WhatsApp / Open in email / Mark as reminded. The app sends nothing itself and keeps the day of each reminder per invoice (table InvoiceReminder, append-only).
- Statement per client (all projects, or one), From-To (default: this financial year), opening balance, invoices, payments, TDS, credit notes, running balance; printable. A project without a linked client has its own statement.
- Code: src/lib/collections.ts (pure), src/services/collections.service.ts, /api/v1/collections (+ /statement, /reminders), Finance "Who owes what" section and Outstanding figure, /finance/statement page, Send reminder on the invoice page, Statement link on the Clients page. Test: test_collections.ts.

## Notes from step 2
- Admin agrees and changes the fee; Accounts can divide it. A saved schedule always adds up to the fee, so with a schedule the fee changes only in the Payments tab.
- A payment has a stage (ready when it is finished) or only a date (ready on that day). A completed project makes everything ready.
- The app marks a stage WITHOUT tasks as completed as soon as any task is finished; isStageDone() ignores that until the stages before it are done.
- Step 3 must add Billed / Part paid / Paid, lock billed payments, stop the ready-to-bill alert once billed (then its severity can become "warning"), refuse deleting a project with invoices, and label the module "Finance".

## Step 6 decisions (owner, 2026-12-16)
- Admin and Accounts write extra work on a project (title, date, client, the work, extra fee without GST, extra days), mark it as sent and record the client's answer (approved or rejected, day, how: signed copy, email, WhatsApp, other). The app sends nothing; the firm prints it or saves it as PDF.
- "Mark as sent" gives it the next number of its project (VO-01, VO-02) and freezes the firm's details and GST rate; the database then refuses changes. A sent one can be withdrawn with a reason; its number stays used. Only drafts can be deleted.
- Approved: the fee is added to the agreed fee and kept in the fee history ("Extra work VO-01 approved"); one payment "Extra work VO-01: title" for the full fee joins the end of the schedule, ready to bill from the approval day (Admin can split or move it in the schedule editor later); the project's expected end date moves by the extra days, if it has one. The project log notes it without amounts.
- The project's Team Lead and team see approved extra work (number, title, extra days) on the Description tab, never the fee. Admin and Accounts see everything on the Extra work page (menu, module FINANCE) and in the project's Payments tab.
- The sample Variation orders page, its store and demo rows are retired. The old VARIATION_ORDERS flag no longer gates anything (the page follows FINANCE).
- A project with sent extra work cannot be deleted (cancel it instead); drafts go with it.

## Sample screens
The existing CRM and Finance screens give the starting layout. Their sample data in the browser is not imported. The Salary tab is removed
in step 3 (salaries come later, question 3).

## Decisions

| # | Question | Suggestion | Status |
|---|---|---|---|
| 1 | Who may see money? Today only the Admin | Admin + Accounts. Team Leads see status without amounts | Decided 2026-12-11: as suggested |
| 2 | Who works on leads? | Admin sees all; anybody else sees only leads given to them | Decided 2026-12-11: as suggested |
| 3 | Salaries now? | Later. Payslips, PF, ESI and tax are a product of their own | Decided 2026-12-11: as suggested |
| 4 | Order | Steps 1 to 6 as written. Clients first, because invoices need the client's name, state and GSTIN | Decided 2026-12-11: as suggested |
| 5 | Invoice when a stage is finished | Alert "Ready to bill"; a person checks and makes the invoice | Suggested, used unless the owner objects |
| 6 | Which plans include CRM and Finance | Decide when step 3 is done; until then switched on per firm | Later |
| 7 | Step 3 in parts? | 3a invoices, 3b payments received, 3c who owes what | Decided 2026-12-12: as suggested |
| 8 | Invoice numbers | Firm's own prefix, restart each April (CDA/26-27/0001) | Decided 2026-12-12: as suggested |
| 9 | Money received before an invoice | Kept as an advance, used on the next invoice | Decided 2026-12-12: as suggested |
| 10 | Correcting an issued invoice | Cancel in 3a, credit notes in 3b | Decided 2026-12-12: as suggested |

## Step 4 decisions (owner, 2026-12-16)
- Admin and Accounts write and see proposals. The person a lead is given to (Team Lead, Staff) sees only "PR/26-27/0001 R1: Sent" on the lead, never the fee or the schedule.
- Drafts have no number. "Mark as sent" gives R0 the next number of the firm's series (PR/yy-yy/nnnn, from the proposal date, restarting each April) and locks it (database trigger). A change makes R1, a draft copy with the same number; sending it marks R0 replaced. One draft at a time per lead.
- The fee is a fixed amount or a percentage of the estimated construction cost (the app works out the fee). GST is shown on top at the invoice settings' rate; a firm without a GSTIN shows none.
- "Client accepted" records the day, how (signed copy, email, WhatsApp, other) and a note, and marks the lead Won (cannot be undone). The project made from the lead gets the accepted fee (kept in the fee history) and the construction cost, and its payment schedule editor starts with the proposal's payments, still to be checked and saved.
- Standard texts (scope, included, not included, terms, days valid) are kept per firm; Admin changes them, Accounts reads them. The app sends nothing: the firm prints or saves the PDF and sends it.
- A lead with a sent proposal cannot be deleted (mark it lost instead); its drafts go with it.

## Step 5 decisions (owner, 2026-12-16)
- Everybody with the Finance module enters their own expenses: day, project (one they are on) or office, type (travel, site visit, printing, materials and samples, food, other), amount, note. They see only their own. No bill photo is kept (there is no file storage): the paper bill is kept until it is paid back.
- Admin or Accounts approve, or reject with a reason, then mark it paid back (day, note). Nobody approves their own; an Admin's own expense is approved when entered. Admin and Accounts may also record what the firm paid directly (nothing to pay back). The owner can change a waiting or rejected expense (a rejected one goes back for approval) or delete it; an approved one is locked by the database.
- "Charge it to the client" (project expenses only): once approved, it shows in the project's invoice drafts under "Expenses to charge" and goes on as a line with the expense's amount. On an issued invoice it counts as billed and is never offered again; cancelling the invoice frees it.
- Consultant payments are recorded per project (Admin and Accounts), optionally linked to one of the project's consultants, and count in that project's costs. Fixed costs (rent, software, electricity / internet / phone, salaries, other) are recorded per month for the firm and shown on Finance > Costs by month, not split over projects.
- Project profit (Admin only, Project > Costs): billed without GST (issued invoices less credit notes; received shown too) minus approved expenses, consultant payments and staff time. Staff time = hours from the task timers x each person's cost rate today (Settings); a new rate counts for all hours. People with hours and no rate are flagged. Profit is shown on what was billed so far and on the agreed fee. Accounts see the expenses and consultant payments of a project, not staff cost or profit.
- A project with approved expenses or consultant payments cannot be deleted (cancel it instead). No amounts go into the activity log.
