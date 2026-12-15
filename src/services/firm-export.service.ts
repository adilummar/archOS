/** Everything a firm recorded, as spreadsheets in a ZIP: to hand over when it leaves, or to keep before it is deleted. */
import { platformPrisma } from "@/lib/platform-db";
import { inputError } from "@/lib/platform-firm-input";
import { toCsv, zip } from "@/lib/csv-zip";
import { FIRM_TABLES } from "./firm-data";
import { recordPlatformAudit, type PlatformActor } from "./platform-audit.service";

type Row = Record<string, unknown>;
/** Never leaves the database. */
const SECRET = new Set(["passwordHash"]);
/** How ARCH OS treats the firm, not the firm's own data. */
const INTERNAL = new Set(["status", "archivedAt", "onboardingState", "enabledFeatures", "projectLimitOverride", "planType"]);

/** The database keeps UTC without a zone; people read it in the firm's own time. A value at midnight UTC is a plain date. */
function writer(timeZone: string) {
  const format = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "short", timeStyle: "medium" });
  return (v: unknown): string => {
    if (v === null || v === undefined) return "";
    if (v instanceof Date) return v.getTime() % 86_400_000 === 0 ? v.toISOString().slice(0, 10) : format.format(v);
    if (Array.isArray(v)) return v.join(", ");
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (typeof v === "object" && v.constructor === Object) return JSON.stringify(v);
    // A picture stored as text is far longer than a spreadsheet cell can hold.
    const s = String(v);
    return s.startsWith("data:") ? "(picture, not included)" : s;
  };
}

/** After each "...Id" column that points at something with a name, a column with that name: assigneeId, assignee. */
function table(rows: Row[], names: Map<string, string>, text: (v: unknown) => string): string[][] {
  const columns = Object.keys(rows[0]).filter((c) => c !== "firmId" && !SECRET.has(c)).flatMap((c) => {
    const named = c.endsWith("Id") && rows.some((r) => names.has(r[c] as string));
    return named ? [{ head: c, of: (r: Row) => text(r[c]) }, { head: c.slice(0, -2), of: (r: Row) => names.get(r[c] as string) ?? "" }] : [{ head: c, of: (r: Row) => text(r[c]) }];
  });
  return [columns.map((c) => c.head), ...rows.map((r) => columns.map((c) => c.of(r)))];
}

export async function exportFirm(actor: PlatformActor, firmId: string): Promise<{ fileName: string; data: Buffer }> {
  const { firm, sheets } = await platformPrisma.$transaction(async (tx) => {
    // One moment for all files, however long the reading takes.
    await tx.$executeRawUnsafe("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const [found] = await tx.$queryRaw<Row[]>`SELECT * FROM "Firm" WHERE "id" = ${firmId}`;
    if (!found) throw inputError("Firm not found", 404);
    const list: { file: string; rows: Row[] }[] = [];
    for (const { table: name, file, via } of FIRM_TABLES) {
      if (!file) continue;
      const where = via ? `"${via.column}" IN (SELECT "id" FROM "${via.parent}" WHERE "firmId" = $1)` : `"firmId" = $1`;
      const rows = await tx.$queryRawUnsafe<Row[]>(`SELECT * FROM "${name}" WHERE ${where} ORDER BY 1`, firmId);
      if (rows.length) list.push({ file, rows });
    }
    for (const { file, name, column, ids } of TEMPLATE_PARTS) {
      const rows = await tx.$queryRawUnsafe<Row[]>(`SELECT * FROM "${name}" WHERE "${column}" IN (${ids}) ORDER BY 1`, firmId);
      if (rows.length) list.push({ file, rows });
    }
    return { firm: found, sheets: list };
  }, { timeout: 120_000 });

  const names = new Map<string, string>();
  for (const { rows } of sheets) for (const r of rows) if (typeof r.id === "string" && (r.name || r.title)) names.set(r.id, String(r.name ?? r.title));
  const timeZone = typeof firm.timezone === "string" && firm.timezone ? firm.timezone : "Asia/Kolkata";
  const text = writer(timeZone);
  const company = Object.entries(firm).filter(([k]) => k !== "id" && !INTERNAL.has(k)).map(([k, v]) => [k, text(v)]);
  const files = [
    { name: "Read me.txt", content: `Data of ${firm.name} from ARCH OS, ${text(new Date())}.\r\nTimes are in ${timeZone}. Open the files with Excel or Google Sheets.\r\nPasswords are not included.\r\n` },
    { name: "Company.csv", content: toCsv([["field", "value"], ...company]) },
    ...sheets.sort((a, b) => a.file.localeCompare(b.file)).map((s) => ({ name: `${s.file}.csv`, content: toCsv(table(s.rows, names, text)) })),
  ];
  const data = zip(files);
  // Recorded only once the file exists, and before it is handed over.
  await recordPlatformAudit(platformPrisma, actor, "firm_exported", { firm: { id: firmId, name: String(firm.name) }, detail: `${files.length - 1} files, ${sheets.reduce((n, s) => n + s.rows.length, 0)} rows` });
  return { fileName: `${firm.slug}-archos-data-${new Date().toISOString().slice(0, 10)}.zip`, data };
}

/** The inside of project templates, two and three levels below the firm. Deleted by cascade. */
const TEMPLATES = `SELECT "id" FROM "ProjectTemplate" WHERE "firmId" = $1`;
const TEMPLATE_STAGES = `SELECT "id" FROM "TemplateStage" WHERE "templateId" IN (${TEMPLATES})`;
const TEMPLATE_PARTS = [
  { file: "Template stages", name: "TemplateStage", column: "templateId", ids: TEMPLATES },
  { file: "Template tasks", name: "TemplateTask", column: "stageId", ids: TEMPLATE_STAGES },
  { file: "Template subtasks", name: "TemplateSubtask", column: "taskId", ids: `SELECT "id" FROM "TemplateTask" WHERE "stageId" IN (${TEMPLATE_STAGES})` },
] as const;
