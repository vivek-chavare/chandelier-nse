// Supabase Edge Function: verify-payment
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

    const body = await req.json();
    const orderId = body.razorpay_order_id;
    const paymentId = body.razorpay_payment_id;
    const signature = body.razorpay_signature;
    if (![orderId, paymentId, signature].every(v => typeof v === "string" && v.length > 0)) {
      return json({ error: "Missing payment verification fields." }, 400);
    }

    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    if (!keyId || !keySecret) return json({ error: "Payment service is not configured." }, 500);

    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw", encoder.encode(keySecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(orderId + "|" + paymentId)));
    const expected = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
    if (!constantTimeEqual(expected, signature)) {
      return json({ error: "Payment signature did not match." }, 400);
    }

    // Confirm the payment belongs to this order and is captured/authorized for no more than ₹50.
    const paymentResponse = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), {
      headers: { Authorization: "Basic " + btoa(keyId + ":" + keySecret) }
    });
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok || payment.order_id !== orderId ||
        payment.currency !== "INR" || !Number.isInteger(payment.amount) ||
        payment.amount < 100 || payment.amount > 5000 ||
        !["captured", "authorized"].includes(payment.status)) {
      return json({ error: "Payment details could not be confirmed." }, 400);
    }
    return json({ verified: true, payment_id: paymentId, amount: payment.amount, currency: payment.currency });
  } catch (error) {
    console.error("verify-payment error", error);
    return json({ error: "Unable to verify payment." }, 500);
  }
});

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}
