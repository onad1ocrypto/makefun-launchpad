# makefun-launchpad

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/onad1ocrypto/makefun-launchpad/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/onad1ocrypto/makefun-launchpad/reward.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Single-source (`dashboard/model.js`) token launch radar for DeFi protocols recording no token on DefiLlama. Accounts for all 758 snapshot protocols across four lanes, validates every valuation and peer survival-odds term on two held-out tests (10-fold CV + temporal older-to-newer split with noise control), routes each protocol via its cheapest supported chain, and pairs every row with a 5-step costed farm plan and net-per-hour verdict.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../token-radar-01-kit/input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=48svcr35&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
