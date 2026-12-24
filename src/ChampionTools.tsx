import { useState } from 'react'

import { ChampionArt } from './ChampionArt.tsx'
import { heroes } from './champions.ts'
import { HeroList } from './HeroList.tsx'
import { toolText, type ToolAccess } from './toolQueries.ts'
import { useToolRead } from './useTools.ts'
import './champion-tools.css'

const roles: Record<string, string> = {
  fighter: '战士',
  tank: '坦克',
  mage: '法师',
  marksman: '射手',
  assassin: '刺客',
  support: '辅助',
}

function Ability({
  slot,
  skill,
}: {
  slot: string
  skill?: { name: string; description: string | null } | null
}) {
  return (
    <div className="ability">
      <span>{slot}</span>
      <div>
        <b>{skill?.name ?? '未提供'}</b>
        {skill && <p>{skill.description || '暂无技能说明'}</p>}
      </div>
    </div>
  )
}

export function ChampionTools({
  access,
  initial,
}: {
  access: ToolAccess
  initial?: number
}) {
  const [championId, select] = useState(
    initial && heroes[initial] ? initial : 103,
  )
  const { result, reload } = useToolRead(
    () => access.bridge.championInfo(access.account, championId),
    access.account + ':' + championId,
  )
  const detail =
    result?.state === 'ready' && result.championId === championId
      ? result
      : undefined
  return (
    <div className="champion-tools">
      <HeroList selected={championId} select={select} />
      <div className="champion-pane" key={championId}>
        <div className="champion-banner">
          <ChampionArt championId={championId} />
          <small>
            {detail?.roles
              .map((role) => roles[role.toLowerCase()])
              .join(' · ') || '英雄联盟'}
          </small>
          <h2>{detail?.name ?? heroes[championId]}</h2>
          {detail?.title && <strong>{detail.title}</strong>}
        </div>
        <div className="tool-line">
          <small>当前大厅提供的英雄资料</small>
          <button className="tool-push" disabled={!result} onClick={reload}>
            刷新资料
          </button>
        </div>
        {!detail ? (
          <p role="status">{toolText(result?.state ?? 'loading')}</p>
        ) : (
          <>
            {detail.description && <p>{detail.description}</p>}
            <h3>技能</h3>
            <Ability slot="被动" skill={detail.passive} />
            {['Q', 'W', 'E', 'R'].map((slot) => (
              <Ability
                key={slot}
                slot={slot}
                skill={detail.spells.find((spell) => spell.slot === slot)}
              />
            ))}
            <h3>皮肤图鉴</h3>
            <small>
              图鉴包含尚未拥有的皮肤。可用的背景请在「生涯背景」查看。
            </small>
            {!detail.skins.length ? (
              <p>大厅未提供皮肤列表</p>
            ) : (
              <ul>
                {detail.skins.map((skin) => (
                  <li key={skin.skinId}>{skin.name}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  )
}
