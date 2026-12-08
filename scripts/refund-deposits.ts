// Refunds the $1,000 deposits of writers who met the terms. Dry run by default.
//
//   bun scripts/refund-deposits.ts refunds.txt            # dry run: prints the plan
//   bun scripts/refund-deposits.ts refunds.txt --apply    # issues the refunds
//
// refunds.txt lists one member handle per line (# comments allowed). Each handle is matched
// to its Convex member id through the public directory, then to the paid $1,000 Checkout
// Session whose client_reference_id is that id. A deposit that's already refunded is
// skipped, and every refund carries an idempotency key per payment intent, so running
// --apply twice can't refund anyone twice. Results go to refund-results-<time>.json.
//
// Needs STRIPE_SECRET_KEY (live, with refund write access) and NEXT_PUBLIC_CONVEX_URL.
import { readFile, writeFile } from "node:fs/promises";
import { ConvexHttpClient } from "convex/browser";
import Stripe from "stripe";
import { api } from "../convex/_generated/api";

const DEPOSIT_CENTS = 100_000;
// Program start; older sessions in Manifund's account aren't deposits.
const SINCE = Math.floor(Date.parse("2026-09-01T00:00:00Z") / 1000);

const [file, ...flags] = process.argv.slice(2);
if (!file)
  throw new Error(
    "Usage: bun scripts/refund-deposits.ts <handles file> [--apply]",
  );
const apply = flags.includes("--apply");

const handles = (await readFile(file, "utf8"))
  .split("\n")
  .map((l) => l.replace(/#.*/, "").trim())
  .filter(Boolean);
if (new Set(handles).size !== handles.length)
  throw new Error("Duplicate handles in the list.");

const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
const directory = (await convex.query(api.members.directory, {})) as {
  _id: string;
  handle: string | null;
  name: string;
}[];
const byHandle = new Map(directory.map((m) => [m.handle, m]));

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
const sessions = new Map<string, Stripe.Checkout.Session>();
for await (const s of stripe.checkout.sessions.list({
  limit: 100,
  created: { gte: SINCE },
})) {
  if (s.payment_status !== "paid" || s.amount_total !== DEPOSIT_CENTS) continue;
  if (!s.client_reference_id) continue;
  if (sessions.has(s.client_reference_id))
    throw new Error(
      `Two paid deposits for member ${s.client_reference_id}; sort it out by hand.`,
    );
  sessions.set(s.client_reference_id, s);
}

type Row = {
  handle: string;
  name?: string;
  paymentIntent?: string;
  status: string;
  refundId?: string;
};
const rows: Row[] = [];
let total = 0;
for (const handle of handles) {
  const m = byHandle.get(handle);
  if (!m) {
    rows.push({ handle, status: "no such member" });
    continue;
  }
  const s = sessions.get(m._id);
  const pi =
    typeof s?.payment_intent === "string"
      ? s.payment_intent
      : s?.payment_intent?.id;
  if (!pi) {
    rows.push({ handle, name: m.name, status: "no paid deposit found" });
    continue;
  }
  const intent = await stripe.paymentIntents.retrieve(pi, {
    expand: ["latest_charge"],
  });
  const charge = intent.latest_charge as Stripe.Charge | null;
  const refunded = charge?.amount_refunded ?? 0;
  if (refunded >= DEPOSIT_CENTS) {
    rows.push({
      handle,
      name: m.name,
      paymentIntent: pi,
      status: "already refunded",
    });
    continue;
  }
  if (refunded > 0) {
    rows.push({
      handle,
      name: m.name,
      paymentIntent: pi,
      status: `partly refunded (${refunded / 100}); skipped`,
    });
    continue;
  }
  if (!apply) {
    rows.push({
      handle,
      name: m.name,
      paymentIntent: pi,
      status: "would refund $1,000",
    });
    total += DEPOSIT_CENTS;
    continue;
  }
  try {
    const refund = await stripe.refunds.create(
      {
        payment_intent: pi,
        amount: DEPOSIT_CENTS,
        metadata: { program: "just-write-2026", handle },
      },
      { idempotencyKey: `just-write-deposit-refund-${pi}` },
    );
    rows.push({
      handle,
      name: m.name,
      paymentIntent: pi,
      status: refund.status ?? "created",
      refundId: refund.id,
    });
    total += DEPOSIT_CENTS;
  } catch (e) {
    rows.push({
      handle,
      name: m.name,
      paymentIntent: pi,
      status: `error: ${(e as Error).message}`,
    });
  }
}

console.table(
  rows.map(({ handle, name, paymentIntent, status }) => ({
    handle,
    name,
    paymentIntent,
    status,
  })),
);
console.log(
  `${apply ? "Refunded" : "Would refund"} $${(total / 100).toLocaleString()} to ${total / DEPOSIT_CENTS} writers.`,
);
if (apply) {
  const out = `refund-results-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  await writeFile(out, JSON.stringify(rows, null, 2));
  console.log(`Wrote ${out}`);
} else {
  console.log("Dry run. Nothing refunded.");
}
