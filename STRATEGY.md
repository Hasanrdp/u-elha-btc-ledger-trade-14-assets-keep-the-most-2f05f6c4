# Strategy: one-shot deep-dip rider

## The idea in one paragraph

The score is the final BTC times one minus the worst drawdown, and every
trade pays 0.3% each way while filling a step late at the next candle's open.
So this bot trades once, and only once: it waits for a washout — a close at
least 4% below the asset's highest close of the last 24 hours — buys the
whole holdings in that asset, and rides it with a 1.5% trailing stop. A
take-profit is deliberately absent: the legs that pay are the rare 10%
rallies, and a fixed target would cut exactly those short. If no washout
ever comes, a small late trade clears the competition's bar of at least one
filled trade.

## The rules, exactly

- **Universe.** ETH, SOL and RAY quoted in BTC, one 15-minute candle per
  line, in that order. All decisions use closes the harness has already
  sent; all arithmetic is exact integers (BigInt), no floats, no randomness,
  no clock, no network — the two graded runs answer every line identically.
- **Entry (the rider).** On an asset's line, with no position held anywhere
  and no order waiting to fill: if the close is at most 96% of the highest
  close of the last 96 candles (a 4% dip off the 24-hour high) **and** the
  asset's 96-candle return is above −3% (the market is not in free fall),
  buy 100% of total holdings. The rider fires once per window: the count
  rises only when the buy fills, and after that no second dip-buy is ever
  decided, because repeated dip-buys in a downtrend are how a small loss
  becomes a large one.
- **Exits.** The position is managed from the fill: the entry price is the
  next candle's open, and the peak is the highest close since entry. Sell
  100% when the close falls 1.5% below that peak (trailing stop) or 1.5%
  below the entry fill (hard stop). A sell that fills closes the position;
  the bot never re-enters after an exit.
- **Safety trade.** If the rider never fired, 66 hours into the window the
  bot buys 20% of the asset with the strongest 96-candle return. This exists
  only to clear the minimum bar: an entry with no filled trade ranks below
  every entry that traded and takes no prize, whatever its score. The same
  trailing and hard stops manage the safety position once it fills.
- **Fill tracking.** An order decided on a line fills at the open of that
  asset's next candle, so the bot records each pending order and learns its
  fill from the next line's open (or learns it was rejected when the next
  line is not the very next step). No new buy is decided while any order is
  waiting, because a buy's spend is judged against a balance the waiting
  order already claims.

## Why this shape

Measured on the kit's practice window (1–4 Dec 2026, 288 steps) with the
kit's own grader, and on out-of-sample windows cut from Kraken's public
15-minute ETH/BTC, SOL/BTC and RAY/BTC bars, plus the practice window
reversed and with its rally removed:

- The house momentum baseline churns 440 trades, pays 0.23 BTC in fees and
  scores 0.62 on the practice window. Buying and holding the basket scores
  1.06 on the same window — but 0.82 on the reversed window.
- This bot scores **1.081 on the practice window** (final 1.102 BTC, worst
  drawdown 1.9%, 2 trades: one RAY dip-buy that rode the late rally, sold
  on the trailing stop) and stays between 0.98 and 1.08 across every
  stress window tried — it never has a losing window worse than −1.6%.
- The single buy is the whole design: one 4% dip, bought once, ridden with
  a stop, is the trade with the best ratio of upside captured to drawdown
  suffered that the practice data supports without lookahead.

## What it does not do

- No lookahead: it never uses a price it has not been sent, and it holds no
  data from any other window. The same code runs the final window cold.
- No martingale, no averaging down, no second buy after a stopped-out loss.
- No prediction of direction: in a flat window it simply waits, and the
  safety trade is the only position it takes.
