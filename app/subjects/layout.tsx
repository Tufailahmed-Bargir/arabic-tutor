import Link from "next/link";
import { LibraryBig } from "lucide-react";
export const metadata = { robots: { index: false, follow: false } };
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-[#f6f6f0] text-[#192e2c]">
      <header className="border-b border-black/10 bg-white">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-8">
          <Link
            href="/subjects"
            className="flex items-center gap-2 text-lg font-semibold tracking-tight"
          >
            <LibraryBig aria-hidden />
            Ustadh{" "}
            <span className="ml-2 border-l pl-4 text-sm font-normal">
              My subjects
            </span>
          </Link>
          <Link
            href="/dashboard"
            className="text-sm font-medium hover:underline"
          >
            Arabic tutor
          </Link>
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-12">
        {children}
      </main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-sm text-slate-600 sm:px-8">
        Progress is saved in this browser on this device.
      </footer>
    </div>
  );
}
