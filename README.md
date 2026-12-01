# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gdgeges/token-radar-entry/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gdgeges/token-radar-entry/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)


A radar for token launches that have not happened yet. It reads one sealed DefiLlama
snapshot (758 protocols, fetched 2026-11-14), finds every protocol that records no token
and is not a wrapped, staked, bridged or exchange product of one that trades — the
40-name, $50M-floor watchlist plus every smaller pre-token protocol down to the snapshot's
$5M edge, 198 in all — and ranks them by what their launch would be worth.

## The model

Implied value follows only from the snapshot's own figures:

    implied = TVL × category multiple × growth multiplier × seasoning multiplier

- **Category multiple** — the median market-cap / TVL ratio of the snapshot's own live
  protocols in the same category, shrunk toward the all-market median (×0.20) when a
  category's live sample is small, clamped to [0.04, 1.50]. Lending prices at ×0.15
  because live lending tokens trade there; Dexs at ×0.28. No name is priced by hand.
- **Growth multiplier** — 1 + clamp(7-day TVL change, −50%, +80%) × 0.5. One week is
  the noisiest figure in the snapshot, so the band is tight on purpose: a single
  spike can add at most 40% to a price, one bad week can cost it at most 25%.
- **Seasoning multiplier** — 0.6 + 0.4 × min(days tracked without a token, 1095) / 1095.

Each row also carries a launch-readiness signal (size, seasoning, momentum, chain
breadth — display only, never priced in) and a six-step farm plan with concrete costs
and durations, written from the protocol's category playbook, its cheapest chain and
its size.

## Layout

- `main.ts` — the entry program (Node 22, standard library only). Reads
  `/input/snapshot.json`, writes `/output/board.json`, `/output/data.js`,
  `/output/dashboard/`, `/output/screenshots/` and `/output/dossier.json`.
- `lib/model.ts` — the pricing model, the farm-plan generator and the board builder.
- `vendor/makefun-board.ts` — the kit's dossier library, vendored unchanged.
- `dashboard/` — the static page (board, per-protocol detail view, filters). Renders
  with no network from `data.js`.
- `screenshots/` — the board, a detail view, and a filtered view.

## Run it

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>

The program is deterministic: the same snapshot writes the same bytes on every run.

## License

MIT — see `LICENSE`.
