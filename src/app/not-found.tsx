export const metadata = { title: "Page not found | ARCH OS" };

/** One 404 for the whole app: an address that does not exist, or a firm address nobody has. No sign-in form, no links into the app. */
export default function NotFound() {
  return (
    <main className="min-h-screen bg-canvas text-primary flex items-center justify-center p-4 font-sans">
      <div className="max-w-md w-full bg-surface border border-border p-8 rounded-xl shadow-lg text-center flex flex-col gap-3">
        <p className="text-sm font-mono text-muted">404</p>
        <h1 className="text-2xl font-bold">Page not found</h1>
        <p className="text-secondary">This address does not exist. Check the web address you were given and try again.</p>
      </div>
    </main>
  );
}
