import type { SupabaseClient } from "@supabase/supabase-js";
import { firstName, getHubUser, hubConfigured, sendHubMessage } from "@/lib/exp-hub/client";

/**
 * What Sparklee says in the eXp Hub (2026-12-17).
 *
 * Two kinds of message: alerts to agents who linked their Hub account in
 * Settings, and the reply to anyone who messages Sparklee there. The reply
 * cannot answer what was asked (the Hub never shows a bot the words of a
 * direct message), so it says so and opens SparkReels instead.
 */

const APP = "https://www.sparkreels.ai";
/** One reply per chat (per person in a group) in this long. */
const REPLY_EVERY_MS = 30 * 60 * 1000;

/**
 * Sends to the Hub inbox of every linked account for this user. False when
 * there is none, the Hub key is not set, or the send failed. Never throws:
 * an alert that does not go must not touch what it is about.
 */
export async function hubAlert(admin: SupabaseClient, userId: string, text: string): Promise<boolean> {
  if (!hubConfigured()) return false;
  try {
    const { data } = await admin
      .from("exp_hub_links")
      .select("hub_user_id")
      .eq("user_id", userId)
      .not("linked_at", "is", null)
      .maybeSingle();
    const hubUserId = (data as { hub_user_id: string } | null)?.hub_user_id;
    if (!hubUserId) return false;
    await sendHubMessage({ recipientId: hubUserId }, text);
    return true;
  } catch (err) {
    console.warn(`[exp-hub] alert to ${userId} not sent:`, err instanceof Error ? err.message : err);
    return false;
  }
}

export const videoReadyText = (title: string, url: string) =>
  `🎬 Your video "${title.slice(0, 120)}" is ready. Watch it and share it here: ${url}`;

export function weekReadyText(videos: number, blogs: number): string {
  const parts = [
    videos ? `${videos} video idea${videos === 1 ? "" : "s"}` : "",
    blogs ? `${blogs} blog post${blogs === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return `✨ Your week is ready. I've drafted ${parts.join(" and ")} for you. Review them in AutoSparks: ${APP}/autosparks`;
}

export const linkText = (name: string | null, url: string) =>
  `Hi${name ? ` ${name}` : ""}! This is Sparklee from SparkReels. Tap this link to connect your Hub account, ` +
  `so I can message you here when your videos are ready: ${url}\n\n` +
  `The link works for 24 hours. Didn't ask for this? Just ignore it.`;

/**
 * Someone messaged Sparklee (a direct chat) or tagged it (a group). Answers
 * once per chat (per person in a group) every half hour, and never twice for
 * one delivery: the Hub retries a delivery it thinks failed.
 */
export async function replyInHub(
  admin: SupabaseClient,
  msg: { messageId: string; conversationId: string; senderId: string; group: boolean },
): Promise<void> {
  const key = msg.group ? `${msg.conversationId}:${msg.senderId}` : msg.conversationId;
  const now = new Date();
  const { data: fresh } = await admin
    .from("exp_hub_replies")
    .upsert({ key, replied_at: now.toISOString() }, { onConflict: "key", ignoreDuplicates: true })
    .select("key");
  if (!fresh?.length) {
    const { data: due } = await admin
      .from("exp_hub_replies")
      .update({ replied_at: now.toISOString() })
      .eq("key", key)
      .lt("replied_at", new Date(now.getTime() - REPLY_EVERY_MS).toISOString())
      .select("key");
    if (!due?.length) return;
  }

  // Who it is: a linked account, or a SparkReels account under their Hub email.
  const [{ data: link }, person] = await Promise.all([
    admin.from("exp_hub_links").select("user_id").eq("hub_user_id", msg.senderId).not("linked_at", "is", null).limit(1),
    getHubUser(msg.senderId).catch(() => null),
  ]);
  let known = !!(link as unknown[] | null)?.length;
  if (!known && person?.email) {
    const { data: byEmail } = await admin.from("profiles").select("id").ilike("email", person.email.trim()).limit(1);
    known = !!(byEmail as unknown[] | null)?.length;
  }
  const hi = `Hi${firstName(person?.display_name) ? ` ${firstName(person?.display_name)}` : ""}! 👋`;
  const text = known
    ? `${hi} I can't read messages here in the Hub yet, so let's talk in SparkReels. ` +
      `Open Spark Studio and tell me what you'd like to make: ${APP}/create`
    : `${hi} I'm Sparklee from SparkReels. I turn your ideas and listings into videos, blog posts and social posts. ` +
      `I can't read messages here in the Hub yet, so let's talk in SparkReels: ${APP}/?utm_source=exp_hub\n\n` +
      `Already use SparkReels? Connect your Hub account in Settings and I'll message you here when your videos are ready: ${APP}/settings#exp-hub`;

  await sendHubMessage(
    msg.group ? { conversationId: msg.conversationId, replyToId: msg.messageId } : { conversationId: msg.conversationId },
    text,
  );
}
