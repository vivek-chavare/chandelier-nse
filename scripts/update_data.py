#!/usr/bin/env python3
"""Download recent official NSE UDiFF CM bhavcopies and publish compact OHLC JSON."""
import csv, datetime as dt, io, json, os, time, urllib.request, zipfile
from collections import defaultdict

BASE = "https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{date}_F_0000.csv.zip"
OUT = "data/prices.json"
LOOKBACK_DAYS = 260  # ~180 calendar trading sessions; enough ATR warm-up.

def download(day):
    stamp = day.strftime("%Y%m%d")
    url = BASE.format(date=stamp)
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; ChandelierExitResearch/1.0)",
        "Accept": "application/zip,*/*",
        "Referer": "https://www.nseindia.com/"
    })
    try:
        with urllib.request.urlopen(req, timeout=25) as response:
            payload = response.read()
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            csv_name = next(n for n in archive.namelist() if n.lower().endswith(".csv"))
            raw = archive.read(csv_name).decode("utf-8-sig")
        return raw
    except Exception as exc:
        print(f"Skip {stamp}: {exc}")
        return None

def pick(row, *names):
    for name in names:
        if name in row and row[name] not in ("", None):
            return row[name]
    return None

def main():
    today = dt.date.today()
    start = today - dt.timedelta(days=LOOKBACK_DAYS)
    stocks = defaultdict(list)
    successful = 0
    day = start
    while day <= today:
        if day.weekday() < 5:
            raw = download(day)
            if raw:
                reader = csv.DictReader(io.StringIO(raw))
                count = 0
                for row in reader:
                    symbol = pick(row, "TckrSymb", "SYMBOL")
                    instrument = pick(row, "SctySrs", "SERIES")
                    if not symbol or (instrument and instrument.strip() != "EQ"):
                        continue
                    try:
                        date_raw = pick(row, "TradDt", "TIMESTAMP")
                        date = str(date_raw)[:10]
                        if len(date) == 10 and date[4] == "-":
                            pass
                        else:
                            date = dt.datetime.strptime(str(date_raw), "%d-%b-%Y").date().isoformat()
                        item = {
                            "date": date,
                            "open": float(pick(row, "OpnPric", "OPEN")),
                            "high": float(pick(row, "HghPric", "HIGH")),
                            "low": float(pick(row, "LwPric", "LOW")),
                            "close": float(pick(row, "ClsPric", "CLOSE"))
                        }
                        stocks[symbol.strip().upper()].append(item)
                        count += 1
                    except (TypeError, ValueError):
                        continue
                if count:
                    successful += 1
                    print(f"{day}: imported {count} symbols")
            time.sleep(0.25)
        day += dt.timedelta(days=1)

    if successful < 30:
        raise RuntimeError(f"Only {successful} NSE sessions downloaded; refusing to publish incomplete data.")

    # Calculate the indicator once on the server. The website only needs three
    # values per symbol, rather than thousands of historical candles.
    compact = {}
    for symbol, rows in stocks.items():
        unique = {r["date"]: r for r in rows}
        bars = sorted(unique.values(), key=lambda r: r["date"])[-160:]
        if len(bars) < 23:
            continue

        true_ranges = []
        for i, bar in enumerate(bars):
            if i == 0:
                true_ranges.append(bar["high"] - bar["low"])
            else:
                previous_close = bars[i - 1]["close"]
                true_ranges.append(max(
                    bar["high"] - bar["low"],
                    abs(bar["high"] - previous_close),
                    abs(bar["low"] - previous_close)
                ))

        atr = sum(true_ranges[:22]) / 22
        for value in true_ranges[22:]:
            atr = ((atr * 21) + value) / 22

        latest = bars[-1]
        highest_high = max(bar["high"] for bar in bars[-22:])
        compact[symbol] = {
            "close": latest["close"],
            "exit": highest_high - (3 * atr),
            "date": latest["date"]
        }

    os.makedirs("data", exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump({
            "source": "NSE India CM-UDiFF Common Bhavcopy Final",
            "updated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
            "sessions_downloaded": successful,
            "stocks": compact
        }, f, separators=(",", ":"))
    print(f"Published pre-calculated values for {len(compact)} symbols from {successful} sessions to {OUT}")

if __name__ == "__main__":
    main()
