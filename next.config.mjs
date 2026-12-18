import { readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The first part of every real page address (create, settings, admin...),
 * read from app/ when the site is built (2026-12-17). middleware.ts sends a
 * signed-out visitor to /login only for these; any other address gets the
 * real "page not found" instead of the login page. Route groups like
 * (dashboard) are looked inside. A top-level [param] folder would match
 * anything, so "*" is returned and every address counts as real.
 */
function appRouteRoots() {
  const roots = new Set();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith("_") || e.name.startsWith("@")) continue;
      if (e.name.startsWith("(") && e.name.endsWith(")")) walk(join(dir, e.name));
      else if (e.name.startsWith("[")) roots.add("*");
      else roots.add(e.name);
    }
  };
  walk(join(process.cwd(), "app"));
  return [...roots].join(",");
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { APP_ROUTE_ROOTS: appRouteRoots() },
  // Search Console was given /sitemap-index.xml; the one sitemap is
  // /sitemap.xml (app/sitemap.ts). permanent: true sends a 308.
  async redirects() {
    return [{ source: "/sitemap-index.xml", destination: "/sitemap.xml", permanent: true }];
  },
  experimental: {
    serverComponentsExternalPackages: ["fluent-ffmpeg", "@ffmpeg-installer/ffmpeg", "unpdf", "sharp", "opentype.js"],
    // Thumbnail text is drawn from this bundled font (serverless has no system
    // fonts) — make sure the file ships with every route that renders one.
    outputFileTracingIncludes: {
      "/api/tools/thumbnail": ["./fonts/**"],
      // The banners draw in Archivo Black and, for the YouTube banner's
      // contact line, Montserrat (2026-10-16).
      "/api/tools/banner": ["./fonts/**"],
      // The image generator draws in two faces — Archivo Black for titles and
      // figures, Montserrat for labels — and both live in ./fonts. Named here
      // for the same reason the thumbnail route is: a font that is traced away
      // fails at render time, not at build time.
      "/api/tools/image": ["./fonts/**"],
      "/api/video/webhook": ["./fonts/**"],
      // The repair path and the status poll finish a render the same way the
      // webhook does, captions included, so they need the caption font too.
      "/api/video/refresh-url": ["./fonts/**"],
      "/api/video/status": ["./fonts/**"],
      // The FFmpeg binary is resolved from inside node_modules at runtime,
      // which is the shape of dependency Next's tracing is worst at following
      // — so it is named explicitly rather than hoped for. Without this the
      // probe below cannot tell "FFmpeg does not work on this host" from
      // "the binary was never packaged", and those have opposite answers.
      "/api/video/ffmpeg-probe": ["./node_modules/@ffmpeg-installer/**"],
      // Same reason, for the route that actually renders reels: without the
      // binary named here it is traced away and every render fails at the
      // first frame.
      // public/fonts, not fonts: the thumbnail routes above use the Anton and
      // Archivo files in ./fonts, and the renderer uses the Montserrat ones in
      // ./public/fonts. Naming the wrong directory shipped the binary and left
      // the typeface behind, and drawtext then failed the whole render.
      // Both font directories: the Montserrat weights in public/fonts are the
      // preference, and ./fonts holds the Archivo and Anton files the renderer
      // falls back to when one of those turns out not to be a font.
      "/api/video/photo-reel": [
        "./node_modules/@ffmpeg-installer/**",
        "./public/fonts/**",
        "./fonts/**",
      ],
      // The same renderer, for a blog's moving header and teaser.
      "/api/ai/blog-motion": [
        "./node_modules/@ffmpeg-installer/**",
        "./public/fonts/**",
        "./fonts/**",
      ],
      // Joins the scenes that play behind a camera recording.
      "/api/video/scene-footage": ["./node_modules/@ffmpeg-installer/**"],
      // A still from a seller video update, for its email (2026-10-15).
      "/api/seller-listings/video": ["./node_modules/@ffmpeg-installer/**"],
      // The same still, for Email it in My Sparks.
      "/api/video-email": ["./node_modules/@ffmpeg-installer/**"],
      // The Video Business Card's name strip and end card (2026-10-30).
      "/api/business-card/video": [
        "./node_modules/@ffmpeg-installer/**",
        "./public/fonts/**",
        "./fonts/**",
      ],
      // Converts an iPhone's MOV/HEVC twin recording to MP4 (2026-10-20).
      "/api/avatar/digital-twin": ["./node_modules/@ffmpeg-installer/**"],
      // Joins the spoken pieces of a script or article read aloud (2026-10-21).
      "/api/ai/listen": ["./node_modules/@ffmpeg-installer/**"],
      // Stills from a finished video, for a thumbnail's background (2026-10-25).
      "/api/tools/thumbnail/frames": ["./node_modules/@ffmpeg-installer/**"],
    },
  },
  images: {
    remotePatterns: [
      // One entry, not two. The first used to name gfawbvsokbgrlbcfqrkh —
      // a project this app no longer uses; its storage is on
      // fifryrqhrfnzbwpvvvkz. It had been dead for a while and nobody could
      // tell, because the wildcard below it was quietly matching everything
      // the named host was supposed to. Two rules where one has stopped
      // working is worse than one rule: it reads as deliberate, so the day
      // the wildcard is narrowed for a good reason, images break and the
      // stale line is the last place anyone looks.
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
    ],
  },
};

export default nextConfig;
