// Liquidity reward estimate for one TRUF.NETWORK market.
// The math follows sample_lp_rewards (034) and distribute_fees (033.prod).
// computeLpEstimate is pure so it can be tested on its own.
// Amounts are in collateral units; base units assume 6 decimals (USDC).
// The chain rounds to the nearest base unit with halves rounded up.

export const computeLpEstimate = (input) => {
  const toInt = (v) => Math.trunc(Number(v))
  const UNITS = 1000000n
  const bestBid = toInt(input.bestBid)
  const bestAsk = toInt(input.bestAsk)
  const result = {
    midpoint: null,
    distance: null,
    spread: null,
    eligibleMarket: false,
    reason: '',
    pairs: [],
    yesSellScore: 0,
    noSellScore: 0,
    participantScore: 0,
    sharePercent: 0,
    lpShare: 0,
    payout: 0,
  }

  // Fee split in base units: infra = round(F / 8), LP share = F - 2 * infra.
  const feeNum = Math.max(0, Number(input.totalFees) || 0)
  const F = BigInt(Math.round(feeNum * 1000000))
  const infra = (F + 4n) / 8n
  const L = F - 2n * infra
  result.lpShare = Number(L) / Number(UNITS)

  if (!(bestBid >= 1 && bestBid <= 99 && bestAsk >= 1 && bestAsk <= 99)) {
    result.reason = 'The market needs at least one YES bid and one YES ask, each from 1 to 99 cents.'
    return result
  }

  const mid = Math.floor((bestBid + bestAsk) / 2)
  const distance = Math.abs(mid - (100 - mid))
  result.midpoint = mid
  result.distance = distance
  if (distance < 30) result.spread = 5
  else if (distance < 60) result.spread = 4
  else if (distance < 80) result.spread = 3
  else {
    result.reason = 'The midpoint is too far from 50 cents. No one earns rewards in this sample.'
    return result
  }
  result.eligibleMarket = true
  const spread = result.spread

  // Orders on the same outcome at the same price are one row on chain, so
  // pairs with the same side and sell price are merged before the size check.
  // side "yes": sell YES at price, buy NO at 100 - price.
  // side "no":  sell NO at price, buy YES at 100 - price.
  const levels = new Map()
  for (const pair of input.pairs || []) {
    const side = pair.side === 'no' ? 'no' : 'yes'
    const sellPrice = toInt(pair.sellPrice)
    const key = `${side}-${sellPrice}`
    const level = levels.get(key) || { side, sellPrice, sellAmount: 0, buyAmount: 0 }
    level.sellAmount += Math.max(0, toInt(pair.sellAmount) || 0)
    level.buyAmount += Math.max(0, toInt(pair.buyAmount) || 0)
    levels.set(key, level)
  }

  // Scores are kept as integers scaled by spread squared.
  let yesUnits = 0
  let noUnits = 0
  for (const level of levels.values()) {
    const { side, sellPrice, sellAmount, buyAmount } = level
    const buyPrice = 100 - sellPrice
    const yesPrice = side === 'yes' ? sellPrice : buyPrice
    const noPrice = 100 - yesPrice
    const yesDist = Math.abs(mid - yesPrice)
    const noDist = Math.abs(100 - mid - noPrice)
    const yesLegOk = yesDist < spread
    const noLegOk = noDist < spread
    const sizesMatch = sellAmount > 0 && sellAmount === buyAmount
    const priceOk = sellPrice >= 1 && sellPrice <= 99
    const eligible = priceOk && sizesMatch && yesLegOk && noLegOk
    let scaled = 0
    if (eligible) {
      const dMin = Math.min(yesDist, noDist)
      scaled = sellAmount * (spread - dMin) * (spread - dMin)
    }
    if (side === 'yes') yesUnits += scaled
    else noUnits += scaled
    result.pairs.push({
      key: `${side}-${sellPrice}`,
      side,
      sellPrice,
      buyPrice,
      yesPrice,
      noPrice,
      sellAmount,
      buyAmount,
      yesLegOk,
      noLegOk,
      sizesMatch,
      eligible,
      score: scaled / (spread * spread),
    })
  }

  const S2 = spread * spread
  result.yesSellScore = yesUnits / S2
  result.noSellScore = noUnits / S2
  const U = Math.min(yesUnits, noUnits)
  result.participantScore = U / S2

  // reward_percent is stored with two decimals, halves rounded up.
  const others = Math.max(0, Number(input.otherScore) || 0)
  const T = U + others * S2
  const hundredths = T > 0 ? Math.floor((20000 * U + T) / (2 * T)) : 0
  result.sharePercent = hundredths / 100

  const qualified = Math.max(0, toInt(input.qualifiedSamples) || 0)
  const samples = Math.max(0, toInt(input.totalSamples) || 0)
  if (samples > 0 && qualified <= samples && hundredths > 0) {
    // LP_i = round(L * sum of percents / (100 * B)), sum = hundredths * Q / 100.
    const num = L * BigInt(hundredths) * BigInt(qualified)
    const den = 10000n * BigInt(samples)
    const units = (2n * num + den) / (2n * den)
    result.payout = Number(units) / Number(UNITS)
  }
  return result
}

export const LpCalculator = () => {
  const [bestBid, setBestBid] = useState(48)
  const [bestAsk, setBestAsk] = useState(52)
  const [pairs, setPairs] = useState([
    { id: 1, side: 'yes', sellPrice: 52, sellAmount: 100, buyAmount: 100 },
    { id: 2, side: 'no', sellPrice: 52, sellAmount: 100, buyAmount: 100 },
  ])
  const [otherScore, setOtherScore] = useState(36)
  const [qualifiedSamples, setQualifiedSamples] = useState(30)
  const [totalSamples, setTotalSamples] = useState(40)
  const [totalFees, setTotalFees] = useState(20)

  const r = computeLpEstimate({ bestBid, bestAsk, pairs, otherScore, qualifiedSamples, totalSamples, totalFees })

  const updatePair = (id, key, value) =>
    setPairs(pairs.map((p) => (p.id === id ? { ...p, [key]: value } : p)))
  const addPair = (side) =>
    setPairs([...pairs, { id: Date.now(), side, sellPrice: 50, sellAmount: 100, buyAmount: 100 }])
  const removePair = (id) => setPairs(pairs.filter((p) => p.id !== id))

  const box = 'border border-zinc-200 dark:border-zinc-700 rounded-lg p-4 my-3'
  const field = 'w-24 px-2 py-1 rounded border border-zinc-300 dark:border-zinc-600 bg-transparent'
  const fmt = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '-')
  const yesNo = (ok) => (ok ? 'yes' : 'no')

  const num = (label, value, set, step = 1) => (
    <label className="flex items-center justify-between gap-3 my-1">
      <span>{label}</span>
      <input className={field} type="number" step={step} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  )

  return (
    <div className="not-prose text-sm">
      <div className={box}>
        <p className="font-semibold mb-2">Order book</p>
        {num('Best YES bid (cents)', bestBid, setBestBid)}
        {num('Lowest YES ask (cents)', bestAsk, setBestAsk)}
      </div>

      <div className={box}>
        <p className="font-semibold mb-2">Your pairs</p>
        {pairs.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 my-2">
            <select
              className="px-2 py-1 rounded border border-zinc-300 dark:border-zinc-600 bg-transparent"
              value={p.side}
              onChange={(e) => updatePair(p.id, 'side', e.target.value)}
            >
              <option value="yes">Sell YES, buy NO</option>
              <option value="no">Sell NO, buy YES</option>
            </select>
            <span>sell price</span>
            <input className={field} type="number" value={p.sellPrice} onChange={(e) => updatePair(p.id, 'sellPrice', e.target.value)} />
            <span>sell size</span>
            <input className={field} type="number" value={p.sellAmount} onChange={(e) => updatePair(p.id, 'sellAmount', e.target.value)} />
            <span>buy size</span>
            <input className={field} type="number" value={p.buyAmount} onChange={(e) => updatePair(p.id, 'buyAmount', e.target.value)} />
            <button className="underline" onClick={() => removePair(p.id)}>Remove</button>
          </div>
        ))}
        <div className="flex gap-4 mt-2">
          <button className="underline" onClick={() => addPair('yes')}>Add a sell YES pair</button>
          <button className="underline" onClick={() => addPair('no')}>Add a sell NO pair</button>
        </div>
        <p className="mt-2 opacity-80">The buy leg is priced at 100 minus the sell price, on the other outcome. Pairs with the same type and sell price are one price level on chain, so the result adds them together.</p>
      </div>

      <div className={box}>
        <p className="font-semibold mb-2">Market totals</p>
        {num("Other providers' total score per sample", otherScore, setOtherScore, 0.01)}
        {num('Samples you qualify in', qualifiedSamples, setQualifiedSamples)}
        {num('Samples anyone qualified in (B)', totalSamples, setTotalSamples)}
        {num('Total settlement fee (collateral units)', totalFees, setTotalFees, 0.01)}
      </div>

      <div className={box}>
        <p className="font-semibold mb-2">Result</p>
        <p>Midpoint: {r.midpoint === null ? '-' : `${r.midpoint} cents`}</p>
        <p>Distance: {r.distance === null ? '-' : r.distance}</p>
        <p>Spread: {r.spread === null ? 'not eligible' : `${r.spread} cents`}</p>
        {r.reason && <p className="mt-1">{r.reason}</p>}
        {r.eligibleMarket && (
          <table className="w-full my-2">
            <thead>
              <tr className="text-left">
                <th>Price level</th>
                <th>YES leg</th>
                <th>NO leg</th>
                <th>Sizes (sell / buy)</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {r.pairs.map((p) => (
                <tr key={p.key}>
                  <td>{p.side === 'yes' ? `Sell YES ${p.sellPrice}, buy NO ${p.buyPrice}` : `Sell NO ${p.sellPrice}, buy YES ${p.buyPrice}`}</td>
                  <td>{p.yesPrice} ({yesNo(p.yesLegOk)})</td>
                  <td>{p.noPrice} ({yesNo(p.noLegOk)})</td>
                  <td>{p.sellAmount} / {p.buyAmount} ({yesNo(p.sizesMatch)})</td>
                  <td>{fmt(p.score, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p>Sell YES side total: {fmt(r.yesSellScore, 4)}</p>
        <p>Sell NO side total: {fmt(r.noSellScore, 4)}</p>
        <p>Your score (the smaller side): {fmt(r.participantScore, 4)}</p>
        <p>Your reward percent per sample: {fmt(r.sharePercent)}%</p>
        <p>Liquidity providers' share of the fee: {fmt(r.lpShare, 6)}</p>
        <p className="font-semibold mt-1">Estimated payout: {fmt(r.payout, 6)}</p>
        <p className="mt-2 opacity-80">
          This is an estimate. It assumes your orders and everyone else's stay the same in every sample you count.
          The real payout uses the order book at each sampled block, and is rounded to the token's smallest unit.
        </p>
      </div>
    </div>
  )
}
