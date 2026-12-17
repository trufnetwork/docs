// Liquidity reward estimate for one TRUF.NETWORK market.
// The math follows sample_lp_rewards (034) and distribute_fees (033.prod).
// computeLpEstimate is pure so it can be tested on its own.

export const computeLpEstimate = (input) => {
  const toInt = (v) => Math.trunc(Number(v))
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

  // Each pair is a sell leg and a buy leg on opposite outcomes.
  // side "yes": sell YES at price, buy NO at 100 - price.
  // side "no":  sell NO at price, buy YES at 100 - price.
  for (const pair of input.pairs || []) {
    const sellAmount = toInt(pair.sellAmount)
    const buyAmount = toInt(pair.buyAmount)
    const sellPrice = toInt(pair.sellPrice)
    const buyPrice = 100 - sellPrice
    const yesPrice = pair.side === 'yes' ? sellPrice : buyPrice
    const noPrice = 100 - yesPrice
    const yesDist = Math.abs(mid - yesPrice)
    const noDist = Math.abs(100 - mid - noPrice)
    const yesLegOk = yesDist < spread
    const noLegOk = noDist < spread
    const sizesMatch = sellAmount > 0 && sellAmount === buyAmount
    const priceOk = sellPrice >= 1 && sellPrice <= 99
    const eligible = priceOk && sizesMatch && yesLegOk && noLegOk
    let score = 0
    if (eligible) {
      const dMin = Math.min(yesDist, noDist)
      score = sellAmount * Math.pow((spread - dMin) / spread, 2)
    }
    if (eligible && pair.side === 'yes') result.yesSellScore += score
    if (eligible && pair.side === 'no') result.noSellScore += score
    result.pairs.push({
      side: pair.side,
      sellPrice,
      buyPrice,
      yesPrice,
      noPrice,
      yesLegOk,
      noLegOk,
      sizesMatch,
      eligible,
      score,
    })
  }

  result.participantScore = Math.min(result.yesSellScore, result.noSellScore)
  const others = Math.max(0, Number(input.otherScore) || 0)
  const total = result.participantScore + others
  // reward_percent is stored with two decimals.
  result.sharePercent = total > 0 ? Math.round((result.participantScore / total) * 10000) / 100 : 0

  const fees = Math.max(0, Number(input.totalFees) || 0)
  const infra = Math.floor((fees * 125) / 1000 * 1e6) / 1e6
  result.lpShare = fees - 2 * infra

  const qualified = Math.max(0, toInt(input.qualifiedSamples))
  const samples = Math.max(0, toInt(input.totalSamples))
  if (samples > 0 && qualified <= samples) {
    result.payout = (result.lpShare * result.sharePercent * qualified) / (100 * samples)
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
        <p className="mt-2 opacity-80">The buy leg is priced at 100 minus the sell price, on the other outcome.</p>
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
                <th>Pair</th>
                <th>YES leg</th>
                <th>NO leg</th>
                <th>Sizes equal</th>
                <th>Score</th>
              </tr>
            </thead>
            <tbody>
              {r.pairs.map((p, i) => (
                <tr key={pairs[i].id}>
                  <td>{p.side === 'yes' ? `Sell YES ${p.sellPrice}, buy NO ${p.buyPrice}` : `Sell NO ${p.sellPrice}, buy YES ${p.buyPrice}`}</td>
                  <td>{p.yesPrice} ({yesNo(p.yesLegOk)})</td>
                  <td>{p.noPrice} ({yesNo(p.noLegOk)})</td>
                  <td>{yesNo(p.sizesMatch)}</td>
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
          The real payout uses the order book at each sampled block, and is rounded down to the token's smallest unit.
        </p>
      </div>
    </div>
  )
}
