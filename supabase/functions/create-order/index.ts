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
serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const user = await getUser(req);
    const { amount } = await req.json();
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) return json({ error: "Contribution must be between ₹1 and ₹50." }, 400);
    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) return json({ error: "Payment service is not configured." }, 500);
    const response = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: { Authorization: "Basic " + btoa(keyId + ":" + keySecret), "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: amount * 100, currency: "INR",
        receipt: "chandelier_" + crypto.randomUUID().replaceAll("-", "").slice(0, 20),
        notes: { supabase_user_id: user.id, supabase_user_email: user.email }
      })
    });
    const order = await response.json();
    if (!response.ok) { console.error("Razorpay order error", order); return json({ error: "Razorpay could not create the order." }, 500); }
    return json({ order_id: order.id, amount: order.amount, currency: order.currency });
  } catch (error) { return json({ error: error.message || "Unable to create payment order." }, 401); }
});
