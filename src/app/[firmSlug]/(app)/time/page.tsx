import { redirect } from "next/navigation";

/**
 * The standalone Time Tracker was a browser-local mock clock (Zustand), separate from the real work-session time. It is retired: time is
 * recorded by check-in and task timers (Attendance, My Work, the project and staff time views). Old links land on Attendance.
 */
export default async function TimeRedirect({ params }: { params: Promise<{ firmSlug: string }> }) {
  const { firmSlug } = await params;
  redirect(`/${firmSlug}/attendance`);
}
