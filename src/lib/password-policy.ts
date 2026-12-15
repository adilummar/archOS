/** One rule for every place a password is set (shared by the pages and the server). */
export const MIN_PASSWORD_LENGTH = 8;

/** What is wrong with a new password, or null when it is fine. */
export function passwordProblem(value: unknown): string | null {
  if (typeof value !== "string" || value.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (!value.trim()) return "Password cannot be only spaces";
  // bcrypt ignores everything after 72 bytes, so a longer password would be weaker than it looks.
  if (new TextEncoder().encode(value).length > 72) return "Password is too long (72 characters at most)";
  return null;
}

export function assertPassword(value: unknown): string {
  const problem = passwordProblem(value);
  if (problem) throw Object.assign(new Error(problem), { statusCode: 400, safe: true });
  return value as string;
}
