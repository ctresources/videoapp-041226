import "./home.css";
import Image from "next/image";
import Link from "next/link";
import type { Metadata } from "next";
import { Camera, Mic, Sparkles } from "lucide-react";
import { canonicalUrl } from "@/lib/seo/public-pages";
import { SiteNav } from "@/components/marketing/site-nav";
import { SiteFooter } from "@/components/marketing/site-footer";
import { HomeDemoVideo } from "@/components/marketing/home-demo-video";
import { pricingTiers } from "@/components/marketing/pricing-section";
import { LANDING_FAQS } from "@/lib/marketing/content";
import { ReviewCards } from "@/components/community/review-cards";
import { siteReviews } from "@/lib/community/reviews";
import { listPublishedPosts, postDate, readMinutes } from "@/lib/blog/posts";

/** The newest blog posts are shown, so the page is rebuilt now and then (as /blog is). */
export const revalidate = 300;

// Title and description come from the root layout.
export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/") },
};

/*
 * The home page, redesigned 2026-12-14 from the owner's own design file
 * ("My recommendation" version, approved): more pictures, less text. Styles
 * live in ./home.css, scoped under .sr-home. The founder section was taken out
 * at her ask; her platform demo video sits under the three steps instead.
 */

// The platform demo: her video about SparkReels (was "See It For Yourself").
const PLATFORM_DEMO_URL =
  "https://fifryrqhrfnzbwpvvvkz.supabase.co/storage/v1/object/public/videos/0eeae470-2851-4578-95d1-7b0be1c3e0f6/32ae9e92-9999-4644-ac83-91951d3353c7.mp4";

const IMG = "/images/home";
const unsplash = (id: string, w: number) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=80`;

// Scrolling video-type rows, kept from the old page at the owner's ask.
// `len` is the real finished length; AI videos run up to 2 minutes.
const marqueeRow1 = [
  { label: "Market Update", len: "2 min", id: "1542744095-291d1f67b221" },
  { label: "Listing Video", len: "90 sec", id: "1762811054947-605b20298615" },
  { label: "Neighborhood Tour", len: "2 min", id: "1555192881-efc55b7550f5" },
  { label: "Just Sold", len: "60 sec", id: "1741156386380-0236c72eb6f9" },
  // Own picture (2026-12-17): the stock one matched Just Sold's keys photo.
  { label: "Buyer Tips", len: "2 min", id: "", src: "/studio/cat-buyers.webp" },
  { label: "Interest Rate Update", len: "60 sec", id: "1648201637025-1c77b9be3013" },
  { label: "Open House Recap", len: "90 sec", id: "1781797221329-c3d083ab6d99" },
  { label: "Local Market Deep Dive", len: "2 min", id: "1780584447740-687fb6ff14eb" },
];
const marqueeRow2 = [
  { label: "Seller Tips", len: "2 min", id: "1554224155-6726b3ff858f" },
  { label: "Price Reduction", len: "60 sec", id: "1709880945165-d2208c6ad2ec" },
  { label: "New Construction Tour", len: "2 min", id: "1587582423116-ec07293f0395" },
  { label: "Investment Property", len: "2 min", id: "1543071293-d91175a68672" },
  { label: "Luxury Listing", len: "90 sec", id: "1682184805271-11671b7ecf4c" },
  { label: "School District Tour", len: "2 min", id: "1767589565213-1daee51888b2" },
  { label: "Coming Soon", len: "60 sec", id: "1777106322601-578dc9213ace" },
  { label: "Condo Showcase", len: "2 min", id: "1515263487990-61b07816b324" },
];

// 30+ is true: the topic browser holds 33 templates (components/create/content-templates.tsx).
const topicTiles = [
  { label: "Market Update", src: `${IMG}/step-speak.jpg` },
  { label: "Neighborhood Tour", src: `${IMG}/topic-neighborhood-tour.jpg` },
  { label: "Just Sold", src: `${IMG}/topic-just-sold.jpg` },
  { label: "Listing Video", src: `${IMG}/step-spark.jpg` },
];

const segments = [
  { name: "Solo Agents", id: "1656399910089-b7ead999bf23" },
  { name: "Camera-Shy Agents", id: "1625123628039-6053583b86cc" },
  { name: "Team Leaders", id: "1542744173-8e7e53415bb0" },
  { name: "New Agents", id: "1758518732130-4b51da74b0b6" },
];

// The Start screen's tiles, words as in the app. Do it for me is AutoSparks
// (paid plans); Spark Podcast is Producer and up (lib/usage/allowance.ts).
const studioMain = [
  { title: "Speak it or type it", desc: "Tell Sparklee your topic, or pick an idea.", img: "/studio/speak-it.webp", tag: "" },
  { title: "Do it for me", desc: "Sparklee picks this week's video. You just approve.", img: "/studio/do-it-for-me.webp", tag: "Paid plans" },
  { title: "Quick Reels", desc: "Ready-made templates.", img: "/studio/quick-reels.webp", tag: "" },
];
const studioOthers = [
  { title: "Blog", desc: "A full article for your site.", img: "/studio/blog.webp", tag: "" },
  { title: "Listings & photos", desc: "A reel from your photos.", img: "/studio/listings.webp", tag: "" },
  { title: "Spark Podcast", desc: "You at the desk, talking.", img: "/studio/podcast.webp", tag: "Producer plan" },
];

type MarqueeCard = { label: string; len: string; id: string; src?: string };

function Marquee({ row, dir }: { row: MarqueeCard[]; dir: "left" | "right" }) {
  return (
    <div className="mtrack">
      <div className={`mrow ${dir}`}>
        {/* duplicated for a seamless loop */}
        {[...row, ...row].map(({ label, len, id, src }, i) => (
          <div key={i} className="mcard" aria-hidden={i >= row.length}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src ?? unsplash(id, 400)} alt={label} loading="lazy" />
            <div>
              <b>{label}</b>
              <small>AI-generated · {len}</small>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The blog section (2026-12-16, the owner's ask: "add the blog section back").
 * The old home page had three blog cards; the redesign dropped them. What a
 * blog post is, in the names CLAUDE.md lists, and the three newest posts.
 */
const blogPoints = [
  { title: "A blog post with every video", text: "Every video comes with a full article for your own site, usually 1,000 to 1,500 words, in Your Share Kit." },
  { title: "Or a blog post on its own", text: "About your town, a listing or a question buyers ask. A blog post never uses a video from your plan." },
  { title: "Written to be found", text: "Headings are the questions people search, answered in the first line, the shape Google and AI assistants quote. Copy it to your site as HTML." },
];

export default async function LandingPage() {
  const faqs = LANDING_FAQS.slice(0, 4);
  // The three newest with something to show: a cover, or a frame of the post's video.
  const posts = (await listPublishedPosts(10)).filter((p) => p.cover_url || p.video_url).slice(0, 3);
  // Only reviews whose writers agreed to it and the owner picked; none hides the section.
  const reviews = await siteReviews();
  return (
    <div className="sr-home">
      <SiteNav variant="dark" />

      {/* ── Hero ── */}
      <header className="hero">
        <div className="wrap">
          <div>
            {/* Headline from the approved mockup docs/mockups/home-headline.html
                (Option A, 2026-12-18): who it's for, what they get, no camera. */}
            <span className="eyebrow" style={{ color: "var(--gold)" }}>AI video for real estate agents</span>
            <h1 className="long">
              Create real estate videos every week, <em>without ever getting on camera.</em>
            </h1>
            {/* The other way in (2026-12-18, the owner's ask): camera is a choice too. */}
            <p className="alt">Prefer to be on camera? Record yourself with the built-in teleprompter.</p>
            <p className="lead">
              Talk for a minute. SparkReels writes it, turns it into a video of you, and posts it for you.
            </p>
            <div className="ctas">
              <Link className="btn btn-gold" href="/beta">Make My First Video Free →</Link>
              <a className="btn btn-ghost" href="#how-it-works">See How It Works</a>
            </div>
            <p className="fine">First 100 agents: 1 free AI video. No credit card.</p>
          </div>
          <div className="hero-img">
            <div className="photo">
              <Image
                src={`${IMG}/hero-agent-sofa.jpg`}
                alt="Real estate agent relaxing on her sofa with coffee while her video is made for her"
                fill
                priority
                sizes="(max-width: 980px) 100vw, 580px"
                className="object-cover"
              />
            </div>
            <div className="chip a"><span className="rec" /> Recording… &ldquo;Make a market update&rdquo;</div>
            <div className="chip b">
              <span className="dot">✓</span>
              <div>Posted to 4 accounts<small>YouTube · Instagram · Facebook · Google</small></div>
            </div>
            <div className="chip c">AI avatar or your camera + teleprompter ✦</div>
          </div>
        </div>
      </header>

      {/* ── The video, right under the hero ── */}
      <section className="demo" id="demo">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow" style={{ color: "var(--gold)" }}>See it in action</span>
            <h2>This video was made <em>with SparkReels.</em></h2>
            <p className="demo-label">Montgomery County market update <b>·</b> made with a Digital Twin</p>
          </div>
          <HomeDemoVideo />
        </div>
      </section>

      {/* ── Three steps ── the id stays how-it-works: the top bar links to it. */}
      <section id="how-it-works">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">How easy it is</span>
            <h2>Three steps. Zero editing.</h2>
          </div>
          <div className="steps">
            <article className="step">
              <div className="img">
                <Image src={`${IMG}/step-speak.jpg`} alt="Agent speaking to camera" fill sizes="(max-width: 980px) 480px, 380px" className="object-cover" />
                <span className="num">1</span>
                <span className="mic"><Mic size={14} className="inline -mt-0.5 mr-1" />Hit the mic</span>
              </div>
              <div className="txt"><h3>Speak</h3></div>
            </article>
            <article className="step">
              <div className="img">
                <Image src={`${IMG}/step-spark.jpg`} alt="Finished listing video frame" fill sizes="(max-width: 980px) 480px, 380px" className="object-cover" />
                <span className="num">2</span>
                <div className="checks">
                  <b>✓</b>Script written<br /><b>✓</b>Local b-roll found<br /><b>✓</b>Captions &amp; music added
                </div>
              </div>
              <div className="txt"><h3>Spark</h3></div>
            </article>
            <article className="step">
              <div className="img">
                <Image src={`${IMG}/step-share.jpg`} alt="Videos on social feeds" fill sizes="(max-width: 980px) 480px, 380px" className="object-cover" />
                <span className="num">3</span>
              </div>
              <div className="txt"><h3>Share</h3></div>
            </article>
          </div>

          {/* Her platform demo, kept at her ask (2026-12-14). Click to play. */}
          <figure className="platform-demo">
            <div className="vframe">
              <video
                src={PLATFORM_DEMO_URL}
                poster="/hero/sparkreels-demo-poster.jpg"
                controls
                playsInline
                preload="metadata"
                aria-label="SparkReels platform demo"
              />
            </div>
            <figcaption>
              Watch the platform demo
              <span>Wondering whether an AI avatar will look and sound like you? Watch before you decide.</span>
            </figcaption>
          </figure>
        </div>
      </section>

      {/* ── Scrolling video types ── */}
      <section className="gallery">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow" style={{ color: "var(--gold)" }}>Made in minutes</span>
            <h2>Every kind of video, <em>one button.</em></h2>
          </div>
        </div>
        <Marquee row={marqueeRow1} dir="left" />
        <Marquee row={marqueeRow2} dir="right" />
      </section>

      {/* ── On camera or not ── */}
      <section className="choice" id="choice">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">On camera or not</span>
            <h2>Your camera, your choice.</h2>
          </div>
          <div className="choice-grid">
            <article className="ccard">
              <div className="img">
                <Image src={`${IMG}/camera-teleprompter.jpg`} alt="Agent recording herself with a phone on a tripod" fill sizes="(max-width: 980px) 560px, 590px" className="object-cover" />
                <span className="pill"><Camera size={14} className="inline -mt-0.5 mr-1.5" />On camera</span>
              </div>
              <div className="txt"><h3>Teleprompter + script</h3></div>
            </article>
            <article className="ccard">
              <div className="img">
                <Image src={`${IMG}/camera-avatar.jpg`} alt="AI avatar presenter on a laptop and phone screen" fill sizes="(max-width: 980px) 560px, 590px" className="object-cover" />
                <span className="pill"><Sparkles size={14} className="inline -mt-0.5 mr-1.5" />No camera needed</span>
              </div>
              <div className="txt"><h3>AI avatar</h3></div>
            </article>
          </div>
          <div className="topics">
            <div className="thead">
              <div className="big">30+</div>
              <h3>Ready-made topic ideas</h3>
            </div>
            <p className="tline">Not sure what to say? Tap a topic and go — no freezing up, no running out of ideas.</p>
            <div className="timgs">
              {topicTiles.map(({ label, src }) => (
                <div key={label} className="timg">
                  <Image src={src} alt={label} fill sizes="(max-width: 980px) 50vw, 270px" className="object-cover" />
                  <b>{label}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── Who it's for ── */}
      <section className="who" id="who">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">Who it&rsquo;s for</span>
            <h2>Who it&rsquo;s for.</h2>
          </div>
          <div className="wgrid">
            {segments.map(({ name, id }) => (
              <div key={name} className="wtile">
                <Image src={unsplash(id, 700)} alt={name} fill sizes="(max-width: 980px) 50vw, 380px" className="object-cover" />
                <b>{name}</b>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Why agents love it ── */}
      <section className="benefits">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">Why agents love it</span>
            <h2>More visibility. Less hustle.</h2>
          </div>
          <div className="tiles">
            <div className="tile big">
              <Image src={`${IMG}/benefit-go-to-agent.jpg`} alt="Agent shaking hands with happy clients" fill sizes="(max-width: 980px) 100vw, 650px" className="object-cover" />
              <div className="t"><span className="tag">The goal</span><h3>Become the go-to agent</h3></div>
            </div>
            <div className="tile">
              <Image src={`${IMG}/benefit-save-hours.jpg`} alt="Real estate agent filming a quick video in front of a home" fill sizes="(max-width: 980px) 100vw, 540px" className="object-cover" />
              <div className="t"><h3>Save hours every week</h3></div>
            </div>
            <div className="tile">
              <Image src={`${IMG}/step-share.jpg`} alt="Listing videos on phone feeds" fill sizes="(max-width: 980px) 100vw, 540px" className="object-cover" style={{ objectPosition: "center 15%" }} />
              <div className="t"><h3>Show up everywhere</h3></div>
            </div>
          </div>
        </div>
      </section>

      {/* ── What agents say ── real reviews, from Community & Support (2026-12-19). */}
      {reviews.length > 0 && (
        <section className="reviews" id="reviews">
          <div className="wrap">
            <div className="head">
              <span className="eyebrow" style={{ color: "var(--gold)" }}>Reviews</span>
              <h2>What agents say</h2>
            </div>
            <ReviewCards reviews={reviews} />
          </div>
        </section>
      )}

      {/* ── Spark Studio ── the app's Start screen (components/studio/studio-start.tsx),
          shown to visitors: same pictures and words, every card goes to sign-up. */}
      <section className="studio" id="studio">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">Spark Studio</span>
            <h2>Choose how you want to start.</h2>
          </div>
          <div className="sgrid">
            {studioMain.map((c) => (
              <Link key={c.title} href="/beta" className="scard">
                <span className="simg">
                  <Image src={c.img} alt="" fill sizes="(max-width: 980px) 100vw, 380px" className="object-cover" />
                  {c.tag && <span className="stag">{c.tag}</span>}
                </span>
                <span className="stitle">{c.title}</span>
                <span className="sdesc">{c.desc}</span>
              </Link>
            ))}
          </div>
          <div className="sdivider"><span />Or create something else<span /></div>
          <div className="sgrid4">
            {studioOthers.map((c) => (
              <Link key={c.title} href="/beta" className="smini">
                <span className="simg">
                  <Image src={c.img} alt="" fill sizes="(max-width: 980px) 50vw, 380px" className="object-cover" />
                  {c.tag && <span className="stag">{c.tag}</span>}
                </span>
                <b>{c.title}</b>
                <small>{c.desc}</small>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* ── Blog ── */}
      <section className="blog" id="blog">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">Blog posts</span>
            <h2>Be the answer, <em>not just the video.</em></h2>
            <p className="sub">Unlimited blog posts, included on every paid plan.</p>
          </div>
          <div className="bpoints">
            {blogPoints.map((b, i) => (
              <div key={b.title} className="bpoint">
                <span className="bnum">{i + 1}</span>
                <h3>{b.title}</h3>
                <p>{b.text}</p>
              </div>
            ))}
          </div>
          {posts.length > 0 && (
            <>
              <div className="sdivider"><span />Fresh from our blog<span /></div>
              <div className="bposts">
                {posts.map((p) => (
                  <Link key={p.id} href={`/blog/${p.slug}`} className="bpost">
                    <span className="bimg">
                      {p.cover_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.cover_url} alt="" loading="lazy" />
                      ) : p.video_url ? (
                        // No cover: a still from the post's own video, loaded no further than that frame.
                        <video src={`${p.video_url.split("#")[0]}#t=2`} muted playsInline preload="metadata" aria-hidden="true" />
                      ) : null}
                      {p.video_url && <span className="stag">▶ Video</span>}
                    </span>
                    {p.topic && <span className="btopic">{p.topic}</span>}
                    <b>{p.title}</b>
                    <small>{[postDate(p.published_at), `${readMinutes(p.word_count)} min read`].join(" · ")}</small>
                  </Link>
                ))}
              </div>
              <p className="faq-all"><Link href="/blog">Read the blog →</Link></p>
            </>
          )}
        </div>
      </section>

      {/* ── Pricing ── the id stays: /beta, /register and checkout link to /#pricing.
          Plan facts come from pricingTiers, the same list /pricing uses. */}
      <section id="pricing">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">Simple pricing</span>
            <h2>Pick how you want to show up.</h2>
            <p className="sub">Billed monthly. No long-term contracts. Cancel anytime.</p>
          </div>
          <div className="price-grid">
            {pricingTiers.map((t) => (
              <div key={t.name} className={`plan${t.highlighted ? " pop" : ""}`}>
                {t.badge && <span className="badge">{t.badge}</span>}
                <span className="nm">{t.name}</span>
                <h3>{t.positioning}</h3>
                <div className="pr">{t.price}<small> {t.period}</small></div>
                <ul>
                  <li>{t.main.title}, {t.main.sub.charAt(0).toLowerCase() + t.main.sub.slice(1)}</li>
                  {t.highlights.map((h) => <li key={h}>{h}</li>)}
                </ul>
                <a className={`btn ${t.highlighted ? "btn-gold" : "btn-dark"}`} href={t.href}>{t.cta}</a>
              </div>
            ))}
          </div>
          <p className="price-note">
            Need more videos some months? Add one anytime for $25. · <Link href="/pricing">Compare every feature</Link>
          </p>
        </div>
      </section>

      {/* ── FAQ ── the first four; the full list (with FAQ schema) is on /faq. */}
      <section className="faq" id="faq">
        <div className="wrap">
          <div className="head">
            <span className="eyebrow">FAQ</span>
            <h2>Questions agents ask</h2>
          </div>
          <div className="faq-list">
            {faqs.map(({ q, a }) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
          <p className="faq-all"><Link href="/faq">All questions →</Link></p>
        </div>
      </section>

      {/* ── Final call to action ── */}
      <div className="final">
        <div className="wrap">
          <div className="cta-card">
            <Image src={`${IMG}/benefit-go-to-agent.jpg`} alt="" fill sizes="1200px" className="object-cover" style={{ objectPosition: "center 35%" }} />
            <h2>Be the agent they <em>see first and remember</em></h2>
            <p>Make your first video free. It takes about a minute of your time.</p>
            <div className="ctas">
              <Link className="btn btn-gold" href="/beta">Make My First Video Free →</Link>
              <a className="btn btn-ghost" href="https://calendly.com/ctresources/strategy-call">Book a Strategy Call</a>
            </div>
            <p className="fine">
              {["No credit card", "No camera needed", "Fair Housing compliant", "Cancel anytime"].map((t, i) => (
                <span key={t} style={{ whiteSpace: "nowrap" }}>{i > 0 && " · "}{t}</span>
              ))}
            </p>
          </div>
        </div>
      </div>

      <SiteFooter />
    </div>
  );
}
