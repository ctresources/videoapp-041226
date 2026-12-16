"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { StepFooter } from "@/components/create/step-footer";
import {
  Home, Loader2, ArrowRight, Link2, PencilLine, CheckCircle,
  X, BedDouble, Bath, Ruler, Calendar, DollarSign, Image as ImageIcon,
  Upload, FileText, Camera, Trash2, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Wand2, Maximize2, Plus, GripVertical,
} from "lucide-react";
import { PhotoViewer } from "@/components/create/photo-viewer";
import type { ListingData } from "@/app/api/ai/scrape-listing/route";
import { PhotoTouchup } from "@/components/tools/photo-touchup";
import { useAccount } from "@/lib/hooks/use-account";
import { createClient } from "@/lib/supabase/client";
import { coerceListing } from "@/lib/utils/listing-data";
import { currentUserId } from "@/lib/utils/upload-photo";
import { RENDERED_SCRIPT_LENGTHS, ceilMinutesFor, type VideoLength } from "@/lib/utils/video-length";
import { UPLOAD_PHOTO_LIMIT } from "@/lib/utils/render-limits";

/**
 * Upload a single image directly from the browser to Supabase Storage.
 * Bypasses Vercel's ~4.5MB serverless body limit. RLS policy
 * "Users upload own assets" allows authenticated users to write to
 * `assets/{userId}/...`. Returns the public URL.
 */
/**
 * @param userId resolved once by the caller, before the uploads start.
 *
 * Not looked up in here. Supabase guards the stored auth token with a Web
 * Lock, and this took that lock on every call — so a batch of listing photos
 * uploading together contended for it and one request stole it from another:
 * `Lock "lock:sb-…-auth-token" was released because another request stole it`.
 * The photo reel had the identical bug and hit it on a phone, where a slower
 * connection keeps every upload in flight at once.
 */
async function uploadPhotoToStorage(file: File, userId: string): Promise<string> {
  const supabase = createClient();

  const extFromType = (file.type.split("/")[1] || "jpg").toLowerCase();
  const ext = extFromType.includes("jpeg") ? "jpg" : extFromType.replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${userId}/listing-photos/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const { error } = await supabase.storage
    .from("assets")
    .upload(path, file, { contentType: file.type, upsert: false });

  if (error) throw new Error(error.message || "Upload failed");

  const { data: { publicUrl } } = supabase.storage.from("assets").getPublicUrl(path);
  return publicUrl;
}

type Step = "url" | "scraping" | "review" | "generating" | "parsing-file";

const EMPTY_LISTING: ListingData = {
  address: "",
  price: "",
  beds: null,
  baths: null,
  sqft: null,
  yearBuilt: null,
  propertyType: "Single Family",
  description: "",
  features: [],
  photoUrls: [],
  agentName: "",
  mlsId: "",
  daysOnMarket: null,
  garage: "",
  lotSize: "",
  neighborhood: "",
};

const PROPERTY_TYPES = ["Single Family", "Condo", "Townhouse", "Multi-Family", "Land", "Other"];

export function ListingVideoForm({ onRecordYourself, onListingPhotos, blogOnly = false, footer }: {
  /**
   * The bottom bar, with Back and this form's next button, at the owner's
   * ask (2026-10-15): every Create page has one. Given by Spark Studio.
   */
  footer?: { onBack: () => void };
  /**
   * Hand the finished script and the listing's photos to the camera tab.
   *
   * The editor's teleprompter cannot composite photos — only CameraRecorder
   * can, and only there are they rehosted first, which canvas recording
   * requires. Sending a listing to the editor to be read aloud therefore
   * dropped every photo, on the one flow where the photos are the video. So
   * this crosses to the recorder that works instead of building a second one.
   */
  onRecordYourself?: (script: string, photoUrls: string[]) => void;
  /**
   * Report the listing's photos and address up to the tab, so the Photo reel
   * beside this form can start from them.
   *
   * The two sit under one tab and looked like two ways to use the same
   * listing, but the reel could only ever see photos uploaded into its own
   * grid — import a Zillow URL and the one feature built to turn photos into a
   * video was the one thing that could not see them.
   */
  onListingPhotos?: (photoUrls: string[], address: string, price: string) => void;
  /**
   * Words only — land on the Share Kit instead of the video setup step.
   *
   * A listing already writes its own ~1,000-word property article alongside
   * the script, in a call that charges nothing, so there is no more work to do
   * on this route either. The article was just as unreachable as the market
   * one: the only door to it was rendering a video.
   */
  blogOnly?: boolean;
} = {}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("url");
  const [url, setUrl] = useState("");
  const [listing, setListing] = useState<ListingData>(EMPTY_LISTING);
  /**
   * Keep the tab told about the photos, so switching to the Photo reel starts
   * from this listing rather than an empty grid. Fires on every change so a
   * scrape, an upload and a removal all reach it.
   */
  useEffect(() => {
    onListingPhotos?.(listing.photoUrls ?? [], listing.address ?? "", listing.price ?? "");
    // onListingPhotos is an inline arrow in the parent and would re-run this
    // every render if it were a dependency; the photos are what it is watching.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing.photoUrls, listing.address, listing.price]);
  const [newFeature, setNewFeature] = useState("");
  const [manualMode, setManualMode] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [videoLength, setVideoLength] = useState<VideoLength>("standard");
  /**
   * Unbranded script — no agent name and no closing ask, for the cut most MLS
   * boards require of listing media. Set here rather than after the fact
   * because it changes how the script is written, not just what is drawn over
   * it: an unbranded overlay on a script that says "call me" is not compliant.
   */
  const [unbranded, setUnbranded] = useState(false);
  // Defaults to the avatar, which is what the editor has always defaulted to —
  // this only makes the other choice reachable before the script is written,
  // rather than two screens later.
  /**
   * Still sent, no longer asked here — see the note where the picker used to
   * be. This is the setup screen's own default, so ai_script.render_mode
   * exists for it to read back and the editor opens exactly as it did before.
   */
  const renderMode: "voice_only" | "avatar_voice" = "avatar_voice";
  // Long AI videos were retired on 2026-11-13. A Longform script is still
  // offered, for reading yourself on camera, which spends nothing, so it is
  // open to everyone.
  const longAvailable = true;

  // 20 since 2026-10-16; an Avatar video uses only the first 15 (AGENT_PHOTO_LIMIT).
  const MAX_LISTING_PHOTOS = UPLOAD_PHOTO_LIMIT;

  /** The import's photo sort (2026-11-15): how many removed, and the order to Undo to. */
  const [photoSort, setPhotoSort] = useState<{ removed: number; original: string[] } | null>(null);
  /** Photo Touch-Up open on one photo (the wand), paid plans only (2026-11-15). */
  const [touchupAt, setTouchupAt] = useState<number | null>(null);
  /** Which photo is open full size, or null (photo-viewer.tsx). */
  const [viewAt, setViewAt] = useState<number | null>(null);
  const account = useAccount();

  // ── Scrape ─────────────────────────────────────────────────────────────────
  async function handleScrape() {
    if (!url.trim()) return toast.error("Paste a listing URL first");
    setStep("scraping");
    try {
      const res = await fetch("/api/ai/scrape-listing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Scrape failed");
      // Coerced here too, not only on the server: a listing saved before
      // that fix can still hold nulls, and one null price is enough to
      // take the whole page down on `price.trim()`.
      setListing(coerceListing(data.listing));
      setPhotoSort(data.photoSort && Array.isArray(data.photoSort.original) ? data.photoSort : null);
      setStep("review");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read listing");
      setStep("url");
    }
  }

  function handleManual() {
    setManualMode(true);
    // Keep any photos already uploaded on the URL step. "Next: Add Listing
    // Details" is the only way forward after uploading them, and resetting to
    // EMPTY_LISTING here threw every one of them away on the way to the form.
    setListing((l) => ({ ...EMPTY_LISTING, photoUrls: l.photoUrls }));
    setStep("review");
  }

  // ── Upload File (any type) ─────────────────────────────────────────────────
  async function handleFileUpload(file: File) {
    // If the user picks an image here, treat it as a listing photo (not a doc).
    // This avoids the "couldn't read file" warning when an image was uploaded
    // to the parser, and lets them keep adding photos.
    if (file.type.startsWith("image/")) {
      if (file.size > 15 * 1024 * 1024) {
        return toast.error("Photo is too large. Max 15 MB per photo.");
      }
      setUploadedFileName(file.name);
      setUploadingPhotos(true);
      try {
        // Single file, so there is nothing to contend with — it just needs the
        // id the shared uploader no longer looks up for itself.
        const url = await uploadPhotoToStorage(file, await currentUserId());
        setListing((l) => ({ ...l, photoUrls: [...l.photoUrls, url] }));
        setManualMode(true);
        setStep("review");
        toast.success(`Added ${file.name} to listing photos`);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Could not upload photo");
        setStep("url");
      } finally {
        setUploadingPhotos(false);
        setUploadedFileName(null);
      }
      return;
    }

    // Vercel serverless body limit on the parse-file endpoint is ~4.5 MB.
    // Anything larger will be rejected at the platform layer before our code
    // runs, so we cap the client-side check here too.
    const PARSE_FILE_MAX_MB = 4;
    if (file.size > PARSE_FILE_MAX_MB * 1024 * 1024) {
      return toast.error(
        `File is too large. Max ${PARSE_FILE_MAX_MB} MB for documents. ` +
        `For larger files, switch to Manual entry below.`,
      );
    }

    setUploadedFileName(file.name);
    setStep("parsing-file");
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/ai/parse-listing-file", {
        method: "POST",
        body: formData,
      });

      // Some platform errors (413, 502) return non-JSON bodies. Guard the parse.
      const text = await res.text();
      let data: { error?: string; listing?: ListingData; warning?: string } = {};
      try { data = text ? JSON.parse(text) : {}; } catch { /* non-JSON body */ }

      if (!res.ok) {
        throw new Error(
          data.error ||
          (res.status === 413 ? "File is too large for the document parser. Try Manual entry." :
           `Upload failed (${res.status})`),
        );
      }

      if (data.listing) setListing(coerceListing(data.listing));
      setManualMode(true);
      setStep("review");

      if (data.warning) {
        toast(data.warning, { icon: "ℹ️" });
      } else if (data.listing?.address) {
        toast.success(`Imported details from ${file.name}`);
      } else {
        toast(`Uploaded ${file.name}. Please fill in any missing fields`, { icon: "ℹ️" });
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not read file");
      setStep("url");
      setUploadedFileName(null);
    }
  }

  // ── Listing photos (uploaded photos used as b-roll) ────────────────────────
  async function handlePhotosUpload(files: FileList | File[]) {
    const list = Array.from(files);
    if (list.length === 0) return;

    const remaining = MAX_LISTING_PHOTOS - listing.photoUrls.length;
    if (remaining <= 0) {
      return toast.error(`Max ${MAX_LISTING_PHOTOS} photos. Remove one first.`);
    }
    const batch = list.slice(0, remaining);
    if (list.length > remaining) {
      toast(`Only the first ${remaining} photos will be used (max ${MAX_LISTING_PHOTOS}).`, { icon: "ℹ️" });
    }

    // Client-side validation — collect all bad files, don't abort on first
    const invalid: string[] = [];
    for (const f of batch) {
      if (!f.type.startsWith("image/")) invalid.push(`${f.name} is not an image`);
      else if (f.size > 15 * 1024 * 1024) invalid.push(`${f.name} exceeds 15 MB`);
    }
    if (invalid.length > 0) {
      return toast.error(invalid.join(" · "));
    }

    setUploadingPhotos(true);

    /**
     * The signed-in user, resolved once for the whole batch, then three
     * uploads at a time.
     *
     * Every file used to resolve it for itself and all of them ran at once,
     * which is what made them fight over the auth lock. Three at a time is
     * also kinder to a phone: these are the raw files, up to 15 MB each, with
     * no downscaling on this path.
     */
    let userId: string;
    try {
      userId = await currentUserId();
    } catch (err) {
      setUploadingPhotos(false);
      return toast.error(err instanceof Error ? err.message : "You must be signed in to upload photos");
    }

    const urls: string[] = [];
    const failures: string[] = [];
    const BATCH = 3;
    for (let i = 0; i < batch.length; i += BATCH) {
      const slice = batch.slice(i, i + BATCH);
      const results = await Promise.allSettled(slice.map((f) => uploadPhotoToStorage(f, userId)));
      results.forEach((r, j) => {
        if (r.status === "fulfilled") urls.push(r.value);
        else failures.push(`${slice[j].name}: ${r.reason instanceof Error ? r.reason.message : "upload failed"}`);
      });
    }

    if (urls.length > 0) {
      setListing((l) => ({ ...l, photoUrls: [...l.photoUrls, ...urls] }));
      toast.success(`Uploaded ${urls.length} photo${urls.length === 1 ? "" : "s"}`);
    }
    if (failures.length > 0) {
      toast.error(failures.length === 1 ? failures[0] : `${failures.length} photos failed to upload`);
    }

    setUploadingPhotos(false);
  }

  /**
   * Reorder, which this grid has never had.
   *
   * The tiles are numbered and the number is what the video uses, so the order
   * has always mattered and has always been whatever order the picker handed
   * the files over in. Left/right rather than up/down because this is a grid,
   * and the numbers read across it.
   */
  function movePhoto(from: number, to: number) {
    setListing((l) => {
      if (to < 0 || to >= l.photoUrls.length) return l;
      const next = [...l.photoUrls];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return { ...l, photoUrls: next };
    });
  }

  /**
   * Drag a photo to a new place (2026-12-16, the owner's ask). The arrows stay
   * for one-step nudges and for keyboards; this is for "photo 17 should open".
   *
   * Pointer events rather than HTML drag-and-drop, which phones don't do. A
   * mouse can pick up the whole tile (it counts as a drag once it moves 6px,
   * so a plain click still opens the viewer). A finger uses the grip handle:
   * on the photo itself a swipe has to stay a scroll.
   */
  const photoDrag = useRef<{ from: number; over: number; x: number; y: number; active: boolean } | null>(null);
  const [dragging, setDragging] = useState<{ from: number; over: number } | null>(null);
  const dragJustEnded = useRef(false);

  function photoDragProps(i: number, fromHandle: boolean) {
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0) return;
        if (!fromHandle && e.pointerType !== "mouse") return;
        // A tile's own buttons (delete, touch up, arrows) keep their clicks.
        if (!fromHandle && (e.target as HTMLElement).closest("[data-no-drag]")) return;
        photoDrag.current = { from: i, over: i, x: e.clientX, y: e.clientY, active: fromHandle };
        if (fromHandle) {
          // The handle sits inside the tile; the tile must not start a drag of its own.
          e.stopPropagation();
          e.preventDefault();
          setDragging({ from: i, over: i });
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const d = photoDrag.current;
        if (!d) return;
        if (!d.active) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
          d.active = true;
          // Captured only now: capturing on press would send a plain click to
          // the tile instead of the photo, and the viewer would never open.
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        const tile = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-photo-index]");
        const at = tile ? Number(tile.getAttribute("data-photo-index")) : d.from;
        d.over = Number.isFinite(at) ? at : d.from;
        setDragging({ from: d.from, over: d.over });
      },
      onPointerUp: () => {
        const d = photoDrag.current;
        photoDrag.current = null;
        if (d?.active) {
          dragJustEnded.current = true;
          setTimeout(() => { dragJustEnded.current = false; }, 0);
          if (d.over !== d.from) movePhoto(d.from, d.over);
        }
        setDragging(null);
      },
      onPointerCancel: () => {
        photoDrag.current = null;
        setDragging(null);
      },
    };
  }

  /** Where a tile stands in a drag: picked up, or the place it would land. */
  function dragLook(i: number): string {
    if (!dragging) return "";
    if (i === dragging.from) return " opacity-40";
    if (i === dragging.over) return " ring-2 ring-spark-amber ring-offset-1";
    return "";
  }

  function removePhoto(index: number) {
    setListing((l) => ({
      ...l,
      photoUrls: l.photoUrls.filter((_, i) => i !== index),
    }));
  }

  // The full-size viewer, shared by the import screen and the details screen.
  const viewer = viewAt !== null ? (
    <PhotoViewer
      photos={listing.photoUrls}
      index={viewAt}
      onIndex={setViewAt}
      onClose={() => setViewAt(null)}
      onMove={movePhoto}
      onRemove={removePhoto}
      onTouchup={account?.paid ? (i) => { setViewAt(null); setTouchupAt(i); } : undefined}
      firstLabel={blogOnly ? "Cover photo" : "Opens the video"}
    />
  ) : null;

  /** "+ Add photos" beside the count, so adding more is not a scroll away. */
  const addPhotosTop = listing.photoUrls.length > 0 && listing.photoUrls.length < MAX_LISTING_PHOTOS ? (
    <button
      type="button"
      onClick={() => photoInputRef.current?.click()}
      disabled={uploadingPhotos}
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-spark-amber bg-spark-amber-tint px-3 py-1.5 text-[12.5px] font-bold normal-case tracking-normal text-spark-amber disabled:opacity-50"
    >
      <Plus size={14} /> Add photos
    </button>
  ) : null;

  // ── Generate ───────────────────────────────────────────────────────────────
  /**
   * Both buttons write the same script; only what happens next differs.
   *
   * `record` asks for the script alone and hands it to the camera tab — no
   * project row, because a recording is not a render and an unused draft in
   * My Content is just litter.
   */
  async function handleGenerate(record = false) {
    if (!listing.address.trim()) return toast.error("Address is required");
    if (!listing.price.trim()) return toast.error("Price is required");
    setStep("generating");
    try {
      const res = await fetch("/api/ai/listing-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listing, videoLength, renderMode, unbranded,
          ...(record && { scriptOnly: true }),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");

      if (record) {
        toast.success("Script ready. Set up your shot.");
        // Back to review before handing over: the parent switches tabs, which
        // unmounts this, but if that ever stops being true the form must not
        // be left sitting on a spinner that has nothing left to wait for.
        setStep("review");
        onRecordYourself?.(data.script as string, listing.photoUrls);
        return;
      }

      toast.success(blogOnly ? "Your property article is ready." : "Listing script ready!");
      router.push(`/create/${data.project.id}?source=listing${blogOnly ? "&step=5" : ""}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Something went wrong");
      setStep("review");
    }
  }

  // ── Feature tag helpers ────────────────────────────────────────────────────
  function addFeature() {
    if (!newFeature.trim() || listing.features.length >= 8) return;
    setListing((l) => ({ ...l, features: [...l.features, newFeature.trim()] }));
    setNewFeature("");
  }

  function removeFeature(i: number) {
    setListing((l) => ({ ...l, features: l.features.filter((_, idx) => idx !== i) }));
  }

  // ── URL step ───────────────────────────────────────────────────────────────
  /** The bottom bar on every screen of this form: Back, and the same as the
   *  main button on the details screen. */
  const bar = footer && (
        <StepFooter
          onBack={footer.onBack}
          hint={
            step === "generating"
              ? "Writing from your listing…"
              : !listing.address.trim() || !listing.price.trim()
                ? "Paste a listing link, upload a file, or enter the details to carry on."
                : blogOnly
                  ? "We'll write the property article next."
                  : "We'll write the tour script, then you pick how it looks."
          }
        >
          <Button
            onClick={() => handleGenerate()}
            loading={step === "generating"}
            disabled={!listing.address.trim() || !listing.price.trim()}
            size="lg"
            className="gap-2"
          >
            {blogOnly
              ? <>Write<span className="hidden sm:inline"> my article</span> <ArrowRight size={18} /></>
              : <>Next<span className="hidden sm:inline"> · video setup</span> <ArrowRight size={18} /></>}
          </Button>
        </StepFooter>
      );
  const withBar = (node: React.ReactNode) => <>{node}{bar}</>;

  if (step === "url") {
    return withBar(
      <div className="flex flex-col gap-4">

        {/* ── URL import ──
            Given the weight of a primary action, because it is one. This was a
            plain grey field the same size as every other input on the page,
            under a divider that read like a footnote — so the fastest route in
            (paste a link, get a finished tour) looked like an afterthought
            beside the manual form. */}
        <div className="rounded-2xl border-[1.5px] border-spark-amber bg-spark-amber-tint p-4">
          {/* Redesign 2026-12-15 (the owner's approved mockup): fewer words,
              the heading in the Studio's display face. */}
          <p className="mb-3 font-display text-[22px] font-bold text-[#151517]">
            Paste a listing link
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <Link2 size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-spark-amber" />
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleScrape()}
                placeholder="https://zillow.com/homedetails/..."
                className="w-full rounded-xl border-[1.5px] border-spark-rule bg-white py-3.5 pl-11 pr-3 text-[15px] text-spark-ink placeholder:text-spark-ink-faint focus:border-spark-amber focus:outline-none"
              />
            </div>
            <Button onClick={handleScrape} disabled={!url.trim()} size="lg" className="shrink-0 gap-1.5">
              Import <ArrowRight size={16} />
            </Button>
          </div>
          {/* Shortened links do work and were not mentioned, so a slow one
              read as an unsupported one. They take longer because the
              redirect has to be followed before the real page is even
              fetched — worth saying, so a wait looks like a wait. */}
          <p className="mt-2 text-[11.5px] leading-[1.45] text-spark-ink-muted">
            {/* Only these two import from the live server (2026-10-17): Realtor.com,
                Homes.com and BoldTrail sites refuse it. Said up front so nobody
                waits on an import that cannot work. */}
            Zillow or Redfin. Brings in the photos, price, beds and baths.
          </p>
        </div>

        {/* The other two ways in, kept quiet: they are for the listings a link
            cannot reach, not the common case. */}
        <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="PDF, MLS export, Word or CSV, up to 4 MB"
          className="flex flex-col items-center justify-center gap-0.5 rounded-xl border-[1.5px] border-dashed border-[#ecdcbd] bg-[#fffdf8] px-3 py-3 text-[14.5px] font-semibold text-spark-ink-soft transition-colors hover:border-[#D4A24C]"
        >
          <span className="flex items-center gap-2"><Upload size={16} /> Upload a file</span>
          <span className="text-[11.5px] font-normal text-spark-ink-faint">PDF, MLS, Word, CSV</span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleFileUpload(f);
            if (fileInputRef.current) fileInputRef.current.value = "";
          }}
        />

        <button
          type="button"
          onClick={handleManual}
          className="flex items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-[#ecdcbd] bg-[#fffdf8] px-3 py-3 text-[14.5px] font-semibold text-spark-ink-soft transition-colors hover:border-[#D4A24C]"
        >
          <PencilLine size={16} /> Type it in
        </button>
        </div>

        {/* ── Photos, demoted ──
            These are the b-roll your narrated tour is SHOWN over — not the
            Photo reel tab, which turns photos into a video on their own. It
            used to open this screen, above the import that usually fills it
            for you, so the slowest way in was the first thing offered.

            A row per photo rather than a four-column grid: at that size a
            tile carried a number, a delete and two arrows in about a hundred
            square pixels, and they collided. */}
        <div className="rounded-2xl border-[1.5px] border-[#ecdcbd] bg-[#fffdf8] p-4">
          {viewer}
          <div className="mb-3 flex items-center justify-between gap-2">
          <p className="font-display text-[22px] font-bold text-[#151517]">
            Photos{" "}
            <span className="font-sans text-[14px] font-medium text-spark-ink-faint">
              {/* The article is written from the details, not the pictures;
                  on the blog route they only matter if it becomes a video. */}
              {blogOnly
                ? "· optional, for a video later"
                : `· ${listing.photoUrls.length} of ${MAX_LISTING_PHOTOS}`}
            </span>
          </p>
          {addPhotosTop}
          </div>

          {listing.photoUrls.length > 0 && (
            <div className="mb-2 flex flex-col gap-1.5">
              {listing.photoUrls.map((url, i) => (
                <div
                  key={`${url}-${i}`}
                  data-photo-index={i}
                  className={`flex items-center gap-2 rounded-lg select-none${dragLook(i)}`}
                  {...photoDragProps(i, false)}
                >
                  <span
                    {...photoDragProps(i, true)}
                    className="flex h-9 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-slate-300 hover:text-slate-500 active:cursor-grabbing"
                    aria-hidden="true"
                    title="Drag to reorder"
                  >
                    <GripVertical size={15} />
                  </span>
                  <span className="w-4 shrink-0 text-[11px] tabular-nums text-slate-400">{i + 1}</span>
                  <button
                    type="button"
                    onClick={() => { if (!dragJustEnded.current) setViewAt(i); }}
                    className="relative h-16 w-24 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-slate-200 sm:h-[84px] sm:w-32"
                    aria-label={`See photo ${i + 1} full size`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt={`Listing photo ${i + 1}`} draggable={false} className="h-full w-full object-cover" />
                    <span className="absolute bottom-1 right-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white">
                      <Maximize2 size={12} />
                    </span>
                  </button>
                  <span className="min-w-0 flex-1 truncate text-[12px] text-slate-400">
                    {i === 0 ? (blogOnly ? "Cover photo" : "Opens the video") : `Photo ${i + 1}`}
                  </span>
                  <div data-no-drag className="flex shrink-0 flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => movePhoto(i, i - 1)}
                      disabled={i === 0}
                      className="flex h-8 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 disabled:opacity-25 enabled:hover:border-spark-amber enabled:hover:text-spark-amber"
                      aria-label={`Move photo ${i + 1} earlier`}
                    >
                      <ChevronUp size={17} />
                    </button>
                    <button
                      type="button"
                      onClick={() => movePhoto(i, i + 1)}
                      disabled={i === listing.photoUrls.length - 1}
                      className="flex h-8 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 disabled:opacity-25 enabled:hover:border-spark-amber enabled:hover:text-spark-amber"
                      aria-label={`Move photo ${i + 1} later`}
                    >
                      <ChevronDown size={17} />
                    </button>
                  </div>
                  <button
                    type="button"
                    data-no-drag
                    onClick={() => removePhoto(i)}
                    className="ml-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-white active:bg-red-600"
                    aria-label={`Remove photo ${i + 1}`}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {listing.photoUrls.length < MAX_LISTING_PHOTOS && (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              disabled={uploadingPhotos}
              className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-200 px-4 py-3 text-sm font-medium text-slate-600 transition-all hover:border-primary-300 hover:bg-primary-50/30 disabled:opacity-60"
            >
              {uploadingPhotos ? (
                <><Loader2 size={16} className="animate-spin text-spark-blue" /> Uploading photos…</>
              ) : (
                <>
                  <ImageIcon size={16} />
                  {listing.photoUrls.length === 0
                    ? "Photos come in with the link · or add your own"
                    : `Add more (${MAX_LISTING_PHOTOS - listing.photoUrls.length} slots left)`}
                </>
              )}
            </button>
          )}
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = e.target.files;
              if (files && files.length > 0) handlePhotosUpload(files);
              if (photoInputRef.current) photoInputRef.current.value = "";
            }}
          />

          {listing.photoUrls.length > 0 && (
            <Button onClick={handleManual} size="lg" className="mt-2 w-full gap-2">
              Next: Add Listing Details <ArrowRight size={16} />
            </Button>
          )}
        </div>

      </div>
    );
  }

  // ── Scraping step ──────────────────────────────────────────────────────────
  if (step === "scraping") {
    return withBar(
      <div className="flex flex-col items-center py-12 gap-4 text-center">
        <div className="w-16 h-16 bg-primary-50 rounded-2xl flex items-center justify-center">
          <Home className="w-8 h-8 text-primary-500 animate-pulse" />
        </div>
        <div>
          <p className="font-semibold text-brand-text">Reading listing details…</p>
          <p className="text-sm text-slate-400 mt-1">Importing from {new URL(url).hostname}</p>
        </div>
      </div>
    );
  }

  // ── Parsing uploaded file step ─────────────────────────────────────────────
  if (step === "parsing-file") {
    return withBar(
      <div className="flex flex-col items-center py-12 gap-4 text-center">
        <div className="w-16 h-16 bg-primary-50 rounded-2xl flex items-center justify-center">
          <FileText className="w-8 h-8 text-primary-500 animate-pulse" />
        </div>
        <div>
          <p className="font-semibold text-brand-text">Reading your file…</p>
          <p className="text-sm text-slate-400 mt-1 truncate max-w-xs">
            {uploadedFileName || "Extracting listing details"}
          </p>
        </div>
      </div>
    );
  }

  // ── Generating step ────────────────────────────────────────────────────────
  if (step === "generating") {
    return withBar(
      <div className="flex flex-col items-center py-12 gap-4 text-center">
        <div className="w-16 h-16 bg-secondary-500/10 rounded-2xl flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-secondary-500 animate-spin" />
        </div>
        <div>
          <p className="font-semibold text-brand-text">Writing your property tour script…</p>
          <p className="text-sm text-slate-400 mt-1">AI is writing your tour script to Fair Housing guidelines</p>
        </div>
      </div>
    );
  }

  // ── Review / Edit step ─────────────────────────────────────────────────────
  return withBar(
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            {manualMode ? "Listing Details" : "Review Imported Details"}
          </p>
          {!manualMode && (
            <p className="text-xs text-slate-400 mt-0.5">Edit anything that looks wrong</p>
          )}
        </div>
        {!manualMode && (
          <button
            onClick={() => { setStep("url"); setListing(EMPTY_LISTING); }}
            className="text-xs text-slate-400 hover:text-slate-600 flex items-center gap-1"
          >
            <X size={12} /> Change URL
          </button>
        )}
      </div>

      {/* Address */}
      <div>
        <label className="text-xs font-medium text-slate-500 block mb-1.5">
          Address <span className="text-red-400">*</span>
        </label>
        <input
          type="text"
          value={listing.address}
          onChange={(e) => setListing((l) => ({ ...l, address: e.target.value }))}
          placeholder="123 Main St, Austin, TX 78701"
          className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
        />
      </div>

      {/* Price + Type */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-slate-500 flex items-center gap-1 mb-1.5">
            <DollarSign size={11} /> Price <span className="text-red-400">*</span>
          </label>
          <input
            type="text"
            value={listing.price}
            onChange={(e) => setListing((l) => ({ ...l, price: e.target.value }))}
            placeholder="$450,000"
            className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 block mb-1.5">Property Type</label>
          <select
            value={listing.propertyType}
            onChange={(e) => setListing((l) => ({ ...l, propertyType: e.target.value }))}
            className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
          >
            {PROPERTY_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
        </div>
      </div>

      {/* Beds / Baths / Sqft / Year */}
      <div className="grid grid-cols-4 gap-2">
        {[
          { key: "beds", label: "Beds", icon: BedDouble, placeholder: "3" },
          { key: "baths", label: "Baths", icon: Bath, placeholder: "2" },
          { key: "sqft", label: "Sq Ft", icon: Ruler, placeholder: "1800" },
          { key: "yearBuilt", label: "Built", icon: Calendar, placeholder: "2005" },
        ].map(({ key, label, icon: Icon, placeholder }) => (
          <div key={key}>
            <label className="text-xs font-medium text-slate-500 flex items-center gap-1 mb-1.5">
              <Icon size={11} /> {label}
            </label>
            <input
              type="number"
              value={listing[key as keyof ListingData] ?? ""}
              onChange={(e) => setListing((l) => ({
                ...l,
                [key]: e.target.value ? Number(e.target.value) : null,
              }))}
              placeholder={placeholder}
              className="w-full text-sm px-2.5 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        ))}
      </div>

      {/* Garage + Lot */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-medium text-slate-500 block mb-1.5">Garage</label>
          <input
            type="text"
            value={listing.garage}
            onChange={(e) => setListing((l) => ({ ...l, garage: e.target.value }))}
            placeholder="2-car attached"
            className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-500 block mb-1.5">Lot Size</label>
          <input
            type="text"
            value={listing.lotSize}
            onChange={(e) => setListing((l) => ({ ...l, lotSize: e.target.value }))}
            placeholder="0.25 acres"
            className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
      </div>

      {/* Description */}
      <div>
        <label className="text-xs font-medium text-slate-500 block mb-1.5">
          Property Description
          <span className="text-slate-400 font-normal ml-1">(AI will use this in the script)</span>
        </label>
        <textarea
          value={listing.description}
          onChange={(e) => setListing((l) => ({ ...l, description: e.target.value }))}
          placeholder="Stunning 3-bedroom home with open floor plan, chef's kitchen, and private backyard..."
          rows={3}
          className="w-full text-sm px-3 py-2.5 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
        />
      </div>

      {/* Features */}
      <div>
        <label className="text-xs font-medium text-slate-500 block mb-1.5">
          Key Features <span className="text-slate-400 font-normal">(up to 8)</span>
        </label>
        <div className="flex flex-wrap gap-2 mb-2">
          {listing.features.map((f, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1.5 bg-primary-50 text-primary-700 text-xs font-medium px-2.5 py-1 rounded-full border border-primary-200"
            >
              <CheckCircle size={10} />
              {f}
              <button onClick={() => removeFeature(i)} className="hover:text-red-500 transition-colors">
                <X size={10} />
              </button>
            </span>
          ))}
        </div>
        {listing.features.length < 8 && (
          <div className="flex gap-2">
            <input
              type="text"
              value={newFeature}
              onChange={(e) => setNewFeature(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addFeature()}
              placeholder="e.g. Quartz countertops, Pool, Smart home…"
              className="flex-1 text-sm px-3 py-2 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <Button variant="outline" size="sm" onClick={addFeature} disabled={!newFeature.trim()}>
              Add
            </Button>
          </div>
        )}
      </div>

      {/* Listing Photos.
          One block, not two branches. The add button and — worse — the file
          input itself used to live in the empty-state branch only, so an
          import that brought back photos removed the only way to add any: a
          scrape that found eleven left a twelfth slot that could not be
          filled, and a photo the scraper picked badly could be deleted but
          never replaced. */}
      <div>
        {viewer}
        <div className="mb-1.5 flex items-center justify-between gap-2">
        <label className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
          <Camera size={12} /> Listing Photos
          <span className="text-slate-400 font-normal">
            {listing.photoUrls.length > 0
              ? `(${listing.photoUrls.length} of ${MAX_LISTING_PHOTOS} · used as b-roll)`
              : "(optional · used as b-roll)"}
          </span>
        </label>
        {addPhotosTop}
        </div>

        {listing.photoUrls.length > 0 && (
          // Two or three across, big enough to judge; tap a tile for full size.
          <div className="grid grid-cols-2 gap-2 mb-2 sm:grid-cols-3">
            {listing.photoUrls.map((url, i) => (
              <div
                key={`${url}-${i}`}
                data-photo-index={i}
                className={`relative aspect-video rounded-lg overflow-hidden border border-slate-200 bg-slate-100 group select-none${dragLook(i)}`}
                {...photoDragProps(i, false)}
              >
                <button
                  type="button"
                  onClick={() => { if (!dragJustEnded.current) setViewAt(i); }}
                  draggable={false}
                  className="block h-full w-full cursor-zoom-in"
                  aria-label={`See photo ${i + 1} full size`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Listing photo ${i + 1}`} draggable={false} className="w-full h-full object-cover" />
                </button>
                <span
                  {...photoDragProps(i, true)}
                  className="absolute top-1 left-1/2 z-10 flex h-7 w-9 -translate-x-1/2 cursor-grab touch-none items-center justify-center rounded-full bg-black/60 text-white active:cursor-grabbing"
                  aria-hidden="true"
                  title="Drag to reorder"
                >
                  <GripVertical size={14} className="rotate-90" />
                </span>
                <button
                  type="button"
                  data-no-drag
                  onClick={() => removePhoto(i)}
                  className="absolute top-1 right-1 z-10 bg-black/70 hover:bg-red-500 text-white rounded-full p-1.5"
                  aria-label={`Remove photo ${i + 1}`}
                >
                  <Trash2 size={12} />
                </button>
                <span className="pointer-events-none absolute bottom-1.5 left-1/2 -translate-x-1/2 bg-black/60 text-white text-[10px] font-medium px-1.5 py-0.5 rounded">{i + 1}</span>
                {account?.paid && (
                  <button
                    type="button"
                    data-no-drag
                    onClick={() => setTouchupAt(i)}
                    className="absolute top-1 left-1 z-10 bg-black/70 hover:bg-spark-amber text-white rounded-full p-1.5"
                    aria-label={`Touch up photo ${i + 1}`}
                    title="Touch up"
                  >
                    <Wand2 size={12} />
                  </button>
                )}
                {/* Small tiles (a phone) let this row reach the delete button above it,
                    so a tap on delete moved the photo instead (2026-10-16). Delete sits
                    on top, and only the arrows themselves catch taps. */}
                <div data-no-drag className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-between">
                  <button
                    type="button"
                    onClick={() => movePhoto(i, i - 1)}
                    disabled={i === 0}
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center text-white disabled:opacity-20 enabled:active:text-spark-amber"
                    aria-label={`Move photo ${i + 1} earlier`}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <button
                    type="button"
                    onClick={() => movePhoto(i, i + 1)}
                    disabled={i === listing.photoUrls.length - 1}
                    className="pointer-events-auto flex h-8 w-8 items-center justify-center text-white disabled:opacity-20 enabled:active:text-spark-amber"
                    aria-label={`Move photo ${i + 1} later`}
                  >
                    <ChevronRight size={18} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {touchupAt !== null && listing.photoUrls[touchupAt] && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setTouchupAt(null)}>
            <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
              <PhotoTouchup
                initialUrl={listing.photoUrls[touchupAt]}
                onClose={() => setTouchupAt(null)}
                onUse={(url) => {
                  const at = touchupAt;
                  setListing((l) => ({ ...l, photoUrls: l.photoUrls.map((u, j) => (j === at ? url : u)) }));
                  setTouchupAt(null);
                }}
              />
            </div>
          </div>
        )}

        {photoSort && listing.photoUrls.length > 0 && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="rounded-full border border-green-200 bg-green-50 px-2.5 py-0.5 font-bold text-green-700">✓ Sorted</span>
            <span>Front of home first{photoSort.removed > 0 ? ` · ${photoSort.removed} removed` : ""}</span>
            <button
              type="button"
              onClick={() => {
                setListing((l) => ({ ...l, photoUrls: photoSort.original.slice(0, MAX_LISTING_PHOTOS) }));
                setPhotoSort(null);
              }}
              className="px-1.5 font-semibold text-slate-500 hover:text-slate-800"
            >
              Undo
            </button>
          </div>
        )}

        {listing.photoUrls.length < MAX_LISTING_PHOTOS ? (
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={uploadingPhotos}
            className="flex items-center gap-2.5 w-full px-4 py-3 rounded-xl border-2 border-dashed border-slate-200 hover:border-spark-blue/25 hover:bg-spark-blue/10 transition-all text-sm font-medium text-slate-600 hover:text-spark-blue disabled:opacity-60"
          >
            {uploadingPhotos ? <Loader2 size={16} className="animate-spin text-spark-blue" /> : <ImageIcon size={16} />}
            {uploadingPhotos
              ? "Uploading…"
              : listing.photoUrls.length === 0
                ? `Add photos (up to ${MAX_LISTING_PHOTOS})`
                : `Add more photos (${MAX_LISTING_PHOTOS - listing.photoUrls.length} slot${
                    MAX_LISTING_PHOTOS - listing.photoUrls.length === 1 ? "" : "s"
                  } left)`}
          </button>
        ) : (
          // The render uses twelve. Saying so beats an add button that would
          // only refuse, and points at the way to make room.
          <p className="text-[11px] text-slate-400">
            All {MAX_LISTING_PHOTOS} slots full. That is what the video uses. Remove one to swap it out.
          </p>
        )}

        {/* Always mounted, whichever state the block is in. */}
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            const files = e.target.files;
            if (files && files.length > 0) handlePhotosUpload(files);
            if (photoInputRef.current) photoInputRef.current.value = "";
          }}
        />
      </div>

      {/* Fair Housing notice */}
      <div className="p-3 bg-spark-blue/10 border border-spark-blue/20 rounded-xl">
        <p className="text-xs text-spark-blue leading-relaxed">
          {/* Was "automatically reviewed to ensure compliance … we never
              include". There is no review: FAIR_HOUSING_GUARDRAIL is prompt
              text in eight routes and nothing scans the output. Promising a
              check that does not exist, to someone whose licence depends on
              it, is the one place in this app where overclaiming is unsafe. */}
          <strong>Fair Housing</strong>. The script is written to Fair Housing guidelines — the AI is
          instructed to leave out demographic, school and community-composition language. That is
          guidance rather than a check, so read the script before you publish it.
        </p>
      </div>

      {/* Who's on screen is deliberately NOT asked here.
          It was, and the setup screen asks it again — with three options there
          rather than two, because "I'll record it" is the third answer.
          Traced end to end, this copy earned nothing: renderMode only becomes
          ai_script.render_mode, the setup screen reads that back as its own
          default, and the setup screen's value is what create-blog renders
          from. It never reaches the script prompt. So it was a render setting
          asked before the script existed, and then asked again in the place
          that decides it.

          Script Length below stays for the opposite reason: it changes the
          script that gets WRITTEN, via targetWords and maxWords, and the setup
          screen has no length control. It is not a duplicate. */}

      {/* Script length. Same two the renderer supports and the same budgets
          the clamp enforces, so the tour is written to the length it will
          actually be spoken at. It used to be a fixed "under 200 words" —
          about 1:20, barely half the shortest video the app renders.
          Hidden on the blog route: the article is written by its own call and
          comes out the same length whichever of these is picked. */}
      {!blogOnly && (
      <div>
        <p className="text-[11px] font-semibold text-spark-ink-muted mb-1">Script Length</p>
        <div className="grid grid-cols-2 gap-1.5">
          {RENDERED_SCRIPT_LENGTHS.map((l) => {
            const isLong = l.key === "rendered_long";
            const locked = isLong && !longAvailable;
            const value: VideoLength = isLong ? "long" : "standard";
            return (
              <button
                key={l.key}
                type="button"
                disabled={locked}
                onClick={() => setVideoLength(value)}
                aria-pressed={videoLength === value}
                title={locked ? "Long videos are a separate allowance. Add one in Billing" : undefined}
                className={`px-2 py-1.5 rounded-lg border text-center transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  videoLength === value && !locked
                    ? "border-spark-amber bg-spark-amber-tint"
                    : "border-spark-rule bg-white hover:border-spark-rule-dim disabled:hover:border-spark-rule"
                }`}
              >
                <span className="block text-[11px] font-bold text-brand-text">{l.label}</span>
                <span className="block text-[10px] text-spark-ink-muted">
                  {locked ? "needs a long video" : `up to ${ceilMinutesFor(l.words)} min${isLong ? " · on camera" : ""}`}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      )}

      {/* Sits with the script settings, not with the recorder: this changes
          the words that get written, and by the time there is a video to put
          overlays on it is too late to un-say "call me". */}
      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-spark-rule px-3 py-2.5">
        <input
          type="checkbox"
          checked={unbranded}
          onChange={(e) => setUnbranded(e.target.checked)}
          className="mt-0.5 size-4 shrink-0 accent-spark-amber"
        />
        <span className="min-w-0">
          <span className="block text-[12px] font-semibold text-spark-ink">
            {blogOnly ? "Unbranded article" : "Unbranded script for the MLS"}
          </span>
          <span className="block text-[11px] leading-[1.45] text-spark-ink-faint">
            {blogOnly
              ? "Writes the article with no name, brokerage or closing ask. The property still gets its address, price and features. Check what your board requires; the rules vary."
              : "Writes the tour with no name, brokerage or closing ask. The property still gets its address, price and features. Tick the matching box on the recorder to leave the overlays off too. Check what your board requires; the rules vary."}
          </span>
        </span>
      </label>

      {/* Named for what it does.
          It was "Generate My Listing Video", and it does not generate a
          video: handleGenerate() writes the script, creates the project and
          pushes to the editor — its own toast says "Listing script ready!".
          The video is rendered by Spark Video, two screens later, and that is
          the click that spends a credit. The line under these buttons had
          been quietly correcting the label from three inches away.
          On the blog route there is one button: nothing is read aloud and
          nothing is spent, so neither of the video pair is true there. */}
      {blogOnly ? (
        <>
          {!footer && <Button
            onClick={() => handleGenerate()}
            disabled={!listing.address.trim() || !listing.price.trim()}
            size="lg"
            className="w-full gap-2"
          >
            <span className="flex flex-col items-center leading-[1.2]">
              Write my article
              <span className="text-[12px] font-normal opacity-80">
                Free · no video is made
              </span>
            </span>
            <ArrowRight size={16} />
          </Button>}
          <p className="text-xs text-slate-400 text-center -mt-2">
            You&apos;ll get the article plus a title, description and hashtags, ready to paste into
            your site. Want a video too? You can turn the article into one afterwards.
          </p>
        </>
      ) : (<>
      {/* The bottom bar's Next does this when the bar is there. */}
      {!footer && <Button
        onClick={() => handleGenerate()}
        disabled={!listing.address.trim() || !listing.price.trim()}
        size="lg"
        className="w-full gap-2"
      >
        <span className="flex flex-col items-center leading-[1.2]">
          Write it — my avatar reads it
          <span className="text-[12px] font-normal opacity-80">
            Uses one video from your plan
          </span>
        </span>
        <ArrowRight size={16} />
      </Button>}

      {/* Goes to the camera tab, not the editor's teleprompter: only the
          camera tab's recorder composites photos, and only there are they
          rehosted first, which canvas recording requires. */}
      <button
        type="button"
        onClick={() => handleGenerate(true)}
        disabled={!listing.address.trim() || !listing.price.trim()}
        className="flex w-full flex-col items-center justify-center rounded-xl border border-spark-ink px-5 py-2.5 text-[15px] font-semibold leading-[1.25] text-spark-ink transition-colors hover:bg-spark-ink hover:text-white disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-spark-ink"
      >
        Write it — I&apos;ll read it on camera
        {/* This one goes straight to the camera — handleGenerate(true) sends
            scriptOnly and hands the script and photos to the recorder. Saying
            so matters now that the button beside it stops at the script: the
            two look like a pair and they end in different places. */}
        <span className="mt-0.5 text-[12px] font-normal opacity-70">
          Straight to the teleprompter{listing.photoUrls.length > 0 ? ` · your ${listing.photoUrls.length} photos as b-roll` : ""} · free
        </span>
      </button>

      <p className="text-xs text-slate-400 text-center -mt-2">
        {/* True of both buttons, which the old wording was not: it said the
            camera choice came on the next screen, and the camera button goes
            there now. What the two share is that neither spends a credit. */}
        Both write the script first. Reading it yourself is free; the avatar render uses one of your
        videos, and is spent at Spark Video on the setup screen, where you pick the avatar, shape
        and music.
      </p>
      </>)}

    </div>
  );
}
