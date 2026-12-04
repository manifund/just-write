// Essay corrections from the December 2026 deposit review. Dry run by default: prints each
// change next to the essay as it is now. Apply with the Convex server secret:
//
//   bun scripts/refund-fixes.ts                      # dry run, every group
//   bun scripts/refund-fixes.ts --apply clear        # apply one or more groups
//   bun scripts/refund-fixes.ts --apply clear,katja
//
// Needs NEXT_PUBLIC_CONVEX_URL and CONVEX_SERVER_SECRET, and server.fixEssay deployed.
// "clear" only fixes data for writers who qualify either way. Every other group is a
// ruling: apply it only if Austin accepts that case.
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

type Set = {
  url?: string;
  title?: string;
  wordCount?: number;
  submittedAt?: number;
  week?: number;
};
type Fix = { group: string; who: string; why: string; set: Set } & (
  { essayId: string } | { handle: string }
);

const at = (iso: string) => Date.parse(iso);
// Mondays 9pm PT, as in convex/lib/program.ts.
const WEEK3 = at("2026-11-24T05:00:00Z");
const WEEK4 = at("2026-12-01T05:00:00Z");

const FIXES: Fix[] = [
  // ---- clear: data corrections for writers who qualify regardless of any ruling ----
  {
    group: "clear",
    who: "Ricki Heicklen",
    why: "Week 1 was registered as a Substack Notes share link; use the post itself and its posting time.",
    essayId: "j979w03tpcyc0xs3zmx33ekb158hyhym",
    set: {
      url: "https://bayesshammai.substack.com/p/how-to-take-criticism-well",
      wordCount: 1053,
      submittedAt: at("2026-11-10T04:57:47.858Z"),
    },
  },
  {
    group: "clear",
    who: "Ricki Heicklen",
    why: "Week 3 is 1,279 words per Substack (the site read 900).",
    essayId: "j970bqghnyndjm5afxq513nwrx8jvk5e",
    set: { wordCount: 1279 },
  },
  {
    group: "clear",
    who: "Ricki Heicklen",
    why: "Week 4 is paid-subscriber-only, so the site read only the preview. Substack: 3,969 words, posted 8:59:48 PM.",
    essayId: "j97a1sdsa0yx4ccv11r90c6tq98k96jp",
    set: { wordCount: 3969, submittedAt: at("2026-12-01T04:59:48.952Z") },
  },
  {
    group: "clear",
    who: "Nathan Young",
    why: "Week 3 posted 8:59:18 PM; registered a minute later.",
    essayId: "j973gspqaym9xmwv9qzz7vx8a18jt14h",
    set: { submittedAt: at("2026-11-24T04:59:18.747Z"), week: 3 },
  },
  {
    group: "clear",
    who: "Nathan Young",
    why: "Week 4 posted 8:59:31 PM; registered a minute later.",
    essayId: "j97b2dy972kycwz0rrqvdhdks18k869n",
    set: { submittedAt: at("2026-12-01T04:59:31.321Z"), week: 4 },
  },
  {
    group: "clear",
    who: "Saul Fuhrmann",
    why: "Week 4 posted Nov 30 6:14 PM; registered Dec 2.",
    essayId: "j9773r880bgce5a9efq3apmkv58ka8vk",
    set: {
      url: "https://frmsaul.substack.com/p/psychedelic-communism",
      submittedAt: at("2026-12-01T02:14:51.012Z"),
      week: 4,
    },
  },
  {
    group: "clear",
    who: "Xavier Roberts-Gaal",
    why: "Week 1 is 3,405 words per Substack (the site read none).",
    essayId: "j978j7wp2ttbj3vw3x8axewnh18hz48a",
    set: { wordCount: 3405 },
  },
  {
    group: "clear",
    who: "Xavier Roberts-Gaal",
    why: "Week 4 is 1,219 words per Substack (the site read 89).",
    essayId: "j972z1nj4qg4q4mf0yxxfnksv18k9z8w",
    set: { wordCount: 1219 },
  },
  {
    group: "clear",
    who: "Jacob Brinton",
    why: "Week 2 is 1,115 words per LessWrong, posted Nov 16 8:55 PM.",
    essayId: "j97atwaqvp3sxcxx2gm30gcaa18jdhct",
    set: { wordCount: 1115 },
  },
  {
    group: "clear",
    who: "Olivier Coutu",
    why: "Week 4 is 'The tripwire I never set' (1,702 words, Nov 30 7:24 PM).",
    essayId: "j973kcn16s0zb24me0yqhgsfnh8k8f3k",
    set: { week: 4 },
  },
  {
    group: "clear",
    who: "Olivier Coutu",
    why: "'What do passersby hear' is 966 words; it becomes an extra.",
    essayId: "j97986fb0fthyff5ngrd8906sd8k3p0j",
    set: { wordCount: 966 },
  },

  // ---- rulings: apply a group only if Austin accepts the case ----
  {
    group: "katja",
    who: "Katja Grace",
    why: "No week 4 Substack post, but two LessWrong posts in week 4 (868 + 153 = 1,021 words).",
    handle: "katja-grace",
    set: {
      url: "https://www.lesswrong.com/posts/WzyKeYnCSAGv2kT85/how-do-i-meet-people",
      title: "How do I meet people?",
      wordCount: 868,
      submittedAt: at("2026-11-25T00:18:42.899Z"),
      week: 4,
    },
  },
  {
    group: "katja",
    who: "Katja Grace",
    why: "Second half of week 4.",
    handle: "katja-grace",
    set: {
      url: "https://www.lesswrong.com/posts/XzHMmQq5yRWWjHFJr/i-want-an-electric-bicycle-for-my-social-life",
      title: "I want an electric bicycle for my social life",
      wordCount: 153,
      submittedAt: at("2026-11-30T21:12:31.181Z"),
      week: 4,
    },
  },
  {
    group: "manjari",
    who: "Manjari",
    why: "Week 1 Notion page: ~650 words at 9 PM, 1,060+ by 9:45 PM. Counts the 8:48 PM registration at 1,060.",
    essayId: "j97akg7wnmz2jk7edgw64dxyrh8hzgh0",
    set: { wordCount: 1060 },
  },
  {
    group: "manjari",
    who: "Manjari",
    why: "The 9:45 PM re-registration of the same page becomes an extra.",
    essayId: "j97byjmtc28txxt1kkm8p3cd8s8hzedv",
    set: { week: 0 },
  },
  {
    group: "saul-munn",
    who: "Saul Munn",
    why: "Week 1 Notion page: the 545 count predates the site reading Notion. Blocks created before 9 PM now hold 1,355 words.",
    essayId: "j976a2reevat1aeacssjztpey58hzqc6",
    set: { wordCount: 1355 },
  },
  {
    group: "minutes-late",
    who: "Jasmine Li",
    why: "Week 3 posted 9:02 PM (2 minutes late), 1,717 words.",
    essayId: "j978ytt326pz2593ra38rswj8h8jv4wt",
    set: { week: 3, submittedAt: WEEK3 },
  },
  {
    group: "minutes-late",
    who: "Jehan Azad",
    why: "Week 4 posted 9:03:55 PM (4 minutes late), 1,453 words.",
    essayId: "j97cb7pfvj0vsxwrkam7e6c3vd8k8vy2",
    set: { week: 4, submittedAt: WEEK4 },
  },
  {
    group: "alok",
    who: "alok singh",
    why: "Week 3 read 981 words at registration; the page now has 1,026.",
    essayId: "j97fthtay9xzg2mafhy01ckd2d8jt3z5",
    set: { wordCount: 1026 },
  },
];

const url = process.env.NEXT_PUBLIC_CONVEX_URL;
const secret = process.env.CONVEX_SERVER_SECRET;
if (!url || !secret)
  throw new Error("Set NEXT_PUBLIC_CONVEX_URL and CONVEX_SERVER_SECRET.");
const client = new ConvexHttpClient(url);

const applyAt = process.argv.indexOf("--apply");
const groups =
  applyAt >= 0 ? new Set(process.argv[applyAt + 1]?.split(",") ?? []) : null;
if (groups && groups.size === 0) throw new Error("--apply needs group names.");
const known = new Set(FIXES.map((f) => f.group));
for (const g of groups ?? [])
  if (!known.has(g)) throw new Error(`No group ${g}.`);

// Current essays, from the public feed, to show what each change replaces.
const feed = (await client.query(api.essays.feed, {})) as {
  _id: string;
  url: string;
  title: string;
  wordCount: number | null;
  submittedAt: number;
}[];
const byId = new Map(feed.map((e) => [e._id, e]));
const pt = (ms?: number) =>
  ms === undefined
    ? undefined
    : new Date(ms).toLocaleString("en-US", { timeZone: "America/Los_Angeles" });

for (const fix of FIXES) {
  const apply = groups?.has(fix.group) ?? false;
  const now = "essayId" in fix ? byId.get(fix.essayId) : undefined;
  console.log(`\n[${fix.group}] ${fix.who}: ${fix.why}`);
  if ("essayId" in fix && !now) console.log("  ! essay not in the public feed");
  if (now)
    console.log(
      `  now: ${now.title} | ${now.wordCount ?? "?"} words | ${pt(now.submittedAt)} | ${now.url}`,
    );
  console.log(
    `  set: ${JSON.stringify({ ...fix.set, submittedAt: pt(fix.set.submittedAt) })}`,
  );
  if (!apply) continue;
  const res = await client.mutation(api.server.fixEssay, {
    secret,
    ...("essayId" in fix
      ? { essayId: fix.essayId as Id<"essays"> }
      : { handle: fix.handle }),
    set: fix.set,
  });
  console.log(`  applied: ${res.essayId}`);
}
if (!groups) console.log("\nDry run. Nothing changed.");
