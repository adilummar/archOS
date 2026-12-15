/** Choosing another client for a project must not rename the client it had before. WRITES test rows (see test_ws_kit). */
import { prisma, check, summary, ctxOf, mkFirm, mkUser, mkProject } from "./test_ws_kit";
import { updateProject } from "./src/services/project.service";

async function main() {
  const firm = await mkFirm();
  const admin = ctxOf(await mkUser(firm.id, "admin"));
  const lead = await mkUser(firm.id, "team_lead");
  const mk = (name: string) => prisma.client.create({ data: { firmId: firm.id, name, email: "" } });
  const [a, b] = [await mk("Asha"), await mk("Binu")];
  const project = (await mkProject(firm.id, lead.id, [])) as any;
  const id = project.id ?? project.project.id;
  await prisma.project.update({ where: { id }, data: { clientId: a.id, clientName: "Asha" } });
  const name = async (c: string) => (await prisma.client.findUniqueOrThrow({ where: { id: c } })).name;

  await updateProject(admin, id, { clientId: b.id, clientName: "Binu (Binu Homes)" } as any);
  check((await name(a.id)) === "Asha" && (await name(b.id)) === "Binu", "changing the project's client renames neither client");
  check((await prisma.project.findUniqueOrThrow({ where: { id } })).clientId === b.id, "the project has the new client");
  await updateProject(admin, id, { clientName: "Binu K" } as any);
  check((await name(b.id)) === "Binu K" && (await name(a.id)) === "Asha", "Edit Key Details still corrects the current client's name");
  process.exitCode = summary("client rename") ? 1 : 0;
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
