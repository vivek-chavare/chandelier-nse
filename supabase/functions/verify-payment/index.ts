import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };

async function getUser(req: Request) {
  const auth = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!auth?.startsWith("Bearer ") || !url || !anon) throw new Error("Please sign in before contributing.");
  const response = await fetch(url + "/auth/v1/user", { headers: { apikey: anon, Authorization: auth } });
  if (!response.ok) throw new Error("Your sign-in session is invalid or expired. Please sign in again.");
  const user = await response.json();
  if (!user?.id || !user?.email) throw new Error("A verified account email is required.");
  return user;
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await getUser(req);
    const body = await req.json();
    const orderId = body.razorpay_order_id, paymentId = body.razorpay_payment_id, signature = body.razorpay_signature;
    if (![orderId, paymentId, signature].every(v => typeof v === "string" && v.length > 0)) return json({ error: "Missing payment verification fields." }, 400);
    const keyId = Deno.env.get("RAZORPAY_KEY_ID"), keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!keyId || !keySecret || !supabaseUrl || !serviceKey) return json({ error: "Payment recording service is not configured." }, 500);

    const cryptoKey = await crypto.subtle.importKey("raw", new TextEncoder().encode(keySecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(orderId + "|" + paymentId)));
    const expected = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
    if (!constantTimeEqual(expected, signature)) return json({ error: "Payment signature did not match." }, 400);

    const razorpayAuth = { Authorization: "Basic " + btoa(keyId + ":" + keySecret) };
    const [pRes, oRes] = await Promise.all([
      fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), { headers: razorpayAuth }),
      fetch("https://api.razorpay.com/v1/orders/" + encodeURIComponent(orderId), { headers: razorpayAuth })
    ]);
    const payment = await pRes.json(), order = await oRes.json();
    if (!pRes.ok || !oRes.ok || payment.order_id !== orderId || order.id !== orderId ||
        order.notes?.supabase_user_id !== user.id || payment.currency !== "INR" || order.currency !== "INR" ||
        !Number.isInteger(payment.amount) || payment.amount < 100 || payment.amount > 5000 ||
        payment.amount !== order.amount || payment.status !== "captured") {
      return json({ error: "Payment is not yet captured or could not be matched to your account. If money was debited, contact support with your payment ID." }, 400);
    }

    const record = { user_id: user.id, user_email: user.email, amount_paise: payment.amount, currency: "INR", razorpay_order_id: orderId, razorpay_payment_id: paymentId, status: "captured" };
    const save = await fetch(supabaseUrl + "/rest/v1/contributions?on_conflict=razorpay_payment_id", {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey, "Content-Type": "application/json", Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify(record)
    });
    if (!save.ok) { console.error("Contribution insert failed", await save.text()); return json({ error: "Payment was captured, but recording failed. Contact support with your payment ID." }, 500); }
    return json({ verified: true, payment_id: paymentId, amount: payment.amount, currency: "INR" });
  } catch (error) { return json({ error: error.message || "Unable to verify payment." }, 401); }
});
