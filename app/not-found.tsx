import Link from "next/link";
import type { Metadata } from "next";
import { SiteNav } from "@/components/marketing/site-nav";
import { SiteFooter } from "@/components/marketing/site-footer";

export const metadata: Metadata = {
  title: "Page not found — SparkReels",
  robots: { index: false },
};

/**
 * Any address that is no page (2026-12-17, from the site review): a real
 * "not found" with a way back, instead of the login page it used to show.
 */
export default function NotFound() {
  const link = "rounded-full border border-slate-200 px-5 py-2.5 text-lg font-semibold text-slate-700 hover:border-spark-amber hover:text-[#A3660F]";
  return (
    <div className="min-h-screen bg-white">
      <SiteNav />
      <section className="pt-36 pb-24 px-4 sm:px-6">
        <div className="max-w-[760px] mx-auto text-center">
          <p className="text-lg font-bold text-[#A3660F] uppercase tracking-widest mb-3">404</p>
          <h1 className="text-4xl sm:text-5xl font-black text-slate-900 mb-4">This page isn&apos;t here.</h1>
          <p className="text-xl text-slate-500 mb-10">The link may be old or mistyped.</p>
          <div className="flex flex-wrap justify-center gap-3">
            <Link href="/" className="rounded-full bg-spark-amber px-6 py-2.5 text-lg font-semibold text-white hover:opacity-90">Home</Link>
            <Link href="/pricing" className={link}>Pricing</Link>
            <Link href="/blog" className={link}>Blog</Link>
            <Link href="/faq" className={link}>FAQ</Link>
            <Link href="/login" className={link}>Log In</Link>
          </div>
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}
