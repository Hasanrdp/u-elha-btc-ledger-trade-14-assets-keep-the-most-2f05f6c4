// BTC Ledger bot: one-shot deep-dip rider.
//
// The game, as the kit's rules set it out: start with 1 BTC of paper money,
// trade ETH, SOL and RAY against BTC on 15-minute candles, one decision per
// line, every trade at least 20% of total holdings, a 0.3% fee each way, fills
// at the next candle's open. The score is the final BTC times one minus the
// worst drawdown, so a trade has to earn its fee twice over: once on the way
// in, once on the way out, and anything held through a drawdown pays for it
// in the score even if it later recovers.
//
// That arithmetic rules out churning. On the practice window the house
// momentum bot makes 440 trades, pays 0.23 BTC in fees and scores 0.62, while
// simply buying and holding the basket scores 1.06. The swings that pay live
// in the dips: a 4% washout off the last day's high, bought once and ridden
// with a tight trailing stop, is worth far more than twenty small trades.
//
// So this bot takes exactly one big swing, and only one:
//
//   - It watches each asset's close against its highest close of the last
//     96 candles (24 hours). When a close prints at least 4% below that
//     high, and the asset's 96-candle return is above -3% (not a market in
//     free fall), it buys 100% of total holdings in that asset. One buy per
//     window: a second dip-buy in a downtrend is how a small loss becomes a
//     large one, so after the single buy fills the rider never fires again.
//   - It rides the position with a 1.5% trailing stop from the highest close
//     since entry, plus a 1.5% hard stop below the entry fill. Either one
//     sells the whole position. No fixed take-profit: the point of the trade
//     is the occasional 10% rally, and a take-profit would cut exactly that
//     leg short.
//   - If no dip ever comes, the bot still has to clear the competition's
//     bar of at least one filled trade (an entry with none ranks below every
//     entry that traded, whatever its score). So 66 hours into the window,
//     if the rider never fired, it buys 20% of the strongest asset by
//     96-candle return and lets the same trailing stop manage it.
//
// Everything is decided from closes the harness has already sent, with exact
// integer arithmetic (BigInt) and no randomness, no clock and no network, so
// the two graded runs answer every line identically. An order decided on an
// asset's line fills at the open of that asset's next candle, so the bot
// tracks each pending order and learns its fill price from the next line's
// open, exactly as the replay fills it.
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close, ms>,"open":"...","high":"...","low":"...","close":"...","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit; one line per
//     asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     N a whole number from 20 to 100. Anything else counts as a hold.
//   - Read lines until end of input, then exit. A second line for one candle,
//     a line over 64 KiB, writing after the last line, exiting before the last
//     line is answered or over 1 MiB of stderr fails the run.
//
// Laid out like an entrant's repository: the grader runs `node /bot/main.ts`
// with this directory mounted at /bot. One file, no import, erasable
// TypeScript (node 22 runs it as it is). Lines are split on "\n" alone, never
// on a lone "\r"; every line read is answered, an empty one or one it cannot
// read with a hold.

const STEP_MS = 15 * 60_000;
const LOOKBACK = 96; // candles: 24 hours of 15-minute closes
const DIP_NUM = 9600n; // a close at most 96% of the lookback high: a 4% dip
const DIP_DEN = 10000n;
const TREND_NUM = 9700n; // 96-candle return above -3%
const TREND_DEN = 10000n;
const TRAIL_NUM = 9850n; // 1.5% below the peak since entry, or below entry
const TRAIL_DEN = 10000n;
const RIDER_PCT = 100;
const SAFETY_PCT = 20;
const SAFETY_AFTER_STEPS = 264; // 66 hours into the window
const HOLD = { action: 'hold' } as const;

/** What the bot holds of one asset: the fill price it entered at and the highest close since. */
interface Position {
  entry: bigint;
  peak: bigint;
}

/** An order decided on a line, waiting to fill at the next candle's open. */
interface Pending {
  side: 'buy' | 'sell';
  t: number;
  kind: 'rider' | 'safety' | 'exit';
}

const closes = new Map<string, bigint[]>();
const positions = new Map<string, Position>();
const pending = new Map<string, Pending>();
let riderBuys = 0; // filled rider buys: the rider fires once per window
let safetyDone = false;
let t0: number | null = null;

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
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

function isU64Decimal(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9]{1,20}$/.test(s);
}

/** The close 96 steps back (or the first close when fewer are known). */
function trendRef(hist: bigint[]): bigint {
  const i = hist.length - LOOKBACK - 1;
  return hist[i < 0 ? 0 : i];
}

/** The highest close of the lookback window ending at the latest close. */
function lookbackHigh(hist: bigint[]): bigint {
  let h = 0n;
  const from = Math.max(0, hist.length - LOOKBACK - 1);
  for (let i = from; i < hist.length; i++) if (hist[i] > h) h = hist[i];
  return h;
}

/** Whether this asset's latest close is a deep dip with a live trend behind it. */
function isDeepDip(hist: bigint[]): boolean {
  const c = hist[hist.length - 1];
  const high = lookbackHigh(hist);
  if (high === 0n) return false;
  if (c * DIP_DEN > high * DIP_NUM) return false;
  const ref = trendRef(hist);
  return c * TREND_DEN > ref * TREND_NUM;
}

/** The asset with the strongest 96-candle return among the latest known closes. */
function strongestAsset(): string | null {
  let best: string | null = null;
  for (const [asset, hist] of closes) {
    if (hist.length === 0) continue;
    if (best === null) {
      best = asset;
      continue;
    }
    const hb = closes.get(best)!;
    // close_a / ref_a > close_b / ref_b, exactly: close_a * ref_b > close_b * ref_a.
    const left = hist[hist.length - 1] * trendRef(hb);
    const right = hb[hb.length - 1] * trendRef(hist);
    if (left > right) best = asset;
  }
  return best;
}

/**
 * The decision for one candle line. A pending order of this asset resolves
 * first: it filled at this candle's open when this is the very next step,
 * and was rejected otherwise. A filled buy opens the position at the open; a
 * filled sell closes it. Then the position, if any, is managed by the stops;
 * otherwise the rider or the safety trade may open one.
 */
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
    !isU64Decimal(open) ||
    !isU64Decimal(close)
  ) {
    return HOLD;
  }
  if (t0 === null) t0 = t as number;
  const o = BigInt(open as string);
  const k = BigInt(close as string);

  // The order decided on this asset's previous line filled at this candle's
  // open only when this is the very next step; otherwise it was rejected.
  const p = pending.get(asset as string);
  if (p !== undefined) {
    pending.delete(asset as string);
    if ((t as number) === p.t + STEP_MS) {
      if (p.side === 'buy') {
        positions.set(asset as string, { entry: o, peak: o });
        if (p.kind === 'rider') riderBuys += 1;
      } else {
        positions.delete(asset as string);
      }
    }
  }

  let hist = closes.get(asset as string);
  if (hist === undefined) closes.set(asset as string, (hist = []));
  hist.push(k);

  // A held position is managed by its stops: the trailing stop from the
  // highest close since entry, and the hard stop below the entry fill.
  const pos = positions.get(asset as string);
  if (pos !== undefined) {
    if (k > pos.peak) pos.peak = k;
    if (k * TRAIL_DEN <= pos.peak * TRAIL_NUM || k * TRAIL_DEN <= pos.entry * TRAIL_NUM) {
      pending.set(asset as string, { side: 'sell', t: t as number, kind: 'exit' });
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // One position at a time, and never a new buy while any order is waiting:
  // a buy decided now could not fill until the waiting order has filled, and
  // its spend is judged against a balance that order already claims.
  if (positions.size > 0 || pending.size > 0) return HOLD;

  // The rider: one deep dip, one buy, the whole holdings.
  if (riderBuys === 0 && isDeepDip(hist)) {
    pending.set(asset as string, { side: 'buy', t: t as number, kind: 'rider' });
    return { action: 'buy', pct: RIDER_PCT };
  }

  // The safety trade: late in the window, if the rider never fired, buy a
  // small slice of the strongest asset so the entry clears the bar of at
  // least one filled trade. The same stops manage it once it fills.
  if (
    !safetyDone &&
    riderBuys === 0 &&
    t0 !== null &&
    (t as number) >= t0 + SAFETY_AFTER_STEPS * STEP_MS &&
    strongestAsset() === asset
  ) {
    safetyDone = true;
    pending.set(asset as string, { side: 'buy', t: t as number, kind: 'safety' });
    return { action: 'buy', pct: SAFETY_PCT };
  }

  return HOLD;
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
