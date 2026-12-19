/**
 * Spark Studio's video ideas library (2026-12-12, from Grok's design the
 * owner chose). 50 ideas in six topics.
 *
 * `desc` says what SparkReels makes TODAY, honestly. `later` is the effect
 * Grok's design promised that is not built yet: Part 3 builds them one at a
 * time, and an idea's desc is upgraded when its effect works.
 *
 * `topic` is what goes in the topic box; {town} becomes the agent's town.
 * `how` says where it is made: "topic" runs the steps (Sparklee writes the
 * script), "listing" opens Listings & photos (the agent's own photos).
 * `look` (part 3) is the photo reel look a "listing" idea opens with.
 */

import type { VideoLook } from "@/lib/video/video-look";

export type IdeaCat = "listings" | "market" | "buyers" | "sellers" | "brand" | "leads";
export type IdeaFormat = "Reel" | "Slideshow" | "Talking head";
/** On-screen cards over an avatar video (part 3, lib/studio/cards.ts). */
export type CardKind = "checklist" | "countdown" | "myths" | "timeline" | "compare" | "choice" | "cta" | "name"
  // Charts (docs/mockups/studio-charts.html)
  | "stat" | "gauge" | "needle" | "trend" | "bars" | "stack" | "gap" | "sold"
  // Maps (docs/mockups/studio-maps.html)
  | "pin" | "route" | "comps";

export interface StudioIdea {
  id: string;
  title: string;
  desc: string;
  cat: IdeaCat;
  format: IdeaFormat;
  how: "topic" | "listing";
  topic: string;
  /** The effect not built yet (Part 3). */
  later?: string;
  /** A "listing" idea's Photo reel look, when it has its own effect. */
  look?: Partial<VideoLook>;
  /** The on-screen card an avatar video from this idea gets. */
  card?: CardKind;
}

export const IDEA_CATS: { id: IdeaCat; label: string; img: string }[] = [
  { id: "listings", label: "Listings", img: "/studio/cat-listings.webp" },
  { id: "market", label: "Market updates and data", img: "/studio/cat-market.webp" },
  { id: "buyers", label: "Buyer education", img: "/studio/cat-buyers.webp" },
  { id: "sellers", label: "Seller education", img: "/studio/cat-sellers.webp" },
  { id: "brand", label: "Personal brand", img: "/studio/cat-brand.webp" },
  { id: "leads", label: "Lead generation", img: "/studio/cat-leads.webp" },
];

export const STUDIO_IDEAS: StudioIdea[] = [
  // ── Listings ──
  { id: "house-tour", cat: "listings", format: "Reel", how: "listing", title: "15-Second House Tour",
    desc: "Your listing photos as a fast reel, with a quick punch-in on each one.", topic: "A 15-second tour of my new listing",
    look: { camera: "punch", between: "cut" } },
  { id: "zoom-details", cat: "listings", format: "Reel", how: "listing", title: "Zoom Into the Details",
    desc: "Fast crash zooms into your close-up photos of the finishes.", topic: "The details that make my new listing special",
    look: { camera: "crash", between: "cut" } },
  { id: "before-after", cat: "listings", format: "Reel", how: "listing", title: "Before and After Flip Reveal",
    desc: "Your before photos, then the after photos, with a glitch cut between them.", topic: "Before and after: the renovation of my listing",
    look: { between: "glitch" } },
  { id: "floor-plan", cat: "listings", format: "Talking head", how: "topic", title: "Floor Plan Walk-Through",
    desc: "You walk viewers through the layout, room by room.", topic: "A room-by-room walk through the layout of my new listing",
    later: "Each room lights up on an animated floor plan" },
  { id: "coming-soon", cat: "listings", format: "Slideshow", how: "listing", title: "Coming Soon Teaser",
    desc: "A short teaser where each photo sharpens out of a blur.", topic: "Coming soon: a sneak peek at my next listing",
    look: { effect: "blur" } },
  { id: "price-reveal", cat: "listings", format: "Reel", how: "listing", title: "Price Reveal",
    desc: "Your best photos build to a stutter, then the price, big, at the end.", topic: "Guess the price of my new listing, then the reveal",
    look: { effect: "price" } },
  { id: "open-house", cat: "listings", format: "Talking head", how: "topic", title: "Open House Invite",
    desc: "You invite people to your open house, with a map pin, the date and the time.", topic: "My open house this weekend", card: "pin" },
  { id: "just-sold", cat: "listings", format: "Reel", how: "listing", title: "Just Sold",
    desc: "A celebration reel with a SOLD stamp landing on the first photo.", topic: "Just sold: how we got this home sold",
    look: { effect: "sold" } },
  { id: "drive-to", cat: "listings", format: "Slideshow", how: "topic", title: "What's Nearby",
    desc: "The schools, shops and commute near your listing, drawn on a map.", topic: "Everything near my new listing in {town}: schools, shopping and commute", card: "route" },
  { id: "twilight", cat: "listings", format: "Slideshow", how: "listing", title: "Twilight Photo Reel",
    desc: "A slow push-in on your twilight photos, set to music.", topic: "My listing at twilight" },

  // ── Market updates and data ──
  { id: "monthly-market", cat: "market", format: "Talking head", how: "topic", title: "Monthly Market Update",
    desc: "This month's prices, days on market and inventory in {town}, each number counting up on screen.", topic: "{town} market update this month",
    card: "stat" },
  { id: "rates-week", cat: "market", format: "Talking head", how: "topic", title: "Rates This Week",
    desc: "What this week's mortgage rates mean for buyers, with a rate gauge on screen.", topic: "What this week's mortgage rates mean for buyers in {town}",
    card: "gauge" },
  { id: "town-vs-town", cat: "market", format: "Slideshow", how: "topic", title: "Town vs. Town",
    desc: "{town} and a nearby town, stat by stat, side by side on screen.", topic: "{town} vs. a nearby town: which is the better buy?",
    card: "compare" },
  { id: "budget-buys", cat: "market", format: "Slideshow", how: "topic", title: "What Your Budget Buys",
    desc: "What one budget buys in {town} and the towns around it.", topic: "What $500,000 buys in {town} right now" },
  { id: "buyers-sellers-market", cat: "market", format: "Talking head", how: "topic", title: "Buyer's or Seller's Market?",
    desc: "Which way {town}'s market leans right now, with a needle that swings to the answer.", topic: "Is {town} a buyer's or seller's market right now?",
    card: "needle" },
  { id: "ten-year", cat: "market", format: "Slideshow", how: "topic", title: "10-Year Price Trend",
    desc: "How home prices in {town} changed over ten years, with a trend line drawing on screen.", topic: "How {town} home prices changed in the last 10 years",
    card: "trend" },
  { id: "sold-week", cat: "market", format: "Slideshow", how: "topic", title: "Homes Sold This Week",
    desc: "A roundup of what sold in {town} this week, each sale listed on screen.", topic: "Homes sold in {town} this week",
    card: "sold" },
  { id: "spring-sell", cat: "market", format: "Talking head", how: "topic", title: "Is Spring the Best Time to Sell?",
    desc: "What the seasons mean for selling in {town}, with bars by season on screen.", topic: "Is spring the best time to sell in {town}?",
    card: "bars" },

  // ── Buyer education ──
  { id: "buy-8-steps", cat: "buyers", format: "Talking head", how: "topic", title: "Buying a Home in 8 Steps",
    desc: "The whole buying process in about a minute.", topic: "Buying a home in {town} in 8 steps" },
  { id: "closing-costs", cat: "buyers", format: "Slideshow", how: "topic", title: "Closing Costs Breakdown",
    desc: "What buyers pay at closing, item by item, adding up on screen.", topic: "Closing costs for buyers in {town}, broken down",
    card: "stack" },
  { id: "prequal-preapproved", cat: "buyers", format: "Talking head", how: "topic", title: "Pre-Qualified vs. Pre-Approved",
    desc: "The difference, and why sellers care.", topic: "Pre-qualified vs. pre-approved: what's the difference?" },
  { id: "inspection", cat: "buyers", format: "Reel", how: "topic", title: "What Happens at a Home Inspection",
    desc: "What inspectors check and the issues they find most.", topic: "What happens at a home inspection",
    later: "Zoom-ins on common issues" },
  { id: "myth-busters", cat: "buyers", format: "Talking head", how: "topic", title: "First-Time Buyer Myth Busters",
    desc: "Common myths, like needing 20% down, each crossed out with a big X.", topic: "First-time buyer myths, like needing 20% down",
    card: "myths" },
  { id: "appraisal-gap", cat: "buyers", format: "Slideshow", how: "topic", title: "How Appraisal Gaps Work",
    desc: "What happens when the appraisal comes in low, with the gap shown on screen.", topic: "How appraisal gaps work and what buyers can do",
    card: "gap" },
  { id: "contract-closing", cat: "buyers", format: "Slideshow", how: "topic", title: "Contract to Closing Timeline",
    desc: "Day 1 to closing day, with a timeline filling in on screen.", topic: "What happens from contract to closing",
    card: "timeline" },
  { id: "rent-vs-buy", cat: "buyers", format: "Slideshow", how: "topic", title: "Rent vs. Buy",
    desc: "Renting and buying in {town}, the numbers side by side on screen.", topic: "Rent vs. buy in {town}: what makes sense now",
    card: "compare" },

  // ── Seller education ──
  { id: "how-i-price", cat: "sellers", format: "Talking head", how: "topic", title: "How I Price Your Home",
    desc: "How you use recent sales to set the right price, with them on a map.", topic: "How I price homes in {town}", card: "comps" },
  { id: "staging", cat: "sellers", format: "Reel", how: "listing", title: "Staging Before and After",
    desc: "Your before and after staging photos, with snap cuts between them.", topic: "Staging before and after",
    look: { camera: "still", between: "cut" } },
  { id: "dont-fix", cat: "sellers", format: "Talking head", how: "topic", title: "What Not to Fix Before Selling",
    desc: "The fixes that usually aren't worth the money, counted down on screen.", topic: "What not to fix before selling your home",
    card: "countdown" },
  { id: "net-proceeds", cat: "sellers", format: "Slideshow", how: "topic", title: "Your Net Proceeds",
    desc: "From sale price to cash in hand, each cost adding up on screen.", topic: "How to figure out your net proceeds when you sell",
    card: "stack" },
  { id: "overpricing", cat: "sellers", format: "Talking head", how: "topic", title: "Why Overpricing Backfires",
    desc: "What happens when a home sits too long at the wrong price, with a line climbing on screen.", topic: "Why overpricing your home backfires",
    card: "trend" },
  { id: "prep-checklist", cat: "sellers", format: "Slideshow", how: "topic", title: "Seller Prep Checklist",
    desc: "What to do before the photos and showings, ticked off on screen.", topic: "Seller prep checklist before you list",
    card: "checklist" },
  { id: "downsizing", cat: "sellers", format: "Talking head", how: "topic", title: "Downsizing and Property Taxes",
    desc: "For 55+ sellers: taxes and costs when you downsize.", topic: "Downsizing in {town}: what 55+ sellers should know about property taxes" },
  { id: "launch-plan", cat: "sellers", format: "Slideshow", how: "topic", title: "Listing Launch Plan",
    desc: "Week by week, from photos to offers, on a timeline on screen.", topic: "My listing launch plan, week by week",
    card: "timeline" },

  // ── Personal brand ──
  { id: "hot-takes", cat: "brand", format: "Talking head", how: "topic", title: "Hot Takes",
    desc: "Your honest take on a real estate question people argue about.", topic: "My hot take on a real estate myth",
    later: "Zoom edits to keep people watching" },
  { id: "bloopers", cat: "brand", format: "Reel", how: "topic", title: "Agent Life Bloopers",
    desc: "A light, funny look at the job. Best filmed on camera.", topic: "Funny moments from my week as a real estate agent",
    later: "Playful cuts and stutters" },
  { id: "listing-reactions", cat: "brand", format: "Talking head", how: "topic", title: "Wild Listing Reactions",
    desc: "Your reaction to an unusual listing you found.", topic: "My reaction to the most unusual listing I saw this week" },
  { id: "guess-price", cat: "brand", format: "Reel", how: "listing", title: "Guess the Price",
    desc: "Viewers guess, then a stutter and the price, big, at the end.", topic: "Guess the price of this home",
    look: { effect: "price" } },
  { id: "this-or-that", cat: "brand", format: "Reel", how: "topic", title: "This or That",
    desc: "Pool or bigger yard? The two choices on screen for viewers to pick.", topic: "This or that: pool or bigger yard?",
    card: "choice" },
  { id: "testimonials", cat: "brand", format: "Talking head", how: "topic", title: "Client Testimonials",
    desc: "A client's story about working with you.", topic: "What my clients say about working with me",
    later: "Punch-in zooms on the key lines" },
  { id: "day-in-life", cat: "brand", format: "Reel", how: "topic", title: "Day in the Life",
    desc: "A day in the life of a {town} agent.", topic: "A day in the life of a {town} real estate agent" },
  { id: "holiday", cat: "brand", format: "Talking head", how: "topic", title: "Holiday Greetings",
    desc: "A warm hello to your sphere for the season.", topic: "Holiday greetings to my clients and neighbors in {town}" },

  // ── Lead generation ──
  { id: "home-worth", cat: "leads", format: "Talking head", how: "topic", title: "What's Your Home Worth?",
    desc: "Invites homeowners to ask for a home value, with your number on screen.", topic: "What's your {town} home worth right now?",
    card: "cta" },
  { id: "guide-teaser", cat: "leads", format: "Slideshow", how: "topic", title: "Guide Teaser",
    desc: "Tease your free buyer or seller guide.", topic: "What's inside my free home buyer guide",
    later: "Flipping through the guide's pages" },
  { id: "neighborhood", cat: "leads", format: "Talking head", how: "topic", title: "Neighborhood Shout-Out",
    desc: "Speak straight to one area: \"Homeowners in {town}…\"", topic: "A message for homeowners in {town}" },
  { id: "new-lead-intro", cat: "leads", format: "Talking head", how: "topic", title: "Welcome Video for New Leads",
    desc: "A short hello for people who just reached out, with your name on screen.", topic: "A welcome message for new buyers and sellers who reach out to me",
    card: "name" },
  { id: "reasons-move", cat: "leads", format: "Talking head", how: "topic", title: "Top 5 Reasons to Move Here",
    desc: "Five reasons to move to {town}, for relocation buyers.", topic: "Top 5 reasons to move to {town}" },
  { id: "expired", cat: "leads", format: "Talking head", how: "topic", title: "Why Your Home Didn't Sell",
    desc: "For expired listings: why it didn't sell and what to try next.", topic: "Why your home didn't sell and what to try next" },
  { id: "whats-new", cat: "leads", format: "Talking head", how: "topic", title: "What's New in Your Neighborhood",
    desc: "A monthly update on what's new in {town}.", topic: "What's new in {town} this month" },
  { id: "buyer-guide-ad", cat: "leads", format: "Reel", how: "topic", title: "Free Buyer Guide",
    desc: "A short ad for your free buyer guide.", topic: "Get my free {town} home buyer guide",
    later: "A QR code to your sign-up page" },
];

/** Ideas that only work as a video: an invite, a greeting, an ad, something to watch. */
const VIDEO_ONLY = new Set([
  "floor-plan", "open-house", "bloopers", "listing-reactions", "this-or-that", "testimonials",
  "day-in-life", "holiday", "guide-teaser", "neighborhood", "new-lead-intro", "buyer-guide-ad",
]);
/** The ideas Blog offers (2026-12-18): a topic to write about, not photos or a video. */
export const ARTICLE_IDEAS: StudioIdea[] = STUDIO_IDEAS.filter((i) => i.how === "topic" && !VIDEO_ONLY.has(i.id));

/** Platforms Publish can pre-tick, as Spark Studio's Where step names them. */
export const POST_PLATFORMS = ["instagram", "tiktok", "facebook", "youtube", "linkedin"] as const;

/** The Where step's platforms, checked, for saving on a project (ai_script.post_platforms). */
export function cleanPostPlatforms(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const ok = v.filter((p): p is string => typeof p === "string" && (POST_PLATFORMS as readonly string[]).includes(p));
  return Array.from(new Set(ok));
}

/** The idea's words with the agent's town, or "my town" when none is set. */
export function ideaText(s: string, town: string): string {
  return s.replace(/\{town\}/g, town.trim() || "my town");
}

/** Up to `n` ideas, not the ones in `skip` when there are enough others. */
export function shuffleIdeas(n: number, skip: string[] = [], pool: StudioIdea[] = STUDIO_IDEAS): StudioIdea[] {
  const fresh = pool.filter((i) => !skip.includes(i.id));
  const from = fresh.length >= n ? fresh : pool;
  const a = [...from];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}
