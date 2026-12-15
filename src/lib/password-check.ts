import bcrypt from "bcryptjs";

// A real hash of a random value nobody knows. Comparing against it makes "no such account" take as long as "wrong password",
// so the answer time does not reveal which emails exist.
let decoy: Promise<string> | undefined;

export async function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (hash) return bcrypt.compare(password, hash);
  await bcrypt.compare(password, await (decoy ??= bcrypt.hash(crypto.randomUUID(), 10)));
  return false;
}
