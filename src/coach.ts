import { baseline, summarize } from './analytics.ts'
import { type Match, review } from './review.ts'

export function buildReview(match: Match, matches: Match[]) {
  const history = baseline(match, matches)
  const summary = summarize(history)
  const averages = [
    {
      mean: history.length
        ? history.reduce((sum, row) => sum + row.deaths, 0) / history.length
        : null,
      unit: ' 次',
      count: history.length,
    },
    ...(match.killParticipation == null
      ? []
      : [
          {
            mean: summary.participation,
            unit: '%',
            count: history.filter((row) => row.killParticipation != null)
              .length,
          },
        ]),
    ...(match.cs == null
      ? []
      : [
          {
            mean: summary.farm,
            unit: '',
            count: history.filter((row) => row.cs != null).length,
          },
        ]),
  ]
  const cards = review(match).cards.map((card, index) => {
    const { mean, unit, count } = averages[index]
    const reference =
      mean == null
        ? '暂无可比数据'
        : count + ' 局均值 ' + mean.toFixed(1) + unit
    return { ...card, reference }
  })
  const facts = cards
    .map(
      (card, index) => index + ' ' + card.fact + '（' + card.reference + '）',
    )
    .join('，')
  return { cards, facts, history }
}
