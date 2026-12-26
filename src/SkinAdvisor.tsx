import { useMemo, useState } from 'react'

import type { SkinCollectionResult } from '../desktop/skin-collection.cts'
import { Portrait } from './MatchIcons.tsx'
import {
  collectionSummary,
  filterCollection,
  parseActivityPool,
  prepareCollection,
  recommendSkins,
  skinTags,
  type AdvisorChampion,
  type AdvisorSkin,
  type CollectionFilter,
  type CollectionSort,
  type PoolRow,
  type Tier,
} from './skinAdvisor.ts'
import { toolText, type ToolAccess } from './toolQueries.ts'
import { useToolRead } from './useTools.ts'
import './skin-advisor.css'

type SkinBridge = {
  skinCollection?: (
    account: string,
    refresh?: boolean,
  ) => Promise<SkinCollectionResult | { state: 'offline' }>
}

const statusLabels: Record<PoolRow['status'], string> = {
  owned: '已拥有',
  unowned: '未拥有',
  unknown: '归属待核对',
  ambiguous: '多个候选',
  unmatched: '未识别',
  duplicate: '重复',
}
const matchLabels = {
  exact: '完全匹配',
  normalized: '规范化匹配',
  champion: '英雄名匹配',
  fuzzy: '模糊匹配',
} as const
const tierText: Record<Tier, string> = {
  S: '强烈推荐',
  A: '值得考虑',
  C: '一般',
  D: '不太推荐',
}

function percent(value: number | null) {
  return value === null ? '—' : Math.round(value * 100) + '%'
}

function ChampionBadges({ champion }: { champion?: AdvisorChampion }) {
  if (!champion) return null
  const games = champion.recentGames
  const wins = champion.recentWins
  return (
    <span className="skin-badges">
      <span className="skin-badge">
        {champion.masteryLevel === null
          ? '熟练度未知'
          : '熟练 ' + champion.masteryLevel + ' 级 · ' + (champion.masteryPoints ?? 0).toLocaleString('zh-CN')}
      </span>
      <span className="skin-badge">
        {games === null
          ? '近期未知'
          : '近期 ' + games + ' 局' + (games && wins !== null ? ' · 胜率 ' + percent(wins / games) : '')}
      </span>
    </span>
  )
}

function CollectionView({
  skins,
  champions,
  recentGames,
}: {
  skins: AdvisorSkin[]
  champions: Map<number, AdvisorChampion>
  recentGames: number | null
}) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CollectionFilter>('all')
  const [rarity, setRarity] = useState('')
  const [sort, setSort] = useState<CollectionSort>('mastery')
  const summary = collectionSummary(skins)
  const visible = useMemo(
    () => filterCollection(skins, champions, { search, filter, rarity, sort }),
    [skins, champions, search, filter, rarity, sort],
  )
  return (
    <div className="skin-advisor-view">
      <div className="skin-kpis" aria-label="藏品统计">
        <div>
          <small>已拥有</small>
          <b>{summary.owned}</b>
        </div>
        <div>
          <small>总皮肤</small>
          <b>{summary.total}</b>
        </div>
        <div>
          <small>覆盖率</small>
          <b>{percent(summary.coverage)}</b>
        </div>
        <div>
          <small>限定 / 神话 / 至臻</small>
          <b>
            {summary.specialOwned} / {summary.special}
          </b>
        </div>
        <div>
          <small>未拥有</small>
          <b>{summary.unowned}</b>
        </div>
      </div>
      <div className="tool-line tool-filter skin-filters">
        <input
          type="search"
          aria-label="搜索皮肤或英雄"
          placeholder="搜索皮肤或英雄"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          aria-label="拥有状态筛选"
          value={filter}
          onChange={(event) => setFilter(event.target.value as CollectionFilter)}
        >
          <option value="all">全部状态</option>
          <option value="owned">已拥有</option>
          <option value="unowned">未拥有</option>
          <option value="special">限定 / 神话</option>
        </select>
        <select
          aria-label="稀有度筛选"
          value={rarity}
          onChange={(event) => setRarity(event.target.value)}
        >
          <option value="">全部稀有度</option>
          <option value="prestige">至臻</option>
          <option value="transcendent">超越</option>
          <option value="exalted">尊尚</option>
          <option value="ultimate">终极</option>
          <option value="mythic">神话</option>
          <option value="legendary">传说</option>
          <option value="epic">史诗</option>
          <option value="legacy">典藏</option>
        </select>
        <select
          aria-label="皮肤排序"
          value={sort}
          onChange={(event) => setSort(event.target.value as CollectionSort)}
        >
          <option value="mastery">按熟练度</option>
          <option value="recent">按近期对局</option>
          <option value="rarity">按稀有度</option>
          <option value="name">按名称</option>
        </select>
        <small className="tool-push" role="status">
          共 {visible.length} 款
          {recentGames === null ? ' · 本地战绩暂不可用' : ' · 近期样本 ' + recentGames + ' 局'}
        </small>
      </div>
      <div className="skin-table" role="table" aria-label="皮肤藏品列表">
        <div className="skin-row skin-head" role="row">
          <span role="columnheader">皮肤</span>
          <span role="columnheader">英雄</span>
          <span role="columnheader">状态</span>
          <span role="columnheader">标签</span>
          <span role="columnheader">熟练度 / 近期</span>
        </div>
        {visible.slice(0, 400).map((skin) => (
          <div className="skin-row" role="row" key={skin.skinId}>
            <span role="cell" className="skin-name" title={skin.name}>
              <Portrait id={skin.championId} />
              <strong>{skin.name}</strong>
            </span>
            <span role="cell">{skin.championName}</span>
            <span
              role="cell"
              className={skin.owned === true ? 'is-owned' : skin.owned === false ? 'is-unowned' : ''}
            >
              {skin.owned === true ? '已拥有' : skin.owned === false ? '未拥有' : '待核对'}
            </span>
            <span role="cell" className="skin-tags">
              {skinTags(skin).map((tag) => (
                <span className="skin-tag" key={tag}>
                  {tag}
                </span>
              ))}
            </span>
            <span role="cell">
              <ChampionBadges champion={champions.get(skin.championId)} />
            </span>
          </div>
        ))}
        {!visible.length && (
          <p>{skins.length ? '没有符合条件的皮肤。' : '暂无可确认的皮肤记录。'}</p>
        )}
      </div>
      {visible.length > 400 && <small>仅显示前 400 款，请用搜索缩小范围。</small>}
    </div>
  )
}

function PoolView({
  skins,
  champions,
  connected,
}: {
  skins: AdvisorSkin[]
  champions: Map<number, AdvisorChampion>
  connected: boolean
}) {
  const [text, setText] = useState('')
  const result = useMemo(() => parseActivityPool(text, skins), [text, skins])
  const rows = result.rows ?? []
  const recommendations = useMemo(() => {
    const unowned = rows.flatMap((row) =>
      row.status === 'unowned' && row.skin ? [row.skin] : [],
    )
    return recommendSkins(unowned, champions)
  }, [rows, champions])
  const tiers: Tier[] = ['S', 'A', 'C', 'D']
  return (
    <div className="skin-advisor-view skin-pool">
      <div className="skin-pool-input">
        <label htmlFor="skin-pool-text">粘贴活动皮肤清单</label>
        <p id="skin-pool-help">
          支持多行、编号、逗号、顿号、斜杠或表格复制的内容，可带英雄名和（限定）【至臻】等标记。只在本机比对，不会上传。
        </p>
        <textarea
          id="skin-pool-text"
          aria-describedby="skin-pool-help"
          spellCheck={false}
          placeholder={'1. 灵魂莲华 亚索\n2、至臻 K/DA 阿狸（限定）\n源计划：联合 易 / 玉剑传说 无极'}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <button disabled={!text} onClick={() => setText('')}>
          清空清单
        </button>
      </div>
      <div className="skin-pool-result">
        {!connected && (
          <p role="status">未连接大厅，暂时无法读取你的皮肤藏品；连接后即可比对是否拥有并给出推荐。</p>
        )}
        {result.error ? (
          <p role="alert">{result.error}</p>
        ) : result.summary ? (
          <div className="skin-kpis" aria-label="比对统计" role="status">
            <div>
              <small>已拥有</small>
              <b>{result.summary.owned}</b>
            </div>
            <div>
              <small>未拥有</small>
              <b>{result.summary.unowned}</b>
            </div>
            <div>
              <small>模糊匹配</small>
              <b>{result.summary.fuzzy}</b>
            </div>
            <div>
              <small>未识别</small>
              <b>{result.summary.unmatched + result.summary.ambiguous}</b>
            </div>
            <div>
              <small>重复</small>
              <b>{result.summary.duplicate}</b>
            </div>
          </div>
        ) : null}
        {!!rows.length && (
          <ul className="skin-pool-rows" aria-label="活动池比对结果">
            {rows.map((row, index) => (
              <li key={index} className={'pool-' + row.status}>
                <span className="pool-label">{row.label}</span>
                <span className="pool-target">
                  {row.skin
                    ? row.skin.name
                    : row.candidates.length
                      ? '候选：' + row.candidates.slice(0, 3).map((skin) => skin.name).join('、')
                      : '—'}
                </span>
                <span className="pool-status">{statusLabels[row.status]}</span>
                <small className="pool-match">
                  {row.status === 'duplicate'
                    ? '与「' + (row.duplicateOf ?? '') + '」重复'
                    : row.match
                      ? matchLabels[row.match]
                      : ''}
                </small>
              </li>
            ))}
          </ul>
        )}
        {!!recommendations.length && (
          <div className="skin-recommendations" aria-label="未拥有皮肤推荐">
            <h3>未拥有皮肤推荐</h3>
            {tiers.map((tier) => {
              const group = recommendations.filter((item) => item.tier === tier)
              if (!group.length) return null
              return (
                <section key={tier} className={'tier tier-' + tier} aria-label={tier + ' 级推荐'}>
                  <h4>
                    <span className="tier-badge">{tier}</span> {tierText[tier]} · {group.length}
                  </h4>
                  <ul>
                    {group.map((item) => (
                      <li key={item.skin.skinId}>
                        <Portrait id={item.skin.championId} />
                        <span className="skin-name">
                          <strong>{item.skin.name}</strong>
                          <small>{item.skin.championName}</small>
                        </span>
                        <span className="skin-tags">
                          {item.reasons.map((reason) => (
                            <span className="skin-tag" key={reason}>
                              {reason}
                            </span>
                          ))}
                        </span>
                        <ChampionBadges champion={item.champion ?? undefined} />
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
            <small>推荐综合英雄熟练度、本地近期对局与皮肤稀有度，仅供参考。</small>
          </div>
        )}
        {connected && !!rows.length && !recommendations.length && !result.error && (
          <p>活动池中没有可推荐的未拥有皮肤。</p>
        )}
      </div>
    </div>
  )
}

export function SkinAdvisor({
  access,
  connect,
}: {
  access?: ToolAccess
  connect: () => void
}) {
  const [view, setView] = useState<'collection' | 'pool'>('collection')
  const [refresh, setRefresh] = useState(false)
  const bridge = access?.bridge as (ToolAccess['bridge'] & SkinBridge) | undefined
  const { result, reload } = useToolRead<SkinCollectionResult | { state: 'offline' }>(
    () =>
      bridge?.skinCollection
        ? bridge.skinCollection(access!.account, refresh)
        : Promise.resolve({ state: 'unsupported' as const }),
    access ? access.account : '',
  )
  const ready = result?.state === 'ready' ? result : null
  const prepared = useMemo(() => (ready ? prepareCollection(ready) : null), [ready])
  const skins = prepared?.skins ?? []
  const champions = prepared?.champions ?? new Map<number, AdvisorChampion>()
  return (
    <div className="skin-advisor">
      <div className="tool-line">
        <h2>皮肤藏品</h2>
        <div className="collection-mode" role="group" aria-label="皮肤藏品视图">
          <button aria-pressed={view === 'collection'} onClick={() => setView('collection')}>
            藏品总览
          </button>
          <button aria-pressed={view === 'pool'} onClick={() => setView('pool')}>
            活动池比对与推荐
          </button>
        </div>
        {access && (
          <button
            className="tool-push"
            disabled={!result}
            onClick={() => {
              setRefresh(true)
              reload()
            }}
          >
            刷新藏品
          </button>
        )}
      </div>
      {!access ? (
        view === 'pool' ? (
          <PoolView skins={[]} champions={champions} connected={false} />
        ) : (
          <div className="tool-empty">
            <div>
              <h2>连接大厅后查看皮肤藏品</h2>
              <p>皮肤拥有情况、熟练度只从当前登录的客户端读取。未连接时仍可在「活动池比对与推荐」中整理清单。</p>
              <button className="primary" onClick={connect}>
                前往连接
              </button>
            </div>
          </div>
        )
      ) : !ready ? (
        <p role="status">{toolText(result?.state ?? 'loading')}</p>
      ) : (
        <>
          {(ready.mastery === 'unavailable' || ready.recent.state === 'unavailable' || ready.catalog === 'unavailable') && (
            <p className="skin-note" role="status">
              {[
                ready.catalog === 'unavailable' ? '稀有度资料暂不可用' : '',
                ready.mastery === 'unavailable' ? '熟练度暂不可用' : '',
                ready.recent.state === 'unavailable' ? '本地近期战绩暂不可用' : '',
              ]
                .filter(Boolean)
                .join(' · ')}
              ，相关推荐会按已知信息计算。
            </p>
          )}
          {view === 'collection' ? (
            <CollectionView
              skins={skins}
              champions={champions}
              recentGames={ready.recent.state === 'ready' ? ready.recent.games : null}
            />
          ) : (
            <PoolView skins={skins} champions={champions} connected />
          )}
        </>
      )}
    </div>
  )
}
