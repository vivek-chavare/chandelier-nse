import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };

async function getUser(req: Request) {
  const auth = req.headers.get("Authorization");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!auth?.startsWith("Bearer ") || !url || !anon) throw new Error("Please sign in before logging a payment attempt.");
  const response = await fetch(url + "/auth/v1/user", { headers: { apikey: anon, Authorization: auth } });
  if (!response.ok) throw new Error("Your sign-in session is invalid or expired.");
  const user = await response.json();
  if (!user?.id || !user?.email) throw new Error("A valid signed-in account is required.");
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
    const body = await req.json();
    const orderId = body.order_id;
    const event = body.event;
    const allowed = ["checkout_opened", "failed", "checkout_closed", "verification_failed", "captured"];
    if (typeof orderId !== "string" || !/^order_[A-Za-z0-9]+$/.test(orderId) || !allowed.includes(event)) {
      return json({ error: "Invalid payment attempt details." }, 400);
    }

    const keyId = Deno.env.get("RAZORPAY_KEY_ID");
    const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SERVICE_ROLE_KEY");
    if (!keyId || !keySecret || !supabaseUrl || !serviceKey) {
      return json({ error: "Payment attempt logging is not configured." }, 500);
    }

    const razorpayAuth = { Authorization: "Basic " + btoa(keyId + ":" + keySecret) };
    const orderResponse = await fetch("https://api.razorpay.com/v1/orders/" + encodeURIComponent(orderId), { headers: razorpayAuth });
    const order = await orderResponse.json();
    const sameUser = order?.notes?.supabase_user_id === user.id ||
      String(order?.notes?.supabase_user_email || "").toLowerCase() === String(user.email || "").toLowerCase();
    if (!orderResponse.ok || order.id !== orderId || !sameUser || order.currency !== "INR" ||
        !Number.isInteger(order.amount) || order.amount < 100 || order.amount > 5000) {
      return json({ error: "Payment order could not be matched to your account." }, 403);
    }

    const paymentId = typeof body.payment_id === "string" && /^pay_[A-Za-z0-9]+$/.test(body.payment_id)
      ? body.payment_id : null;
    if (paymentId) {
      const paymentResponse = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), { headers: razorpayAuth });
      const payment = await paymentResponse.json();
      if (!paymentResponse.ok || payment.order_id !== orderId || payment.currency !== "INR" || payment.amount !== order.amount) {
        return json({ error: "Payment details could not be matched to this order." }, 403);
      }
      if (event === "failed" && payment.status !== "failed") {
        return json({ error: "Razorpay has not confirmed this payment as failed." }, 409);
      }
      if (event === "captured" && payment.status !== "captured") {
        return json({ error: "Razorpay has not confirmed this payment as captured." }, 409);
      }
    }

    const requestedStatus = event === "failed" ? "failed" :
      event === "checkout_closed" ? "checkout_closed" :
      event === "verification_failed" ? "verification_failed" :
      event === "captured" ? "captured" : "checkout_opened";
    const existingResponse = await fetch(
      supabaseUrl + "/rest/v1/payment_attempts?select=status,razorpay_payment_id&razorpay_order_id=eq." + encodeURIComponent(orderId),
      { headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey } }
    );
    const existingRows = existingResponse.ok ? await existingResponse.json() : [];
    const existing = existingRows[0];
    const priority: Record<string, number> = {
      checkout_opened: 0, checkout_closed: 1, verification_failed: 2, failed: 3, captured: 4
    };
    const status = existing && priority[existing.status] > priority[requestedStatus]
      ? existing.status : requestedStatus;
    const record = {
      user_id: user.id,
      user_email: user.email,
      amount_paise: order.amount,
      currency: "INR",
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId || existing?.razorpay_payment_id || null,
      status,
      error_code: typeof body.error_code === "string" ? body.error_code.slice(0, 120) : null,
      error_description: typeof body.error_description === "string" ? body.error_description.slice(0, 1000) : null,
      error_reason: typeof body.error_reason === "string" ? body.error_reason.slice(0, 500) : null,
      updated_at: new Date().toISOString()
    };
    const save = await fetch(supabaseUrl + "/rest/v1/payment_attempts?on_conflict=razorpay_order_id", {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify(record)
    });
    if (!save.ok) {
      console.error("Payment attempt insert/update failed", await save.text());
      return json({ error: "Could not save payment attempt." }, 500);
    }
    return json({ logged: true, status });
  } catch (error) {
    return json({ error: error.message || "Unable to log payment attempt." }, 400);
  }
});
