"use client";
/**
 * Leads: board and list. Admin sees every lead, everybody else the ones given to them (the server decides). On a phone the board's columns
 * stand under each other. A card can be dragged to another stage; the same change is in the lead's panel.
 */
import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus, Search, Target } from "lucide-react";
import { useAuthStore } from "@/lib/store/auth.store";
import { toast } from "@/lib/store/toast.store";
import { btn, C, input } from "@/components/events/EventDialogs";
import { Drawer } from "@/components/shared/Drawer";
import { EmptyState } from "@/components/shared/EmptyState";
import { useLeadActions, useLeads, type LeadDetail, type LeadRecord } from "@/hooks/useCrm";
import { canSeeLeadFee, dueState, isOpenStage, LEAD_SOURCES, LEAD_STAGES, leadFigures, STAGE_LABEL, type LeadStage } from "@/lib/crm";
import { addDays } from "@/lib/staff-calendar";
import { canPropose } from "@/lib/proposals";
import { LeadDetails, LeadForm, LostDialog } from "./LeadDrawer";
import { card, DueTag, errorBox, inr, messageOf, page, td, th } from "./crm-ui";

const NewProjectDrawer = dynamic(() => import("@/components/project/NewProjectDrawer").then((m) => m.NewProjectDrawer), { ssr: false });

const STAGE_COLOR: Record<LeadStage, string> = { new: C.muted, contacted: C.blue, proposal_sent: C.amber, negotiation: "#D8B4FE", won: C.green, lost: C.red };
/** The board keeps closed leads this long; the list has them all. */
const BOARD_DAYS = 90;
const CSS = `
  .crm-board { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(200px, 1fr); gap: 12px; overflow-x: auto; padding-bottom: 8px; align-items: start; }
  @media (max-width: 720px) { .crm-board { grid-auto-flow: row; grid-auto-columns: auto; } .crm-board [data-empty] { display: none !important; } }`;

function Tile({ title, value, sub, color }: { title: string; value: string | number; sub?: string; color?: string }) {
  return (
    <div style={{ ...card, padding: "14px 16px" }}>
      <div style={{ fontSize: 12, color: C.muted }}>{title}</div>
      <div style={{ fontSize: 24, fontWeight: 700, color: color ?? C.text, marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function LeadCard({ l, today, showOwner, onOpen }: { l: LeadRecord; today: string; showOwner: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} draggable={!l.projectId} onDragStart={(e) => { e.dataTransfer.setData("text/lead", l.id); e.dataTransfer.effectAllowed = "move"; }}
      style={{ display: "grid", gap: 4, width: "100%", textAlign: "left", padding: 12, borderRadius: 8, background: C.card, border: `1px solid ${C.line}`, cursor: "pointer", color: C.text }}>
      <span style={{ fontSize: 14, fontWeight: 600, overflowWrap: "anywhere" }}>{l.name}</span>
      {(l.projectType || l.location) && <span style={{ fontSize: 12, color: C.muted, overflowWrap: "anywhere" }}>{[l.projectType, l.location].filter(Boolean).join(" · ")}</span>}
      {!!l.expectedFee && <span style={{ fontSize: 13 }}>{inr(l.expectedFee)}</span>}
      <DueTag date={l.followUpDate} today={today} />
      {l.stage === "won" && <span style={{ fontSize: 12, color: l.projectId ? C.muted : C.green }}>{l.projectId ? "Project made" : "Ready to become a project"}</span>}
      {l.lostReason && <span style={{ fontSize: 12, color: C.muted }}>{l.lostReason}</span>}
      {showOwner && <span style={{ fontSize: 12, color: C.muted }}>{l.ownerName}</span>}
    </button>
  );
}

const chip = (on: boolean): React.CSSProperties => ({ ...btn(false), fontWeight: on ? 600 : 500, borderColor: on ? C.green : C.line, color: on ? C.text : C.muted });

export function LeadsPage({ firmSlug }: { firmSlug: string }) {
  const firmId = useAuthStore((s) => s.firm?.id ?? "");
  const role = useAuthStore((s) => s.user?.role ?? "");
  const isAdmin = role === "admin";
  const router = useRouter();
  const openId = useSearchParams().get("lead");
  const setOpenId = (id: string | null) => router.replace(`/${firmSlug}/crm${id ? `?lead=${id}` : ""}`, { scroll: false });
  const q = useLeads(firmId);
  const { post } = useLeadActions(firmId);
  const [view, setView] = useState<"board" | "list">("board");
  const [search, setSearch] = useState("");
  const [owner, setOwner] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [form, setForm] = useState<{ lead: LeadDetail | null } | null>(null);
  const [lost, setLost] = useState<Pick<LeadRecord, "id" | "name"> | null>(null);
  const [project, setProject] = useState<LeadDetail | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  // A deleted lead closes its drawer at once, before the address change catches up (CRM-03).
  const [goneId, setGoneId] = useState<string | null>(null);
  const shownId = openId && openId !== goneId ? openId : null;
  const [over, setOver] = useState<LeadStage | null>(null);

  const today = q.data?.today ?? "";
  const people = q.data?.people ?? [];
  const all = q.data?.leads ?? [];
  const figures = leadFigures(all, today);
  const owners = [...new Map(all.map((l) => [l.ownerId, l.ownerName]))].sort((a, b) => a[1].localeCompare(b[1]));
  const needle = search.trim().toLowerCase();
  const shown = all.filter((l) => (!owner || l.ownerId === owner) && (!dueOnly || ["today", "overdue"].includes(dueState(l.followUpDate, today) ?? ""))
    && (!needle || `${l.name} ${l.company} ${l.phone} ${l.email} ${l.projectType} ${l.location}`.toLowerCase().includes(needle)));
  // Soonest follow-up first; leads without one after them, newest first.
  const sorted = [...shown].sort((a, b) => (a.followUpDate ?? "9999").localeCompare(b.followUpDate ?? "9999"));
  const boardFrom = today && addDays(today, -BOARD_DAYS);
  const onBoard = sorted.filter((l) => !l.closedDay || l.closedDay >= boardFrom);
  const best = figures.sources.filter((s) => s.won).slice(0, 2).map((s) => `${LEAD_SOURCES[s.source]} ${s.won} of ${s.closed}`).join(", ");

  const drop = (stage: LeadStage, id: string) => {
    setOver(null);
    const l = all.find((x) => x.id === id);
    if (!l || l.stage === stage) return;
    if (stage === "lost") return setLost(l);
    post.mutate({ id, action: "stage", stage }, { onSuccess: () => toast(`${l.name}: ${STAGE_LABEL[stage]}`, "success"), onError: (e) => toast(messageOf(e), "error") });
  };

  return (
    <div style={page}>
      <style>{CSS}</style>
      <div className="m-wrap" style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.text, margin: 0 }}>Leads</h1>
          <div style={{ fontSize: 13, color: C.muted, marginTop: 4 }}>{isAdmin ? "Everybody who may become a client." : "The leads given to you."}</div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {canPropose(role) && <Link href={`/${firmSlug}/crm/proposals`} style={{ ...btn(false), display: "inline-flex", alignItems: "center", textDecoration: "none" }}>Proposals</Link>}
          <button type="button" style={{ ...btn(true), display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => setForm({ lead: null })}><Plus size={15} /> Add lead</button>
        </div>
      </div>

      {q.isError ? <div role="alert" style={errorBox}>{messageOf(q.error)} <button type="button" style={btn(false)} onClick={() => q.refetch()}>Try again</button></div>
        : q.isPending ? <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13 }}>Loading leads…</div>
        : all.length === 0 ? <div style={card}><EmptyState icon={Target} title={isAdmin ? "No leads yet" : "No leads given to you"} description="Add somebody who asked about a project. You can plan the next call, and turn the lead into a project when it is won." action={{ label: "Add lead", onClick: () => setForm({ lead: null }) }} /></div>
        : (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12 }}>
              <Tile title="Open leads" value={figures.open} />
              {canSeeLeadFee(role) && <Tile title="Expected fees" value={inr(figures.expected)} sub={figures.withoutFee ? `${figures.withoutFee} without a fee` : "of open leads"} />}
              <Tile title="Follow up now" value={figures.due} color={figures.due ? C.amber : undefined} sub="today or overdue" />
              <Tile title="Won this month" value={figures.wonThisMonth} color={figures.wonThisMonth ? C.green : undefined} sub={`${figures.lostThisMonth} lost`} />
              {best && <Tile title="Won by source" value={figures.sources.reduce((n, s) => n + s.won, 0)} sub={best} />}
            </div>

            <div className="m-wrap" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <div className="m-full" style={{ position: "relative", flex: "1 1 220px", maxWidth: 340 }}>
                <Search size={14} aria-hidden="true" style={{ position: "absolute", left: 11, top: 12, color: C.muted }} />
                <input type="search" aria-label="Search leads" placeholder="Search leads" style={{ ...input, paddingLeft: 32 }} value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              {isAdmin && owners.length > 1 && (
                <select aria-label="Given to" style={{ ...input, width: "auto" }} value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="">Everybody</option>
                  {owners.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              )}
              <button type="button" aria-pressed={dueOnly} style={chip(dueOnly)} onClick={() => setDueOnly((v) => !v)}>Follow up now</button>
              <div role="group" aria-label="View" style={{ display: "flex", gap: 4, marginLeft: "auto" }}>
                {(["board", "list"] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} style={chip(view === v)} onClick={() => setView(v)}>{v === "board" ? "Board" : "List"}</button>)}
              </div>
            </div>

            {shown.length === 0 ? <div style={{ ...card, padding: 24, color: C.muted, fontSize: 13 }}>No lead matches.</div> : view === "board" ? (
              <div className="crm-board">
                {LEAD_STAGES.map((s) => {
                  const here = onBoard.filter((l) => l.stage === s);
                  return (
                    <section key={s} aria-label={STAGE_LABEL[s]} data-empty={here.length ? undefined : ""}
                      onDragOver={(e) => { if (e.dataTransfer.types.includes("text/lead")) { e.preventDefault(); setOver(s); } }}
                      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
                      onDrop={(e) => { e.preventDefault(); drop(s, e.dataTransfer.getData("text/lead")); }}
                      style={{ ...card, padding: 10, display: "grid", alignContent: "start", gap: 8, minHeight: 72, borderColor: over === s ? C.green : C.line }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, color: C.text, padding: "2px 2px 4px" }}>
                        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: "50%", background: STAGE_COLOR[s] }} />{STAGE_LABEL[s]}<span style={{ color: C.muted, fontWeight: 500 }}>{here.length}</span>
                      </div>
                      {here.map((l) => <LeadCard key={l.id} l={l} today={today} showOwner={isAdmin} onOpen={() => setOpenId(l.id)} />)}
                    </section>
                  );
                })}
              </div>
            ) : (
              <div style={{ ...card, overflowX: "auto" }}>
                <table className="m-cards" style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>{["Lead", "Stage", "Phone", ...(canSeeLeadFee(role) ? ["Expected fee"] : []), "Follow-up", ...(isAdmin ? ["Given to"] : [])].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {sorted.map((l) => (
                      <tr key={l.id}>
                        <td style={td}>
                          <button type="button" onClick={() => setOpenId(l.id)} style={{ background: "none", border: 0, padding: 0, cursor: "pointer", color: C.text, fontSize: 14, fontWeight: 600, textAlign: "left", minHeight: 24 }}>{l.name}</button>
                          <div style={{ color: C.muted, fontSize: 12, marginTop: 2 }}>{[l.projectType, l.location].filter(Boolean).join(" · ")}</div>
                        </td>
                        <td style={{ ...td, color: STAGE_COLOR[l.stage] }} data-label="Stage">{STAGE_LABEL[l.stage]}</td>
                        <td style={td} data-label="Phone">{l.phone || "–"}</td>
                        {canSeeLeadFee(role) && <td style={td} data-label="Expected fee">{l.expectedFee ? inr(l.expectedFee) : "–"}</td>}
                        <td style={td} data-label="Follow-up">{l.followUpDate ? <DueTag date={l.followUpDate} today={today} /> : isOpenStage(l.stage) ? "Not planned" : "–"}</td>
                        {isAdmin && <td style={td} data-label="Given to">{l.ownerName}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

      <Drawer open={!!shownId && !project} onClose={() => { if (!form && !lost && !dialogOpen) setOpenId(null); }} title="Lead" width={480}>
        {shownId && (
          <LeadDetails key={shownId} id={shownId} today={today} firmId={firmId} slug={firmSlug} onEdit={(lead) => setForm({ lead })} onLost={setLost} onGone={() => { setGoneId(openId); setOpenId(null); }} onProject={setProject} onDialog={setDialogOpen} />
        )}
      </Drawer>
      {form && <LeadForm lead={form.lead} people={people} today={today} firmId={firmId} onClose={() => setForm(null)} onSaved={setOpenId} />}
      {lost && <LostDialog lead={lost} firmId={firmId} onClose={() => setLost(null)} />}
      {project?.clientId && (
        <NewProjectDrawer key={project.id} open onClose={() => setProject(null)}
          lead={{ id: project.id, clientId: project.clientId, name: [project.name, project.projectType].filter(Boolean).join(" "), location: project.location }} />
      )}
    </div>
  );
}
