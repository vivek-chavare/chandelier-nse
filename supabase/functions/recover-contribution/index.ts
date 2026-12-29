import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const auth = req.headers.get("Authorization");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SERVICE_ROLE_KEY");
    const razorpayKeyId = Deno.env.get("RAZORPAY_KEY_ID");
    const razorpayKeySecret = Deno.env.get("RAZORPAY_KEY_SECRET");

    if (!auth?.startsWith("Bearer ") || !supabaseUrl || !anonKey || !serviceKey || !razorpayKeyId || !razorpayKeySecret) {
      return json({ error: "Recovery service is not configured or you are not signed in." }, 401);
    }

    const userResponse = await fetch(supabaseUrl + "/auth/v1/user", {
      headers: { apikey: anonKey, Authorization: auth }
    });
    if (!userResponse.ok) return json({ error: "Your session has expired. Please sign in again." }, 401);
    const user = await userResponse.json();
    if (!user?.id || !user?.email) return json({ error: "A verified account email is required." }, 401);

    const body = await req.json();
    const paymentId = body.payment_id;
    if (typeof paymentId !== "string" || !/^pay_[A-Za-z0-9]+$/.test(paymentId)) {
      return json({ error: "Enter a valid Razorpay Payment ID." }, 400);
    }

    const razorpayHeaders = { Authorization: "Basic " + btoa(razorpayKeyId + ":" + razorpayKeySecret) };
    const paymentResponse = await fetch("https://api.razorpay.com/v1/payments/" + encodeURIComponent(paymentId), {
      headers: razorpayHeaders
    });
    const payment = await paymentResponse.json();
    if (!paymentResponse.ok) return json({ error: "Razorpay could not find this payment in the configured account/mode." }, 404);
    if (payment.status !== "captured" || payment.currency !== "INR" ||
        !Number.isInteger(payment.amount) || payment.amount < 100 || payment.amount > 5000 || !payment.order_id) {
      return json({ error: "This payment is not captured or is outside the allowed contribution amount." }, 400);
    }

    const orderResponse = await fetch("https://api.razorpay.com/v1/orders/" + encodeURIComponent(payment.order_id), {
      headers: razorpayHeaders
    });
    const order = await orderResponse.json();
    if (!orderResponse.ok || order.id !== payment.order_id || order.currency !== "INR" ||
        order.amount !== payment.amount ||
        (order.notes?.supabase_user_id !== user.id &&
         String(order.notes?.supabase_user_email || "").toLowerCase() !== String(user.email || "").toLowerCase())) {
      return json({ error: "This payment does not match the signed-in account. Please sign in with the account used for the contribution." }, 403);
    }

    const record = {
      user_id: user.id,
      user_email: user.email,
      amount_paise: payment.amount,
      currency: "INR",
      razorpay_order_id: order.id,
      razorpay_payment_id: payment.id,
      status: "captured"
    };

    const saveResponse = await fetch(supabaseUrl + "/rest/v1/contributions?on_conflict=razorpay_payment_id", {
      method: "POST",
      headers: {
        apikey: serviceKey,
        Authorization: "Bearer " + serviceKey,
        "Content-Type": "application/json",
        Prefer: "resolution=ignore-duplicates,return=minimal"
      },
      body: JSON.stringify(record)
    });
    if (!saveResponse.ok) {
      console.error("Contribution recovery insert failed", await saveResponse.text());
      return json({ error: "Payment was verified, but the contribution record could not be saved. Please contact support with the payment ID." }, 500);
    }

    return json({ recovered: true, payment_id: payment.id, amount: payment.amount, currency: "INR" });
  } catch (error) {
    console.error("Contribution recovery failed", error);
    return json({ error: "Unable to recover this contribution right now." }, 500);
  }
});