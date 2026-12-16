"use client";
/** Expenses (step 5, module FINANCE: enforced by the app layout and the API). Everybody: their own; Admin and Accounts: all. */
import { useParams } from "next/navigation";
import { ExpensesPage } from "@/components/expenses/ExpensesPage";

export default function Page() {
  return <ExpensesPage firmSlug={useParams<{ firmSlug: string }>().firmSlug} />;
}
