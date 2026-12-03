import Link from "next/link";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

function sessionsUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && url.hostname.endsWith(".ts.net") && url.pathname === "/sessions" &&
        !url.username && !url.password && !url.hash && !url.search) return url.href;
  } catch {
    return null;
  }
  return null;
}

export default function SessionsPage() {
  const destination = sessionsUrl(process.env.ARCADIA_SESSIONS_URL);
  if (destination) redirect(destination);
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-ink">Sessions</h1>
      <p className="mt-2 text-muted">Live terminal access is awaiting setup on this host.</p>
      <Link href="/" className="mt-5 inline-block font-medium text-moss">Back to Arcadia</Link>
    </main>
  );
}
