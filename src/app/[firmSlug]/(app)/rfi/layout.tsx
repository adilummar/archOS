import { notFound } from "next/navigation";

/**
 * Closed until rebuilt on the server (audit SITE-03): this page kept its records only in the browser's local storage, so
 * they were not shared with the team and were lost when browser data was cleared. Turning the module on does not open it.
 */
export default function ClosedModuleLayout(): never {
  notFound();
}
