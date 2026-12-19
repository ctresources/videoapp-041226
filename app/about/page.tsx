import "../home.css";
import "./about.css";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { SiteNav } from "@/components/marketing/site-nav";
import { SiteFooter } from "@/components/marketing/site-footer";
import { SHARE_IMAGE, SHARE_IMAGES, SITE_URL, canonicalUrl } from "@/lib/seo/public-pages";

const title = "About Carmella Thompson, Founder of SparkReels.ai";
const description =
  "Carmella Thompson, a REALTOR® with over 22 years in real estate and an AI trainer, on why she created SparkReels.ai: to make videos, blogs and social posts easier.";
const PHOTO = "/images/carmella-thompson.jpg";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: canonicalUrl("/about") },
  openGraph: { title, description, url: canonicalUrl("/about"), type: "website", images: SHARE_IMAGES },
  twitter: { card: "summary_large_image", title, description, images: [SHARE_IMAGE] },
};

/** Who founded SparkReels, for Google and AI assistants. Only what the page itself says. */
const SCHEMA = {
  "@context": "https://schema.org",
  "@type": "AboutPage",
  url: canonicalUrl("/about"),
  name: title,
  mainEntity: {
    "@type": "Person",
    name: "Carmella Thompson",
    jobTitle: "Founder of SparkReels.ai",
    description: "REALTOR®, Certified AI Real Estate Agent, mentor, global AI trainer, consultant, and founder of SparkReels.ai.",
    image: `${SITE_URL}${PHOTO}`,
    worksFor: { "@type": "Organization", name: "SparkReels.ai", url: `${SITE_URL}/` },
  },
};

const FRUSTRATIONS = [
  "I don't have time to create content.",
  "I don't feel comfortable in front of a camera.",
  "I don't know what to talk about.",
  "There are too many platforms and tools to learn.",
  "I know I need to be more visible online, but I don't know where to start.",
];

/**
 * About (2026-12-19): the owner's own words, kept as they wrote them, from the
 * approved mockup docs/mockups/about-page.html. Its own page, linked in the
 * footer; the owner keeps the founder story off the home page.
 */
export default function AboutPage() {
  return (
    <div className="sr-home sr-about">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }} />
      <SiteNav variant="dark" />

      <header className="hero">
        <div className="wrap">
          <div>
            <span className="eyebrow" style={{ color: "var(--gold)" }}>About Me &amp; Why I Created SparkReels.ai</span>
            <h1>Turning Experience <em>Into Innovation</em></h1>
            <p>
              I&apos;m Carmella Thompson, a REALTOR®, Certified AI Real Estate Agent, mentor, global AI trainer,
              consultant, and founder of SparkReels.ai.
            </p>
            <p>
              With over 22 years of real estate experience, I&apos;ve built my career on embracing innovation, continuous
              learning, and helping others succeed. My passion for artificial intelligence has evolved beyond using
              technology in my own business to empowering real estate professionals, entrepreneurs, and small business
              owners to use AI with confidence.
            </p>
          </div>
          <div className="portrait">
            <Image src={PHOTO} alt="Carmella Thompson, founder of SparkReels.ai" width={1100} height={1147} priority sizes="(max-width: 980px) 90vw, 440px" />
          </div>
        </div>
      </header>

      <section className="belief">
        <div className="wrap">
          <p>
            I believe technology should simplify our lives, not complicate them. It should enhance our expertise, not
            replace our authenticity.
          </p>
        </div>
      </section>

      <section className="why">
        <div className="wrap">
          <h2>Why I Created SparkReels.ai</h2>
          <p className="lead">As a real estate professional and AI trainer, I kept hearing the same frustrations:</p>
          <ul className="quotes">
            {FRUSTRATIONS.map((q) => <li key={q}>&ldquo;{q}&rdquo;</li>)}
          </ul>
          <div className="story">
            <p>I understood these challenges because I experienced many of them myself.</p>
            <p>
              As consumers increasingly turn to AI-powered search engines and platforms like ChatGPT to find trusted
              professionals, consistently sharing our knowledge and expertise is becoming more important than ever.
            </p>
            <p>I saw an opportunity to make content creation easier, more accessible, and less time-consuming.</p>
            <p className="big">That&apos;s why I created SparkReels.ai.</p>
            <p>
              I wanted to build a platform where professionals could turn their ideas, knowledge, and experience into
              videos, blogs, and social media content without juggling multiple tools or making content creation a second
              job.
            </p>
            <p>Whether you record yourself, use your AI avatar, or create with AI, the choice is yours every time.</p>
          </div>
        </div>
      </section>

      <section className="mission">
        <div className="wrap">
          <h2>My <em>Mission</em></h2>
          <p>
            My mission is to empower professionals to embrace AI without losing the personal connection that makes them
            unique.
          </p>
          <p className="voice">SparkReels.ai isn&apos;t about replacing your voice. It&apos;s about amplifying it.</p>
          <p>
            It&apos;s about helping you share what you know, build your personal brand, stay consistently visible, and
            create more opportunities to be discovered while spending more time doing what you do best.
          </p>
        </div>
      </section>

      <section className="end">
        <div className="wrap">
          <h2>You already have the expertise.<br />SparkReels helps you share it.</h2>
          <p className="tagline">Speak. Spark. Share.</p>
          <Link className="btn btn-gold" href="/beta">Start Free</Link>
          <div className="sign">
            <b>Carmella Thompson</b>
            <p>Founder of SparkReels.ai</p>
            <p>Certified AI Real Estate Agent | AI Trainer &amp; Consultant | Entrepreneur</p>
          </div>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
