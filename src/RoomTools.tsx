import { useRef, useState } from 'react'

import { validReplyText } from '../desktop/message-text.cts'
import { readTemplates, saveTemplates } from './roomTemplates.ts'
import { toolText, type ToolAccess } from './toolQueries.ts'

const messages: Record<string, string> = {
  noRoom: '未能核对当前选人或自定义房间。进入游戏后可复制文本，手动粘贴。',
  cooldown: '刚提交过一条消息，请至少间隔 10 秒。',
  submitted: '消息已提交，请在客户端查看。',
  unverified: '无法核实是否发出，请先查看聊天记录。不会自动重发。',
}

export function RoomTools({ access }: { access: ToolAccess }) {
  const { account, bridge } = access
  const [snapshot, setSnapshot] = useState(() => readTemplates(account))
  const [editing, setEditing] = useState<string>()
  const [draft, setDraft] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deleteButton = useRef<HTMLButtonElement>(null)
  function cancelDelete() {
    setDeleting(false)
    requestAnimationFrame(() => deleteButton.current?.focus())
  }
  const text = draft.trim()
  const valid = validReplyText(text)
  const templates = snapshot?.templates ?? []
  const index = editing ? templates.indexOf(editing) : -1

  function select(value?: string) {
    setDraft(value ?? '')
    setEditing(value)
    setDeleting(false)
    setNotice('')
  }
  function store(next: string[], selected?: string) {
    if (!snapshot) return
    const result = saveTemplates(account, snapshot, next)
    if (typeof result === 'string') return setNotice(result)
    setSnapshot(result)
    select(selected)
    setNotice(selected ? '本机模板已保存。' : '模板已删除。')
  }
  function move(offset: number) {
    const next = templates.slice()
    next.splice(index + offset, 0, ...next.splice(index, 1))
    store(next, editing)
  }
  async function submit(copy: boolean) {
    if (pending || !valid) return
    setPending(true)
    setNotice('')
    try {
      if (copy) {
        await navigator.clipboard.writeText(text)
        setNotice('已复制，可在游戏内手动粘贴。')
      } else {
        const result = await bridge.toolAction(account, 'room', text)
        setNotice(messages[result.state] ?? toolText(result.state))
      }
    } catch (reason) {
      console.warn(
        '房间消息操作未确认',
        reason instanceof Error ? reason.name : '未知错误',
      )
      setNotice(
        copy ? '无法访问剪贴板，请在输入框中手动复制。' : messages.unverified,
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="room-tools">
      <h2>快捷消息</h2>
      <p>模板以明文保存在本机，仅当前账号和大区可见。请勿填写个人信息。</p>
      <div className="room-layout">
        <div className="room-list" role="group" aria-label="消息模板">
          <button
            disabled={pending}
            aria-pressed={!editing}
            onClick={() => select()}
          >
            ＋ 新建消息
          </button>
          {templates.map((item, position) => (
            <button
              key={item}
              disabled={pending}
              aria-pressed={editing === item}
              onClick={() => select(item)}
            >
              <small>{position + 1}</small>
              {item}
            </button>
          ))}
          {!snapshot && (
            <small role="alert">模板不可读，已暂停保存以保护原数据。</small>
          )}
        </div>
        <div
          className="room-editor"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && deleting) cancelDelete()
          }}
        >
          <div className="line">
            <label htmlFor="room-text">消息内容</label>
            <small>{[...draft].length} / 120</small>
          </div>
          <input
            id="room-text"
            maxLength={120}
            autoComplete="off"
            disabled={pending || deleting}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value)
              setNotice('')
            }}
            placeholder="例如，我们先布置视野"
          />
          {draft && !valid && (
            <small role="alert">请用单行文字，不含链接、命令或敏感信息。</small>
          )}
          {deleting ? (
            <div className="tool-line">
              <span>删除选中的模板？</span>
              <button autoFocus onClick={cancelDelete}>
                取消
              </button>
              <button
                className="danger"
                onClick={() =>
                  store(templates.filter((item) => item !== editing))
                }
              >
                确认删除
              </button>
            </div>
          ) : (
            <div className="tool-line">
              <button
                disabled={!snapshot || pending || !valid || text === editing}
                onClick={() =>
                  store(
                    index < 0
                      ? [...templates, text]
                      : templates.map((item) =>
                          item === editing ? text : item,
                        ),
                    text,
                  )
                }
              >
                {editing ? '更新模板' : '保存模板'}
              </button>
              {editing && (
                <>
                  <button
                    disabled={pending || index <= 0 || draft !== editing}
                    onClick={() => move(-1)}
                  >
                    上移
                  </button>
                  <button
                    disabled={
                      pending ||
                      index === templates.length - 1 ||
                      draft !== editing
                    }
                    onClick={() => move(1)}
                  >
                    下移
                  </button>
                  <button
                    ref={deleteButton}
                    disabled={pending}
                    onClick={() => {
                      setDeleting(true)
                      setNotice('')
                    }}
                  >
                    删除模板
                  </button>
                </>
              )}
            </div>
          )}
          <div className="room-preview">
            <small>消息预览</small>
            <p>{valid ? text : '输入内容后在这里预览'}</p>
            <div className="tool-line">
              <button
                disabled={!valid || pending || deleting}
                onClick={() => void submit(true)}
              >
                复制文本
              </button>
              <button
                className="primary"
                disabled={!valid || pending || deleting}
                onClick={() => void submit(false)}
              >
                核对房间并发送
              </button>
            </div>
            <small>
              仅支持选人和自定义房间，发送前会再确认。游戏进行中请手动粘贴。
            </small>
          </div>
          <span role="status">{pending ? '正在处理…' : notice}</span>
        </div>
      </div>
    </div>
  )
}
