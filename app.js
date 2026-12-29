import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

const DATA_URL = "./data/prices.json";
const RAZORPAY_KEY_ID = "rzp_test_UHmOVo2jFFyhDc";
const $ = (id) => document.getElementById(id);
let marketData = null;
let supabase = null;
let currentUser = null;
let watchlistRows = [];
const INACTIVITY_LIMIT_MS = 5 * 60 * 1000;
let inactivityTimer = null;
let lastActivityAt = 0;
let lastPointerMoveAt = 0;

function money(n) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}
function showMessage(text) { $("message").textContent = text; }
function showAuthMessage(text, isError = false) {
  $("auth-message").textContent = text;
  $("auth-message").classList.toggle("error-text", isError);
}
function showWatchMessage(text, isError = false) {
  $("watchlist-message").textContent = text;
  $("watchlist-message").classList.toggle("error-text", isError);
}
function showContributeMessage(text, isError = false) {
  $("contribute-message").textContent = text;
  $("contribute-message").classList.toggle("error-text", isError);
}
function validSymbol(value) { return /^[A-Z0-9&_-]{1,30}$/.test(value); }
function normaliseSymbol(value) { return value.trim().toUpperCase().replace(/^NSE:/, ""); }

function initialiseSupabase() {
  if (SUPABASE_URL.startsWith("YOUR_") || SUPABASE_ANON_KEY.startsWith("YOUR_")) {
    showAuthMessage("Supabase setup is not connected yet. Add your project URL and public anon/publishable key to supabase-config.js.", true);
    $("auth-form").querySelectorAll("button,input").forEach(el => el.disabled = true);
    return;
  }
  // Keep authentication in this tab's session storage, not persistent local storage.
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: window.sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });
  supabase.auth.getSession().then(({ data, error }) => {
    if (error) showAuthMessage(error.message, true);
    setUser(data?.session?.user ?? null);
  });
  supabase.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
}

async function setUser(user) {
  const wasSignedIn = Boolean(currentUser);
  currentUser = user;
  if (user && !wasSignedIn) resetInactivityTimer();
  if (!user) stopInactivityTimer();
  const signedIn = Boolean(user);
  $("auth-state").textContent = signedIn ? "Signed in" : "Signed out";
  $("auth-state").classList.toggle("signed-in", signedIn);
  $("auth-form").classList.toggle("hidden", signedIn);
  $("account-details").classList.toggle("hidden", !signedIn);
  $("watchlist-panel").classList.toggle("hidden", !signedIn);
  $("account-heading").textContent = signedIn ? "Your account" : "Sign in to manage your watchlist";
  if (signedIn) {
    $("account-email").textContent = user.email || "Verified account";
    showAuthMessage("");
    await loadWatchlist();
  } else {
    $("account-email").textContent = "";
    watchlistRows = [];
    renderWatchlist();
  }
}

function stopInactivityTimer() {
  if (inactivityTimer !== null) {
    clearTimeout(inactivityTimer);
    inactivityTimer = null;
  }
}

async function expireInactiveSession() {
  if (!currentUser) return;
  stopInactivityTimer();
  await supabase.auth.signOut({ scope: "local" });
  showAuthMessage("You were signed out after 5 minutes of inactivity. Please sign in again.");
}

function scheduleInactivityCheck() {
  stopInactivityTimer();
  if (!currentUser) return;
  const remaining = Math.max(0, INACTIVITY_LIMIT_MS - (Date.now() - lastActivityAt));
  inactivityTimer = setTimeout(() => {
    if (Date.now() - lastActivityAt >= INACTIVITY_LIMIT_MS) {
      expireInactiveSession();
    } else {
      scheduleInactivityCheck();
    }
  }, remaining);
}

function resetInactivityTimer() {
  if (!currentUser) return;
  if (lastActivityAt && Date.now() - lastActivityAt >= INACTIVITY_LIMIT_MS) {
    expireInactiveSession();
    return;
  }
  lastActivityAt = Date.now();
  scheduleInactivityCheck();
}

function registerActivityTracking() {
  for (const eventName of ["pointerdown", "keydown", "scroll", "touchstart"]) {
    window.addEventListener(eventName, resetInactivityTimer, { passive: true });
  }
  window.addEventListener("pointermove", () => {
    const now = Date.now();
    if (now - lastPointerMoveAt > 1000) {
      lastPointerMoveAt = now;
      resetInactivityTimer();
    }
  }, { passive: true });
}

async function signUp() {
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email || password.length < 8) return showAuthMessage("Enter a valid email and a password of at least 8 characters.", true);
  const { error } = await supabase.auth.signUp({
    email, password,
    options: { emailRedirectTo: window.location.origin + window.location.pathname }
  });
  showAuthMessage(error ? error.message : "Account created. Check your inbox for the verification email, then sign in.", Boolean(error));
}

async function signIn() {
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email || !password) return showAuthMessage("Enter your email address and password.", true);
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  showAuthMessage(error ? error.message : "Signed in successfully.", Boolean(error));
}

async function signOut() {
  const { error } = await supabase.auth.signOut();
  showAuthMessage(error ? error.message : "You have signed out.", Boolean(error));
}

async function loadWatchlist() {
  if (!currentUser || !supabase) return;
  const { data, error } = await supabase.from("watchlist").select("id,symbol,created_at").order("symbol");
  if (error) return showWatchMessage("Could not load watchlist: " + error.message, true);
  watchlistRows = data || [];
  renderWatchlist();
}

function renderWatchlist() {
  const list = $("watchlist");
  list.replaceChildren();
  $("watchlist-count").textContent = `${watchlistRows.length} script${watchlistRows.length === 1 ? "" : "s"}`;
  if (!watchlistRows.length) {
    const li = document.createElement("li");
    li.className = "empty-list";
    li.textContent = "No scripts added yet.";
    list.append(li);
    return;
  }
  for (const row of watchlistRows) {
    const li = document.createElement("li");
    const result = calculateExit(row.symbol);
    const needsExit = Boolean(result && result.exit > result.close);
    li.classList.toggle("watch-exit", needsExit);

    const symbolGroup = document.createElement("div");
    symbolGroup.className = "watch-symbol-group";
    const name = document.createElement("strong");
    name.className = "watch-symbol-name";
    name.textContent = row.symbol;
    symbolGroup.append(name);
    if (needsExit) {
      const alert = document.createElement("span");
      alert.className = "watch-exit-badge";
      alert.textContent = "EXIT";
      alert.setAttribute("aria-label", "Exit signal: Chandelier Exit is above the last traded price");
      symbolGroup.append(alert);
    }

    const values = document.createElement("div");
    values.className = "watch-values";

    const lastPrice = document.createElement("div");
    lastPrice.className = "watch-value";
    const lastLabel = document.createElement("span");
    lastLabel.textContent = "Last Price";
    const lastAmount = document.createElement("strong");
    lastAmount.textContent = result ? money(result.close) : (marketData ? "Data unavailable" : "Loading…");
    lastPrice.append(lastLabel, lastAmount);

    const exitPrice = document.createElement("div");
    exitPrice.className = "watch-value";
    const exitLabel = document.createElement("span");
    exitLabel.textContent = "Chandelier Exit";
    const exitAmount = document.createElement("strong");
    exitAmount.textContent = result ? money(result.exit) : (marketData ? "Data unavailable" : "Loading…");
    exitPrice.append(exitLabel, exitAmount);
    values.append(lastPrice, exitPrice);

    if (result?.date) {
      const date = document.createElement("small");
      date.className = "watch-data-date";
      const parsedDate = new Date(result.date + "T00:00:00");
      date.textContent = "NSE data as of " + parsedDate.toLocaleDateString("en-IN");
      values.append(date);
    }

    const actions = document.createElement("div");
    actions.className = "watch-actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "small-button danger";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => removeSymbol(row.id));
    actions.append(remove);
    li.append(symbolGroup, values, actions);
    list.append(li);
  }
}

async function addSymbol() {
  if (!currentUser) return showWatchMessage("Sign in to manage your watchlist.", true);
  const symbol = normaliseSymbol($("watch-symbol").value);
  if (!validSymbol(symbol)) return showWatchMessage("Enter a valid NSE symbol.", true);
  const { error } = await supabase.from("watchlist").insert({ user_id: currentUser.id, symbol });
  if (error) {
    const message = error.code === "23505" ? `${symbol} is already in your watchlist.` : error.message;
    return showWatchMessage(message, true);
  }
  $("watch-symbol").value = "";
  showWatchMessage(`${symbol} added to your watchlist.`);
  await loadWatchlist();
}

async function removeSymbol(id) {
  const { error } = await supabase.from("watchlist").delete().eq("id", id);
  if (error) return showWatchMessage("Could not remove script: " + error.message, true);
  showWatchMessage("Script removed.");
  await loadWatchlist();
}

async function contribute() {
  if (!currentUser || !supabase) {
    return showContributeMessage("Please sign in before contributing.", true);
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (sessionError || !accessToken) {
    return showContributeMessage("Your session has expired. Please sign in again.", true);
  }
  const amount = Number($("contribute-amount").value);
  if (!Number.isInteger(amount) || amount < 1 || amount > 50) {
    return showContributeMessage("Please enter an amount between ₹1 and ₹50.", true);
  }
  if (!window.Razorpay) return showContributeMessage("Razorpay Checkout could not load. Please refresh and try again.", true);
  const button = $("contribute-button");
  button.disabled = true;
  showContributeMessage("Preparing secure checkout…");
  try {
    const headers = {
      "Content-Type": "application/json",
      "apikey": SUPABASE_ANON_KEY,
      "Authorization": "Bearer " + accessToken
    };
    const orderResponse = await fetch(SUPABASE_URL + "/functions/v1/create-order", {
      method: "POST", headers, body: JSON.stringify({ amount })
    });
    const order = await orderResponse.json();
    if (!orderResponse.ok) throw new Error(order.error || "Could not create payment order.");
    await logPaymentAttempt(order.order_id, "checkout_opened");
    const checkout = new window.Razorpay({
      key: RAZORPAY_KEY_ID,
      amount: order.amount,
      currency: order.currency,
      name: "Chandelier NSE",
      description: "Voluntary contribution",
      order_id: order.order_id,
      prefill: currentUser?.email ? { email: currentUser.email } : {},
      theme: { color: "#76a9fa" },
      handler: async function (response) {
        try {
          showContributeMessage("Verifying your payment securely…");
          const verifyResponse = await fetch(SUPABASE_URL + "/functions/v1/verify-payment", {
            method: "POST",
            headers,
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature
            })
          });
          const verification = await verifyResponse.json();
          if (!verifyResponse.ok || !verification.verified) {
            await logPaymentAttempt(response.razorpay_order_id, "verification_failed", {
              payment_id: response.razorpay_payment_id,
              error_description: verification.error || "Payment verification failed."
            });
            throw new Error(verification.error || "Payment verification failed. Please contact support with your payment ID.");
          }
          await logPaymentAttempt(response.razorpay_order_id, "captured", { payment_id: response.razorpay_payment_id });
          showContributeMessage("Thank you! Your contribution of ₹" + (verification.amount / 100).toFixed(2) + " was verified and recorded. Payment ID: " + response.razorpay_payment_id);
        } catch (error) {
          showContributeMessage(error.message, true);
        } finally {
          button.disabled = false;
        }
      },
      modal: {
        ondismiss: function () {
          logPaymentAttempt(order.order_id, "checkout_closed");
          showContributeMessage("Checkout closed. No payment confirmation was received.");
          button.disabled = false;
        }
      }
    });
    checkout.on("payment.failed", function (response) {
      const failure = response.error || {};
      logPaymentAttempt(order.order_id, "failed", {
        payment_id: failure.metadata?.payment_id,
        error_code: failure.code,
        error_description: failure.description,
        error_reason: failure.reason
      });
      showContributeMessage(failure.description || "Payment failed. Please try again.", true);
      button.disabled = false;
    });
    checkout.open();
  } catch (error) {
    showContributeMessage(error.message || "Unable to start payment. Please try again.", true);
    button.disabled = false;
  }
}

async function logPaymentAttempt(orderId, event, details = {}) {
  if (!currentUser || !supabase) return;
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch(SUPABASE_URL + "/functions/v1/log-payment-attempt", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + token
      },
      body: JSON.stringify({
        order_id: orderId,
        event,
        payment_id: details.payment_id || null,
        error_code: details.error_code || null,
        error_description: details.error_description || null,
        error_reason: details.error_reason || null
      })
    });
  } catch (error) {
    console.warn("Payment attempt logging was unavailable", error);
  }
}

async function recoverContribution() {
  if (!currentUser || !supabase) return showContributeMessage("Please sign in before recovering a contribution.", true);
  const paymentId = $("recover-payment-id").value.trim();
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) return showContributeMessage("Enter a valid Razorpay Payment ID starting with pay_.", true);
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData?.session?.access_token;
  if (sessionError || !accessToken) return showContributeMessage("Your session has expired. Please sign in again.", true);
  const button = $("recover-payment-button");
  button.disabled = true;
  showContributeMessage("Checking Razorpay and recovering your captured contribution…");
  try {
    const response = await fetch(SUPABASE_URL + "/functions/v1/recover-contribution", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": "Bearer " + accessToken
      },
      body: JSON.stringify({ payment_id: paymentId })
    });
    const result = await response.json();
    if (!response.ok || !result.recovered) throw new Error(result.error || "Could not recover this contribution.");
    showContributeMessage("Thank you! Your captured contribution of ₹" + (result.amount / 100).toFixed(2) + " has been recorded. Payment ID: " + result.payment_id);
    $("recover-payment-id").value = "";
  } catch (error) {
    showContributeMessage(error.message || "Unable to recover this contribution.", true);
  } finally {
    button.disabled = false;
  }
}

async function loadData() {
  try {
    const response = await fetch(DATA_URL + "?v=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error("Market data file is not published yet.");
    marketData = await response.json();
    const d = marketData.updated_at ? new Date(marketData.updated_at) : null;
    $("updated").textContent = d ? "Dataset last generated: " + d.toLocaleString("en-IN") : "";
    showMessage("Latest available NSE daily data loaded. Your watchlist exit levels are calculated automatically.");
    renderWatchlist();
  } catch (err) {
    showMessage(err.message + " The automated data workflow must run successfully first.");
  }
}

function calculateExit(symbol) {
  if (!marketData) return null;
  const rows = marketData.stocks?.[symbol];
  if (!rows || rows.length < 23) return null;
  const bars = rows.slice().sort((a,b) => a.date.localeCompare(b.date));
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const prevClose = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
  });
  let atr = tr.slice(0, 22).reduce((a,b) => a+b, 0) / 22;
  for (let i = 22; i < tr.length; i++) atr = ((atr * 21) + tr[i]) / 22;
  const last = bars[bars.length - 1];
  const highestHigh = Math.max(...bars.slice(-22).map(b => b.high));
  return { exit: highestHigh - 3 * atr, close: last.close, atr, highestHigh, date: last.date };
}

$("sign-in").addEventListener("click", signIn);
$("sign-up").addEventListener("click", signUp);
$("sign-out").addEventListener("click", signOut);
$("add-symbol").addEventListener("click", addSymbol);
$("watch-symbol").addEventListener("keydown", e => { if (e.key === "Enter") addSymbol(); });
$("contribute-button").addEventListener("click", contribute);
$("recover-payment-button").addEventListener("click", recoverContribution);
registerActivityTracking();
initialiseSupabase();
loadData();
