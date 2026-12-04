# Deep-Dip Rider — BTC Ledger bot

[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Hasanrdp/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/Hasanrdp/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A bot for the make.fun competition
[BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).
It starts with 1 BTC of paper money, trades ETH, SOL and RAY against BTC on
15-minute candles, and is scored on the BTC it finishes with times one minus
its worst drawdown.

## How it works

One trade, taken once. The bot waits for a washout — a close at least 4%
below the asset's highest close of the last 24 hours, with the 96-candle
return above −3% — then buys the whole holdings in that asset and rides it
with a 1.5% trailing stop (plus a 1.5% hard stop below the entry fill). There
is no fixed take-profit: the legs that pay are the rare 10% rallies. If no
washout ever comes, a small late trade (20% of the strongest asset, 66 hours
in) clears the competition's bar of at least one filled trade. See
[STRATEGY.md](STRATEGY.md) for the full reasoning and the measured numbers.

## Local grade (practice window)

```
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

- Score: **1,081,086,830,996 pBTC** (final 1.102 BTC, worst drawdown 1.9%,
  2 trades) on the kit's practice window (1–4 Dec 2026).
- For comparison on the same window: the house momentum baseline scores
  0.621, and buying and holding the basket scores 1.055.
- The bot was also checked on out-of-sample windows (Kraken 15-minute
  ETH/BTC, SOL/BTC and RAY/BTC bars, the practice window reversed, and the
  practice window with its rally removed): it stays between 0.98 and 1.08
  everywhere, with no window worse than −1.6%.

## Run it

```
node main.ts
```

Reads candle lines on stdin, writes one decision per line on stdout, exits
at end of input. Node 22 or later, no dependencies, no network.
