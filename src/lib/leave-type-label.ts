/** Leave type code as shown to people: "annual" -> "Annual", "comp_off" -> "Comp off" (LEAVE-03). */
export function leaveTypeLabel(code: string | null | undefined): string {
  const words = (code ?? "").replace(/[_-]+/g, " ").trim();
  if (!words) return "Leave";
  return words.charAt(0).toUpperCase() + words.slice(1);
}
