import { useState } from 'react'

import { ChampionTools } from './ChampionTools.tsx'
import { BackgroundTools, InventoryTools } from './CollectionTools.tsx'
import { FriendTools } from './FriendTools.tsx'
import { ReplayTools } from './ReplayTools.tsx'
import { RoomTools } from './RoomTools.tsx'
import { PatchNotes } from './PatchNotes.tsx'
import { SkinAdvisor } from './SkinAdvisor.tsx'
import { TagDirectory } from './TagDirectory.tsx'
import type { Match } from './review.ts'
import { RiftArt } from './RiftArt.tsx'
import type { ToolAccess } from './toolQueries.ts'
import './toolkit.css'

const sections = {
  replays: '对局录像',
  friends: '好友近况',
  items: '战利品与奖励',
  backgrounds: '生涯背景',
  champions: '英雄图鉴',
  tags: '玩家标记',
  skins: '皮肤藏品',
  patches: '版本公告',
  messages: '快捷消息',
}
export function Toolkit({
  access,
  open,
  connect,
  matches,
  initial,
}: {
  access?: ToolAccess
  open: (key: string, name: string) => void
  connect: () => void
  matches: Match[]
  initial?: string
}) {
  const [tab, setTab] = useState('replays')
  return (
    <div className="toolkit wide">
      <div className="tool-heading">
        <h1>工具集</h1>
        {Object.entries(sections).map(([id, title]) => (
          <button key={id} aria-pressed={id === tab} onClick={() => setTab(id)}>
            {title}
          </button>
        ))}
      </div>
      <section>
        {tab === 'patches' ? (
          <PatchNotes />
        ) : tab === 'skins' ? (
          <SkinAdvisor
            key={access?.account ?? 'offline'}
            access={access}
            connect={connect}
          />
        ) : !access ? (
          <div className="tool-empty">
            <div>
              <h2>连接大厅后使用工具集</h2>
              <p>
                录像、好友和库存只从当前登录的客户端读取，导入的战绩不会用于查询。
              </p>
              <button className="primary" onClick={connect}>
                前往连接
              </button>
            </div>
            <div aria-hidden="true">
              <RiftArt />
            </div>
          </div>
        ) : tab === 'messages' ? (
          <RoomTools key={access.account} access={access} />
        ) : tab === 'friends' ? (
          <FriendTools access={access} open={open} />
        ) : tab === 'items' ? (
          <InventoryTools access={access} />
        ) : tab === 'champions' ? (
          <ChampionTools access={access} initial={matches[0]?.championId} />
        ) : tab === 'backgrounds' ? (
          <BackgroundTools access={access} />
        ) : tab === 'tags' ? (
          <TagDirectory access={access} />
        ) : (
          <ReplayTools access={access} matches={matches} initial={initial} />
        )}
      </section>
    </div>
  )
}
