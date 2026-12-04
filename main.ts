// Drawdown-aware trend bot for BTC Ledger (btc-ledger/v1).
//
// Idea: the score is final BTC x (1 - worst drawdown), so a trade must earn
// more than the drawdown it risks. The dev window shows ETH/SOL/RAY trending
// up against BTC with shallow pullbacks, so the bot rides medium-term
// uptrends and cuts losers fast instead of chasing every 15-minute wiggle
// (the house momentum baseline trades 440 times on the dev window and
// finishes at 0.788 BTC).
//
// Per asset, independently:
//   - fast EMA(8) vs slow EMA(16) of the BTC-quoted closes, plus 4-candle
//     momentum, decide the trend. Enter with 30% of total holdings when the
//     fast EMA is >0.2% above the slow EMA and momentum is positive.
//   - Add 20% once per trend if the trend strengthens (fast > slow by 1%).
//   - Exit 100% when the fast EMA falls back below the slow EMA, or when the
//     close drops 3% below the peak since entry (trailing stop). After an
//     exit, wait 4 candles before re-entering the same asset.
//   - Never all-in on a weak signal: entries are 30%, adds 20%, and at most
//     one position per asset.
//
// Bookkeeping mirrors the replay: an order decided on a line fills at the
// next candle's open only if the asset's next line closes exactly 15 minutes
// later; otherwise it was rejected and the position is unchanged. Prices are
// compared as floats (pBTC values here are far below 2^53, ratios are what
// matter). Deterministic: no randomness, no network, no clock. One line in,
// one line out, in lockstep; unparseable lines are answered hold.

const STEP_MS = 15 * 60_000;
const FAST = 8;
const SLOW = 16;
const ENTRY_GAP = 0.002; // fast EMA must exceed slow EMA by 0.2% to enter
const ADD_GAP = 0.01; // fast EMA must exceed slow EMA by 1% to add on
const TRAIL = 0.03; // exit when 3% below the peak since entry
const MOM_N = 4; // momentum lookback in candles
const BUY_PCT = 30;
const ADD_PCT = 20;
const SELL_PCT = 100;
const COOLDOWN = 4; // candles to wait after an exit before re-entering
const HOLD = { action: 'hold' } as const;

interface AssetState {
  closes: number[];
  emaFast: number;
  emaSlow: number;
  held: boolean;
  pending: { side: 'buy' | 'sell'; t: number } | null;
  peakSinceEntry: number;
  added: boolean;
  cool: number;
}

const states = new Map<string, AssetState>();

function stateFor(asset: string): AssetState {
  let s = states.get(asset);
  if (s === undefined) {
    s = { closes: [], emaFast: 0, emaSlow: 0, held: false, pending: null, peakSinceEntry: 0, added: false, cool: 0 };
    states.set(asset, s);
  }
  return s;
}

function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const k = Number(close);
  if (!Number.isFinite(k) || k <= 0) return HOLD;
  const s = stateFor(asset as string);
  const tt = t as number;

  // Resolve the order decided on this asset's previous line: it filled at
  // this candle's open only when this is the very next step.
  if (s.pending !== null) {
    if (tt === s.pending.t + STEP_MS) {
      s.held = s.pending.side === 'buy';
      if (s.pending.side === 'buy') {
        s.peakSinceEntry = k;
        s.added = false;
      }
    }
    s.pending = null;
  }

  s.closes.push(k);
  const kf = 2 / (FAST + 1);
  const ks = 2 / (SLOW + 1);
  s.emaFast = s.closes.length === 1 ? k : k * kf + s.emaFast * (1 - kf);
  s.emaSlow = s.closes.length === 1 ? k : k * ks + s.emaSlow * (1 - ks);
  if (s.closes.length < SLOW + 2) return HOLD;
  if (s.cool > 0) s.cool -= 1;

  const mom = s.closes[s.closes.length - 1] / s.closes[s.closes.length - 1 - MOM_N] - 1;
  const gap = s.emaFast / s.emaSlow - 1;

  if (s.held) {
    if (k > s.peakSinceEntry) s.peakSinceEntry = k;
    // Cut losers: trend reversal or 3% trailing stop.
    if (gap < -0.001 || k < s.peakSinceEntry * (1 - TRAIL)) {
      s.pending = { side: 'sell', t: tt };
      s.cool = COOLDOWN;
      return { action: 'sell', pct: SELL_PCT };
    }
    // Strengthen a winning trend once, with a partial add.
    if (!s.added && gap > ADD_GAP) {
      s.added = true;
      s.pending = { side: 'buy', t: tt };
      return { action: 'buy', pct: ADD_PCT };
    }
    return HOLD;
  }
  if (s.cool === 0 && gap > ENTRY_GAP && mom > 0) {
    s.pending = { side: 'buy', t: tt };
    return { action: 'buy', pct: BUY_PCT };
  }
  return HOLD;
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
