import { toolText, type ToolAccess } from './toolQueries.ts'
import { useToolRead } from './useTools.ts'

function choiceRange(min: number | null, max: number | null) {
  if (min === null && max === null) return '选择数量未提供'
  if (min === null) return '最多选 ' + max + ' 项'
  if (max === null) return '至少选 ' + min + ' 项'
  return '选择 ' + (min === max ? min : min + ' 至 ' + max) + ' 项'
}

export function RewardTools({ access }: { access: ToolAccess }) {
  const { result, reload } = useToolRead(() =>
    access.bridge.rewardChoices(access.account),
  )
  return (
    <>
      <div className="tool-line">
        <h2>待选奖励</h2>
        <small>选择和领取请在游戏客户端完成。</small>
        <button className="tool-push" disabled={!result} onClick={reload}>
          刷新奖励
        </button>
      </div>
      {result?.state !== 'ready' ? (
        <p role="status">{toolText(result?.state ?? 'loading')}</p>
      ) : result.groups.length === 0 ? (
        <p role="status">当前没有待选奖励</p>
      ) : (
        <div className="reward-groups">
          {result.groups.map((group, index) => (
            <article key={group.groupKey}>
              <div className="tool-line">
                <b>{group.name ?? '奖励组 ' + (index + 1)}</b>
                <small>{choiceRange(group.minChoices, group.maxChoices)}</small>
                {group.expiresAt !== null && (
                  <small className="tool-push">
                    {group.expired ? '任务已结束' : '任务结束时间'} ·{' '}
                    {new Date(group.expiresAt).toLocaleString('zh-CN')}
                  </small>
                )}
              </div>
              <ul>
                {group.options.map((option, slot) => (
                  <li key={option.optionKey}>
                    <span>{option.name ?? '选项 ' + (slot + 1)}</span>
                    <b>
                      {option.quantity == null
                        ? '数量未知'
                        : '× ' + option.quantity}
                    </b>
                    <small>
                      {option.selected
                        ? '已选'
                        : option.selectable === false
                          ? '不可选'
                          : option.selectable === true
                            ? '可选'
                            : option.selected === false
                              ? '未选'
                              : '状态未知'}
                    </small>
                  </li>
                ))}
              </ul>
              {!group.options.length && <p>大厅未提供选项明细</p>}
            </article>
          ))}
        </div>
      )}
    </>
  )
}
