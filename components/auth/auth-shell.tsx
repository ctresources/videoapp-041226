import Link from "next/link";
import { ShinyLogo } from "@/components/marketing/shiny-logo";

/**
 * The dark-and-gold frame shared by /login and /register, matching the home
 * page (approved mockup docs/mockups/signup-path.html, 2026-12-17).
 * Left: a dark panel with the logo and whatever the page puts there.
 * Right: the cream form. On a phone the panel sits above the form.
 */
export function AuthShell({ side, children }: { side: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-[1fr_1.1fr] bg-[#fbf3e4]">
      <aside className="bg-[#151517] bg-[radial-gradient(700px_500px_at_30%_20%,rgba(212,162,76,.2),transparent_60%)] text-white px-6 sm:px-12 py-6 lg:py-8 flex flex-col">
        <Link href="/" className="self-start mb-8 lg:mb-20">
          <ShinyLogo className="w-[160px] sm:w-[200px]" onDark />
        </Link>
        {side}
      </aside>
      <main className="px-6 sm:px-12 lg:px-16 py-10 lg:py-14 flex flex-col justify-center">
        <div className="w-full max-w-[520px] mx-auto">{children}</div>
      </main>
    </div>
  );
}

/** Small gold capitals above a headline. */
export function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="block text-xs sm:text-[13px] font-extrabold tracking-[.16em] uppercase text-[#D4A24C] mb-4">
      {children}
    </span>
  );
}

/** Playfair headline for the dark panel; wrap the gold words in <em>. */
export function SideHeadline({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-white font-display font-bold text-4xl sm:text-[46px] leading-[1.08] [&_em]:text-[#D4A24C]">
      {children}
    </h2>
  );
}

export const goldButton =
  "w-full inline-flex items-center justify-center gap-2 rounded-full px-5 py-4 text-[17px] font-bold text-[#0B0B0C] " +
  "bg-[linear-gradient(135deg,#E3B35A,#D4A24C_55%,#BA7517)] shadow-[0_10px_30px_-8px_rgba(212,162,76,.7)] " +
  "hover:brightness-105 disabled:opacity-60 transition";

export const outlineButton =
  "w-full inline-flex items-center justify-center gap-3 rounded-full px-5 py-4 text-[17px] font-bold " +
  "bg-white border-[1.5px] border-[#d8d2c4] text-[#151517] hover:border-[#BA7517] disabled:opacity-60 transition";

/** Gold-ringed fields for the cream form (passed to <Input className>). */
export const creamField = "py-3.5 text-base rounded-[14px] border-[1.5px] border-[#e8d9b8] focus:ring-[#D4A24C]";

export function OrDivider({ label = "or" }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-[#a49d8f] my-4">
      <span className="h-px flex-1 bg-[#e6e0d4]" />
      {label}
      <span className="h-px flex-1 bg-[#e6e0d4]" />
    </div>
  );
}

export function GoogleIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}
