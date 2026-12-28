const DATA_URL = "./data/prices.json";
const $ = (id) => document.getElementById(id);
let marketData = null;

function money(n) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR",
    minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}
function showMessage(text) { $("message").textContent = text; }

async function loadData() {
  try {
    const response = await fetch(DATA_URL + "?v=" + Date.now(), { cache: "no-store" });
    if (!response.ok) throw new Error("Market data file is not published yet.");
    marketData = await response.json();
    const d = marketData.updated_at ? new Date(marketData.updated_at) : null;
    $("updated").textContent = d ? "Dataset last generated: " + d.toLocaleString("en-IN") : "";
    showMessage("Data loaded. Enter an NSE symbol to calculate its exit level.");
  } catch (err) {
    showMessage(err.message + " The automated data workflow must run successfully first.");
  }
}

function calculate(symbol) {
  if (!marketData) { showMessage("Market data is not available yet."); return; }
  const rows = marketData.stocks?.[symbol];
  if (!rows || rows.length < 23) {
    showMessage("No sufficient history found for " + symbol + ". Check the NSE symbol or try again after the data update.");
    $("result").classList.add("hidden");
    return;
  }

  // True Range uses the previous session close. ATR uses Wilder's smoothing.
  const bars = rows.slice().sort((a,b) => a.date.localeCompare(b.date));
  const tr = bars.map((b, i) => {
    if (i === 0) return b.high - b.low;
    const prevClose = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
  });

  // Seed ATR with the arithmetic mean of the first 22 true ranges, then Wilder smoothing.
  let atr = tr.slice(0, 22).reduce((a,b) => a+b, 0) / 22;
  for (let i = 22; i < tr.length; i++) atr = ((atr * 21) + tr[i]) / 22;

  const last = bars[bars.length - 1];
  const window = bars.slice(-22);
  const highestHigh = Math.max(...window.map(b => b.high));
  const exit = highestHigh - 3 * atr;
  const close = last.close;

  $("exit").textContent = money(exit);
  $("symbol-name").textContent = symbol + " · NSE";
  $("close").textContent = money(close);
  $("atr").textContent = money(atr);
  $("high").textContent = money(highestHigh);
  $("date").textContent = last.date;
  const below = close < exit;
  $("signal").textContent = below ? "EXIT TRIGGERED" : "ABOVE EXIT LEVEL";
  $("signal").className = "signal" + (below ? " below" : "");
  $("note").textContent = below
    ? "Latest close is below the calculated Chandelier Exit level. Review your position and execution plan."
    : "Latest close is above the calculated Chandelier Exit level.";
  $("result").classList.remove("hidden");
  showMessage("Calculation uses the latest session in the published NSE dataset.");
}

$("check").addEventListener("click", () => {
  const symbol = $("symbol").value.trim().toUpperCase().replace(/^NSE:/, "");
  if (!/^[A-Z0-9&_-]{1,30}$/.test(symbol)) { showMessage("Enter a valid NSE trading symbol."); return; }
  calculate(symbol);
});
$("symbol").addEventListener("keydown", e => { if (e.key === "Enter") $("check").click(); });
loadData();
