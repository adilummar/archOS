export const metadata = { title: "ARCH OS" };

/** Public front door: says what this is and where to sign in. It links to no admin or firm page. */
export default function Home() {
  return (
    <main className="min-h-screen bg-canvas text-primary flex items-center justify-center p-4 font-sans">
      <div className="max-w-md w-full bg-surface border border-border p-8 rounded-xl shadow-lg text-center flex flex-col gap-4">
        <h1 className="text-2xl font-bold text-accent tracking-wider">ARCH OS</h1>
        <p className="text-secondary">Practice management for architecture firms: projects, tasks, people and finance in one place.</p>
        <p className="text-sm text-muted">
          To sign in, open the web address your firm gave you (it looks like <span className="font-mono">archos.zainfoods.in/your-firm</span>).
        </p>
      </div>
    </main>
  );
}
