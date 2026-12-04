# Strategy: drawdown-aware trend bot

## Goal

Score = final BTC × (1 − worst drawdown). A trade must earn more than the
drawdown it risks, so this bot rides medium-term uptrends and cuts losers
fast instead of chasing every 15-minute wiggle.

## Signals (per asset: ETH, SOL, RAY, quoted in BTC, independently)

- **Trend:** fast EMA(8) vs slow EMA(16) of the BTC-quoted closes, plus
  4-candle momentum (close vs close 4 candles ago).
- **Enter:** fast EMA > slow EMA by 0.2% **and** momentum positive → buy
  **30%** of total holdings. Never all-in on a weak signal.
- **Add:** once per trend, if the trend strengthens (fast EMA > slow EMA by
  1%) → buy **20%** more.
- **Exit:** sell **100%** when the fast EMA falls back below the slow EMA,
  or when the close drops **3%** below the peak since entry (trailing
  stop). After an exit, wait 4 candles before re-entering the same asset.
- **Warm-up:** no trades until 18 closes per asset (EMA needs history).

## Why this shape

- The dev window (2026-12-01 → 2026-12-04) shows ETH/SOL/RAY trending up
  against BTC (+7–10%) with shallow pullbacks, so holding a confirmed
  uptrend beats flipping on every candle.
- The house momentum baseline trades 440 times on the dev window, pays the
  0.3% fee on every flip, and finishes at 0.788 BTC (score 0.621 BTC).
  This bot trades ~9 times on the same window.
- The 3% trailing stop and trend-reversal exit cap the drawdown, which the
  score multiplies directly: a 2% drawdown costs 2% of the score no matter
  how high the final BTC is.

## Dev-window result (official scorer, `grade-local --driver process`)

- This bot: final **1.060 BTC**, worst drawdown **1.78%**, score
  **1.041 BTC**, **9 trades**.
- Momentum baseline: final 0.788 BTC, drawdown 21.20%, score 0.621 BTC,
  440 trades.
- Hold baseline: final 1.000 BTC, drawdown 0%, score 1.000 BTC, 0 trades
  (ranks below every entry that traded).

## Implementation notes

- One file, `main.ts`, no imports, no network, no randomness, no clock —
  fully deterministic, so the two grading runs agree.
- An order decided on a line fills at the next candle's open only if the
  asset's next line closes exactly 15 minutes later; otherwise it was
  rejected and the position is unchanged. The bot tracks this per asset.
- Prices are compared as floats (pBTC values here are far below 2^53);
  only ratios drive decisions.
