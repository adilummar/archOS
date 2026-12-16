/**
 * One way to say who is invited to a meeting, used by the card and the drawer alike (audit MEET-01):
 * "2 members", "1 member + client", "client + 1 consultant". Null when nobody is invited.
 */
export function inviteSummary(members: number, client: boolean, consultants = 0): string | null {
  const parts: string[] = [];
  if (members > 0) parts.push(`${members} member${members === 1 ? "" : "s"}`);
  if (client) parts.push("client");
  if (consultants > 0) parts.push(`${consultants} consultant${consultants === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" + ") : null;
}
