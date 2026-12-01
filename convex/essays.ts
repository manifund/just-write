import { ConvexError, v } from "convex/values";
import { api, internal } from "./_generated/api";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { themesRow } from "./lib/essayCard";
import { previewableUrl } from "./lib/linkMeta";
import { forgetActivity } from "./lib/activity";
import { postMessage } from "./lib/messages";
import { notionText, readPage, substackWordCount } from "./lib/essayText";
import { emptyDoc } from "./lib/richtext";
import {
  DEADLINES,
  fillSlots,
  MIN_WORDS,
  recountUntil,
  weekAllowed,
  extraUnder,
} from "./lib/program";
import { parseWebsite } from "./lib/util";
import {
  getViewer,
  publicMember,
  requireAdmin,
  requireMember,
  requireWriter,
} from "./lib/viewer";

// Fetches an essay URL to suggest a title and estimate its word count. Members only, so it
// can't be used by anyone on the internet (or a chat task's sandbox) to fetch arbitrary URLs.
export const preview = action({
  args: { url: v.string() },
  handler: async (ctx, args) => {
    const viewer = await ctx.runQuery(api.members.viewer, {});
    if (!viewer?.canEnter)
      throw new ConvexError("Only committed members can do that.");
    const url = parseWebsite(args.url);
    if (!url) return { url: null, title: null, wordCount: null };
    return { url, ...(await readEssay(url)) };
  },
});

async function readEssay(
  url: string,
): Promise<{ title: string | null; wordCount: number | null }> {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; JustWriteBot/1.0; +https://justwrite.club)",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { title: null, wordCount: null };
    const html = await readPage(res);
    if (!html) return { title: null, wordCount: null };
    // Notion pages are built by scripts, so their text comes from Notion's page API.
    const notion = await notionText(url).catch(() => null);
    const counted = countWords(notion ?? html);
    // Substack posts behind a subscribe wall only show a preview, so take Substack's own count.
    const substack = await substackWordCount(res.url || url, html).catch(
      () => null,
    );
    const wordCount =
      substack !== null ? Math.max(substack, counted ?? 0) : counted;
    return { title: extractTitle(html), wordCount };
  } catch {
    return { title: null, wordCount: null };
  }
}

// Reads one of the viewer's registered essays again and saves its new word count.
export const recount = action({
  args: { essayId: v.id("essays") },
  handler: async (ctx, { essayId }): Promise<number | null> => {
    const essay = await ctx.runQuery(internal.essays.ownedEssay, { essayId });
    const { wordCount } = await readEssay(essay.url);
    if (wordCount === null)
      throw new ConvexError("Couldn’t read the words on that page.");
    await ctx.runMutation(internal.essays.saveWordCount, {
      essayId,
      wordCount,
    });
    return wordCount;
  },
});

export const ownedEssay = internalQuery({
  args: { essayId: v.id("essays") },
  handler: async (ctx, { essayId }) => {
    const essay = await recountable(ctx, essayId);
    return { url: essay.url };
  },
});

export const saveWordCount = internalMutation({
  args: { essayId: v.id("essays"), wordCount: v.number() },
  handler: async (ctx, { essayId, wordCount }) => {
    await recountable(ctx, essayId);
    await ctx.db.patch(essayId, { wordCount });
  },
});

// Admins can recount any essay. Writers can recount their own until the deadline of the
// week they registered it in (`recountUntil`); after that it's up to an admin.
async function recountable(ctx: QueryCtx | MutationCtx, essayId: Id<"essays">) {
  const viewer = await getViewer(ctx);
  const essay = await ctx.db.get(essayId);
  if (!essay) throw new ConvexError("No such essay.");
  if (viewer?.isAdmin) {
    await requireAdmin(ctx);
    return essay;
  }
  const { member } = await requireMember(ctx);
  if (essay.memberId !== member._id) throw new ConvexError("Not your essay.");
  const until = recountUntil(essay.submittedAt);
  if (until !== null && Date.now() > until)
    throw new ConvexError(
      "That week’s deadline has passed, so an admin has to recount this one.",
    );
  return essay;
}

function decode(s: string) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&nbsp;/g, " ")
    .trim();
}

function extractTitle(html: string) {
  const og =
    html.match(
      /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i,
    ) ??
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i,
    );
  const t = og?.[1] ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1];
  return t ? decode(t).slice(0, 200) || null : null;
}

// Rough word count of the main text: prefers <article>, ignores scripts, styles, and nav chrome.
function countWords(html: string) {
  const body =
    html.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<body[\s\S]*<\/body>/i)?.[0] ??
    html;
  const text = body
    .replace(
      /<(script|style|noscript|svg|nav|header|footer|form)[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(/<[^>]+>/g, " ");
  const words = decode(text).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  const n = words?.length ?? 0;
  return n >= 50 ? n : null;
}

export const submit = mutation({
  args: {
    url: v.string(),
    title: v.string(),
    wordCount: v.union(v.number(), v.null()),
    week: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const { member } = await requireWriter(ctx);
    const submittedAt = Date.now();
    if (args.week !== undefined && !weekAllowed(args.week, submittedAt))
      throw new ConvexError("That week’s deadline has passed.");
    const url = parseWebsite(args.url);
    if (!url) throw new ConvexError("That link doesn’t look right.");
    const title = args.title.trim().slice(0, 200);
    if (!title) throw new ConvexError("Please add a title.");

    const dupe = await ctx.db
      .query("essays")
      .withIndex("by_url", (q) => q.eq("url", url))
      .first();
    if (dupe) throw new ConvexError("That essay is already registered.");

    const essayId = await ctx.db.insert("essays", {
      memberId: member._id,
      url,
      title,
      wordCount: args.wordCount ?? undefined,
      submittedAt,
      week: args.week,
      review: "pending",
    });

    // Announce it in #published, where people can react and reply.
    const channel = await ctx.db
      .query("channels")
      .withIndex("by_slug", (q) => q.eq("slug", "published"))
      .unique();
    if (channel) {
      await postMessage(ctx, {
        channelId: channel._id,
        authorId: member._id,
        body: JSON.stringify(emptyDoc),
        text: `published “${title}”`,
        essayId,
      });
    }
    return essayId;
  },
});

// Puts one of the viewer's essays toward a week, marks it extra (EXTRA_WEEK, or -n to
// show it under week n), or puts it
// back to the earliest open week (null).
export const setWeek = mutation({
  args: { essayId: v.id("essays"), week: v.union(v.number(), v.null()) },
  handler: async (ctx, { essayId, week }) => {
    const { member } = await requireMember(ctx);
    const essay = await ctx.db.get(essayId);
    if (!essay || essay.memberId !== member._id)
      throw new ConvexError("Not your essay.");
    if (week !== null && !weekAllowed(week, essay.submittedAt))
      throw new ConvexError("That essay came in after that week’s deadline.");
    await ctx.db.patch(essayId, { week: week ?? undefined });
  },
});

// Admin fix-up, run from the CLI: counts a late essay toward an earlier week by pinning
// it there and moving its submittedAt back to that week's deadline.
// bunx convex run essays:grantWeek '{"essayId": "...", "week": 1}'
export const grantWeek = internalMutation({
  args: { essayId: v.id("essays"), week: v.number() },
  handler: async (ctx, { essayId, week }) => {
    const essay = await ctx.db.get(essayId);
    if (!essay) throw new ConvexError("No such essay.");
    const deadline = DEADLINES[week - 1];
    if (deadline === undefined) throw new ConvexError("No such week.");
    await ctx.db.patch(essayId, {
      week,
      submittedAt: Math.min(essay.submittedAt, deadline),
    });
    return { title: essay.title, was: essay.submittedAt };
  },
});

export const remove = mutation({
  args: { essayId: v.id("essays") },
  handler: async (ctx, { essayId }) => {
    const { member } = await requireMember(ctx);
    const essay = await ctx.db.get(essayId);
    if (!essay || essay.memberId !== member._id)
      throw new ConvexError("Not your essay.");
    await ctx.db.delete(essayId);
    // Remove the #published announcement (and its replies and reactions) too.
    const channel = await ctx.db
      .query("channels")
      .withIndex("by_slug", (q) => q.eq("slug", "published"))
      .unique();
    if (!channel) return;
    const posts = await ctx.db
      .query("messages")
      .withIndex("by_channel_parent", (q) =>
        q.eq("channelId", channel._id).eq("parentId", undefined),
      )
      .filter((q) => q.eq(q.field("essayId"), essayId))
      .collect();
    for (const p of posts) {
      const replies = await ctx.db
        .query("messages")
        .withIndex("by_parent", (q) => q.eq("parentId", p._id))
        .collect();
      for (const m of [p, ...replies]) {
        const reacts = await ctx.db
          .query("reactions")
          .withIndex("by_message", (q) => q.eq("messageId", m._id))
          .collect();
        for (const r of reacts) await ctx.db.delete(r._id);
        await forgetActivity(ctx, m._id);
        await ctx.db.delete(m._id);
      }
    }
  },
});

// The viewer's essays and how they fill the 4 weekly slots.
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const { member } = await requireMember(ctx);
    const essays = (
      await ctx.db
        .query("essays")
        .withIndex("by_member", (q) => q.eq("memberId", member._id))
        .collect()
    ).sort((a, b) => b.submittedAt - a.submittedAt);
    return { essays, slots: fillSlots(essays) };
  },
});

// Everyone's progress, for the progress board on the home page.
export const board = query({
  args: {},
  handler: async (ctx) => {
    await requireMember(ctx);
    const members = await ctx.db
      .query("members")
      .withIndex("by_status", (q) => q.eq("status", "committed"))
      .collect();
    return await Promise.all(
      members.map(async (m) => {
        const essays = await ctx.db
          .query("essays")
          .withIndex("by_member", (q) => q.eq("memberId", m._id))
          .collect();
        const byId = new Map(essays.map((e) => [e._id as string, e]));
        const slots = fillSlots(essays);
        const slotted = new Set<string>(slots.flatMap((s) => s.essayIds));
        const live = essays
          .filter((e) => e.review !== "rejected" && !slotted.has(e._id))
          .sort((a, b) => a.submittedAt - b.submittedAt);
        // Extras the writer filed under a week show under that week's square.
        const under = (week: number) =>
          live
            .filter((e) => extraUnder(e.week) === week)
            .map((e) => ({ title: e.title, url: e.url }));
        return {
          member: publicMember(m),
          // Essays past the four that count, shown as small dots.
          extras: live
            .filter((e) => extraUnder(e.week) === null)
            .map((e) => ({ title: e.title, url: e.url })),
          slots: slots.map((s) => {
            const es = s.essayIds.flatMap((id) => byId.get(id) ?? []);
            // The square takes essays until they reach MIN_WORDS (so short posts
            // share it); further essays in that week show as dots after it.
            let words = 0;
            const square = es.filter((e) => {
              if (words >= MIN_WORDS) return false;
              words += e.wordCount ?? MIN_WORDS;
              return true;
            });
            return {
              week: s.week,
              essay: square[0]
                ? {
                    title: square.map((e) => e.title).join(" + "),
                    url: square[0].url,
                  }
                : null,
              extras: [
                ...es
                  .slice(square.length)
                  .map((e) => ({ title: e.title, url: e.url })),
                ...under(s.week),
              ],
            };
          }),
        };
      }),
    );
  },
});

// Latest essays from everyone, newest first.
// Every essay that isn't rejected, with when it was registered, for the
// landing page calendar's dots. Public, like `recent`.
export const published = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("essays").order("desc").take(500);
    const names = new Map<string, string | null>();
    const out = [];
    for (const e of rows) {
      if (e.review === "rejected") continue;
      if (!names.has(e.memberId)) {
        const m = await ctx.db.get(e.memberId);
        names.set(e.memberId, m ? m.name : null);
      }
      const author = names.get(e.memberId);
      if (author == null) continue;
      out.push({
        _id: e._id,
        title: e.title,
        url: e.url,
        submittedAt: e.submittedAt,
        author,
      });
    }
    return out;
  },
});

export const recent = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const rows = await ctx.db
      .query("essays")
      .order("desc")
      .take(Math.min(limit ?? 12, 50));
    const out = await Promise.all(
      rows
        .filter((e) => e.review !== "rejected")
        .map(async (e) => {
          const m = await ctx.db.get(e.memberId);
          return m
            ? {
                _id: e._id,
                title: e.title,
                url: e.url,
                wordCount: e.wordCount ?? null,
                submittedAt: e.submittedAt,
                author: publicMember(m),
              }
            : null;
        }),
    );
    return out.filter((e) => e !== null);
  },
});

// Every essay that isn't rejected, newest first, for the public /essays page: author,
// word count, a quote from the essay (picked by Claude in /themes, checked word for word
// against its text), and the link card's image.
export const feed = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("essays").order("desc").take(500);
    const themes = await themesRow(ctx);
    const quotes = new Map(
      (themes?.quotes ?? []).map((q) => [q.essayId as string, q.quote]),
    );
    const authors = new Map<string, Doc<"members"> | null>();
    const out = [];
    for (const e of rows) {
      if (e.review === "rejected") continue;
      if (!authors.has(e.memberId))
        authors.set(e.memberId, await ctx.db.get(e.memberId));
      const m = authors.get(e.memberId);
      if (!m || m.bot) continue;
      const cardUrl = previewableUrl(e.url);
      const card = cardUrl
        ? await ctx.db
            .query("linkPreviews")
            .withIndex("by_url", (q) => q.eq("url", cardUrl))
            .first()
        : null;
      out.push({
        _id: e._id,
        title: e.title,
        url: e.url,
        wordCount: e.wordCount ?? null,
        submittedAt: e.submittedAt,
        quote: quotes.get(e._id) ?? null,
        image: card?.ok ? (card.image ?? null) : null,
        author: {
          name: m.name,
          handle: m.handle ?? null,
          image: m.image ?? null,
        },
      });
    }
    return out;
  },
});
