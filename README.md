# Chandelier Exit – NSE

A free static website for calculating the long-side Chandelier Exit from NSE CM UDiFF daily bhavcopy data.

## Calculation
- ATR period: 22
- Multiplier: 3
- Long exit: highest high over the latest 22 sessions minus 3 × Wilder ATR(22)
- True Range: max(high-low, abs(high-previous close), abs(low-previous close))
- ATR seed: arithmetic mean of first 22 true ranges; subsequent values use Wilder smoothing.

## Publish for free
1. Create a GitHub account if you do not already have one.
2. Create a **public** repository named `chandelier-nse`.
3. Upload the contents of this folder to the repository root (including `.github`).
4. Open **Actions** → **Update NSE daily data** → **Run workflow** once. The first run downloads recent NSE bhavcopies to build history. It can take several minutes and may be limited by NSE archive availability/rate limits.
5. Open **Settings** → **Pages** → under Build and deployment choose **Deploy from a branch**, select `main` and `/ (root)`, then Save.
6. After Pages publishes, the site URL will be `https://YOUR-USERNAME.github.io/chandelier-nse/`.
7. Open that URL in iPhone Safari → Share → Add to Home Screen.

The scheduled GitHub Action runs at 18:30 IST on weekdays. If NSE has not published the bhavcopy yet, or its archive blocks automated access, the run may fail; check the Actions log and run it again later.

## Important limitations
- Uses NSE's publicly listed CM-UDiFF Common Bhavcopy Final archive format. NSE can change availability, headers, access rules or file format.
- The script currently imports EQ series only. Some securities have other series; this is deliberate for the initial version.
- This is a technical indicator, not a trading instruction. It does not account for corporate-action adjusted historical prices, brokerage, slippage, or execution prices.
- Confirm the latest session date shown before using the number. Never assume a failed data update means today's price was processed.
- GitHub Pages and Actions are subject to GitHub's free-plan limits and terms. A public repository means the source code and published daily price data are publicly visible.
