import { useEffect, useRef, useState } from 'react'

import type { TrayState } from '../desktop/tray-host.cts'
import { readSettings, type Settings } from './automation.ts'
import {
  previousPreferences,
  maximumBytes,
  parsePreferences,
  preferenceFile,
  preferencesSummary,
} from './preferenceBackup.ts'
import type { SourceBridge } from './sources.ts'
import type { ReplyNotice } from '../desktop/reply-session.cts'
import type { useAutomation } from './useAutomation.ts'
import './settings-page.css'

type Props = {
  account?: string
  bridge?: SourceBridge
  automation: ReturnType<typeof useAutomation>
  open: (page: string) => void
}

function TraySettings({ bridge }: { bridge?: SourceBridge }) {
  const [tray, setTray] = useState<TrayState>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!bridge) return
    let current = true
    void bridge
      .manageTray('status')
      .then((status) => {
        if (current) setTray(status)
      })
      .catch((error) => {
        console.warn(
          '读取托盘偏好失败',
          error instanceof Error ? error.name : '未知错误',
        )
        if (current) setTray({ enabled: false, error: true })
      })
    return () => {
      current = false
    }
  }, [bridge])
  async function change() {
    if (!bridge || !tray || busy) return
    setBusy(true)
    try {
      setTray(await bridge.manageTray(!tray.enabled))
    } catch (error) {
      console.warn(
        '托盘操作失败',
        error instanceof Error ? error.name : '未知错误',
      )
      setTray({ ...tray, error: true })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section>
      <h2>窗口行为</h2>
      <div className="setting-row">
        <div>
          <b>关闭主窗时最小化到托盘</b>
          <p>
            {!bridge
              ? '桌面版支持系统托盘。'
              : tray?.enabled
                ? '关闭后大厅同步和已授权的任务会继续。从托盘菜单选择退出即可停止。'
                : '关闭主窗会退出应用，同时停止大厅任务。'}
          </p>
        </div>
        <button
          className="tray-toggle"
          type="button"
          role="switch"
          aria-label="关闭主窗时最小化到托盘"
          aria-checked={!!tray?.enabled}
          disabled={!tray || busy}
          onClick={change}
        >
          <span />
        </button>
      </div>
      {tray?.error && (
        <small role="alert">未能应用托盘设置，请检查本机存储或系统托盘。</small>
      )}
    </section>
  )
}

function ReplySettings({ bridge }: { bridge?: SourceBridge }) {
  const [text, setText] = useState('我现在离开，稍后回复')
  const [notice, setNotice] = useState<ReplyNotice>()
  const [busy, setBusy] = useState(false)
  useEffect(() => bridge?.onReplyNotice(setNotice), [bridge])
  const active = notice?.active === true
  async function change(input: { text: string } | null) {
    if (!bridge || busy) return
    setBusy(true)
    try {
      setNotice(await bridge.manageReply(input))
    } catch (error) {
      console.warn('离开回复操作失败', error instanceof Error ? error.name : '未知错误')
      setNotice({ state: 'unavailable', active: false, count: 0, expiresAt: null, revision: 0 })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section>
      <h2>好友离开回复</h2>
      <p>仅当前连接有效，需每次确认。不会读取或显示聊天正文。</p>
      <input
        aria-label="离开自动回复内容"
        value={text}
        maxLength={120}
        disabled={!bridge || active || busy}
        onChange={(event) => setText(event.target.value)}
      />
      <button
        className={active ? 'danger' : 'primary'}
        disabled={!bridge || busy || (!active && !text.trim())}
        onClick={() => void change(active ? null : { text })}
      >
        {active ? '停止离开回复' : '启用离开回复'}
      </button>
      <small role="status">
        {active ? '已启用 · 已回复 ' + (notice?.count ?? 0) + ' 位好友' : notice?.state === 'submitted' ? '已提交一条回复' : notice?.state === 'unverified' ? '回复结果未核实，请查看客户端' : '默认关闭'}
      </small>
    </section>
  )
}

function Backups({ automation }: { automation: Props['automation'] }) {
  const { settings, restore, actions, operations } = automation
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<{ label: string; settings: Settings }>()
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  const active =
    !!actions.plan ||
    actions.pending ||
    Object.values(operations.pending).some(Boolean) ||
    Object.values(operations.updates).some((value) => value?.active)
  function report(error: unknown, message: string) {
    console.warn(message, error instanceof Error ? error.name : '未知错误')
    setNote(error instanceof RangeError ? error.message : message)
  }
  function download() {
    try {
      const blob = new Blob([preferenceFile(settings)], {
        type: 'application/json',
      })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.download = 'RiftLens-settings-v1.json'
      link.href = url
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 30000)
      setNote('已请求导出，请在下载位置核对文件。')
    } catch (error) {
      report(error, '导出失败，请检查本机配置。')
    }
  }
  async function prepare(source: File | 'reset' | 'previous') {
    setLoading(true)
    setNote('')
    setDraft(undefined)
    try {
      if (source === 'reset')
        setDraft({ label: '恢复默认设置', settings: readSettings(null) })
      else if (source === 'previous') {
        const backup = previousPreferences(localStorage)
        if (!backup) throw new RangeError('还没有可还原的配置。')
        setDraft({ label: '还原上次配置', settings: parsePreferences(backup) })
      } else {
        if (source.size > maximumBytes)
          throw new RangeError('配置文件超过 2 MB。')
        setDraft({
          label: '导入配置',
          settings: parsePreferences(await source.text()),
        })
      }
    } catch (error) {
      report(error, '无法读取配置，原设置已保留。')
    } finally {
      setLoading(false)
    }
  }
  function apply() {
    if (!draft || active) return
    try {
      restore(draft.settings)
      setNote('配置已更新，未授权任何大厅操作。')
      setDraft(undefined)
    } catch (error) {
      report(
        error,
        draft.label + '失败，当前配置与备份均已保留，请检查本机存储。',
      )
    }
  }
  return (
    <section>
      <h2>自动化配置</h2>
      <b>{preferencesSummary(settings)}</b>
      <p>
        包括选禁顺序、锁定策略、英雄预设、演练选项和提醒。备份不包含账号、战绩、标记或操作授权。
      </p>
      <div className="preference-actions">
        <button onClick={download}>导出配置</button>
        <button
          disabled={active || loading}
          onClick={() => input.current?.click()}
        >
          导入配置
        </button>
        <input
          ref={input}
          type="file"
          aria-label="选择配置文件"
          accept=".json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void prepare(file)
          }}
        />
        <button
          disabled={active || loading}
          onClick={() => prepare('previous')}
        >
          还原上次配置
        </button>
        <button disabled={active || loading} onClick={() => prepare('reset')}>
          恢复默认设置
        </button>
      </div>
      {draft && (
        <div className="restore-preview">
          <b>
            {draft.label} · {preferencesSummary(draft.settings)}
          </b>
          <p>
            确认后会替换当前配置，并在本机保留一份替换前的备份。已开启的提醒将在连接大厅后生效。
          </p>
          <div className="preference-actions">
            <button onClick={() => setDraft(undefined)}>取消</button>
            <button className="primary" disabled={active} onClick={apply}>
              确认替换
            </button>
          </div>
        </div>
      )}
      {active && (
        <small>请先停止正在运行或等待确认的大厅操作，再替换配置。</small>
      )}
      {note && <small role="status">{note}</small>}
      {automation.error && <small role="alert">{automation.error}</small>}
    </section>
  )
}

export function SettingsPage({ account, bridge, automation, open }: Props) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function clear() {
    if (busy || !bridge || !account) return
    setBusy(true)
    try {
      const count = await bridge.clearPlayerTags(account)
      setMessage(
        count === null
          ? '未清除标记。'
          : '已清除 ' + count + ' 位玩家的标记和相遇记录。',
      )
    } catch (error) {
      console.warn(
        '清除标记失败',
        error instanceof Error ? error.name : '未知错误',
      )
      setMessage('清除失败，请检查本地存储。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="wide settings-page">
      <h1>设置</h1>
      <TraySettings bridge={bridge} />
      <ReplySettings bridge={bridge} />
      <Backups automation={automation} />
      <section>
        <h2>本地数据</h2>
        <div className="setting-row">
          <div>
            <b>玩家标记与相遇记录</b>
            <p>
              {account
                ? '只清除当前账号在本大区保存的标记、备注和相遇记录。'
                : '连接大厅后可管理当前账号的标记。'}
            </p>
          </div>
          <button
            disabled={!account || busy}
            className="danger"
            onClick={clear}
          >
            清除标记
          </button>
        </div>
        {message && <small role="status">{message}</small>}
        <div className="setting-row">
          <div>
            <b>个人战绩</b>
            <p>查看或删除手动保存的本机档案。</p>
          </div>
          <button onClick={() => open('本地档案')}>管理档案</button>
        </div>
        <div className="setting-row">
          <div>
            <b>连接诊断</b>
            <p>查看大厅同步状态，导出本次运行的脱敏错误日志。</p>
          </div>
          <button onClick={() => open('连接与同步')}>查看诊断</button>
        </div>
      </section>
    </div>
  )
}
