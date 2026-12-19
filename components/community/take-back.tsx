"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { TEXT_BTN, send } from "@/components/community/styles";

/** For someone whose plan ended: delete what they posted, or their review, as they were promised. */
export function TakeBack({ posts, review }: { posts: boolean; review: boolean }) {
  const [left, setLeft] = useState({ posts, review });
  async function run(what: "posts" | "review") {
    if (!window.confirm(what === "posts" ? "Leave the Community? Your posts, replies and photos will be deleted, and that can't be undone." : "Delete your review? This can't be undone.")) return;
    const r = what === "posts"
      ? await send("/api/community/member", "POST", { action: "leave" })
      : await send("/api/community/reviews", "DELETE");
    if (!r.ok) { toast.error(r.error); return; }
    setLeft((l) => ({ ...l, [what]: false }));
    toast.success(what === "posts" ? "Your posts are deleted." : "Your review is deleted.");
  }
  if (!left.posts && !left.review) return null;
  return (
    <div className="flex flex-wrap justify-center gap-1">
      {left.posts && <button type="button" onClick={() => void run("posts")} className={TEXT_BTN}>Leave the Community and delete my posts</button>}
      {left.review && <button type="button" onClick={() => void run("review")} className={TEXT_BTN}>Delete my review</button>}
    </div>
  );
}
