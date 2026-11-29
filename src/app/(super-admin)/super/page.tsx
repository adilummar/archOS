import { redirect } from "next/navigation";

/** The old store-backed platform page (browser-local mock data). The real platform portal is /super-admin. */
export default function OldSuperAdminRedirect() {
  redirect("/super-admin");
}
