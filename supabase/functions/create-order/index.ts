// Supabase Edge Function: create-order
// Required function secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET
import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const auth = req.headers.get("Authorization") || "";
    if (!auth.startsWith("Bearer ")) return json({ error: "Sign in required" }, 401);
    const userResponse = await fetch(supabaseUrl + "/auth/v1/user", {
      headers: { apikey: anonKey, Authorization: auth }
    });
    if (!userResponse.ok) return json({ error: "Sign in required" }, 401);

    const { amount } = await req.json();
    if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
      return json({ error: "Contribution must be between ₹1 and ₹50." }, 400);
    }
    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) return json({ error: "Payment service is not configured." }, 500);

    const paise = amount * 100;
    const receipt = "chandelier_" + crypto.randomUUID().replaceAll("-", "").slice(0, 20);
    const razorpayResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(keyId + ":" + keySecret),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ amount: paise, currency: "INR", receipt })
    });
    const order = await razorpayResponse.json();
    if (!razorpayResponse.ok) {
      console.error("Razorpay order creation failed", order);
      return json({ error: "Razorpay could not create the order." }, 500);
    }
    return json({ order_id: order.id, amount: order.amount, currency: order.currency }, 200);
  } catch (error) {
    console.error("create-order error", error);
    return json({ error: "Unable to create payment order." }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
