import type { OperationQuestion } from './session-operations.cjs'

export function operationQuestion(input: OperationQuestion) {
  if (input.kind === 'preset') {
    const page = input.pageId
      ? '更新可编辑专页 RiftLens（编号 ' + input.pageId + '）并选中。'
      : '有空位时创建 RiftLens 专页并选中。'
    const actions = [
      input.runes ? page : '',
      input.spells ? '设置本局的 D / F 召唤师技能。' : '',
    ].filter(Boolean)
    return {
      message: '允许在本人锁定英雄后应用配置？',
      detail: [
        '按实际英雄、模式和分路匹配已保存的 ' + input.count + ' 条预设。',
        ...actions,
        (input.isCurrentDraft ? '仅当前选人有效' : '仅下一次选人有效') +
          '，30 分钟后过期。不会删除其他符文页。停止后已提交的变更需要手动恢复。',
      ].join('\n'),
    }
  }
  const details: string[] = []
  if (input.start) {
    const group =
      input.mode === 'solo'
        ? '单人房间'
        : '至少 ' + input.minimum + ' 人的组队房间'
    details.push(
      '仅在当前' +
        group +
        '，本人是房主且队列为 ' +
        input.queueId +
        ' 时，等待 ' +
        input.delay +
        ' 秒后开始匹配。',
    )
    details.push(
      input.waitForInvitees
        ? '等待受邀玩家回应后再匹配。'
        : '无需等待受邀玩家，房间满足人数要求即可匹配。',
    )
    if (input.estimated || input.timeout)
      details.push(
        '搜索超过' +
          (input.estimated ? '预计时长' : input.timeout + ' 秒') +
          '后尝试取消一次。无法核实取消归属时会停止，不再自动重排。',
      )
  }
  if (input.reconnect) details.push('检测到本人对局断线 10 秒后尝试重连一次。')
  details.push(
    '本次连接授权最长 2 小时。手动接管会停止后续操作，已提交的请求无法撤回。',
  )
  return {
    message: input.start ? '允许本次匹配操作？' : '允许本次断局重连？',
    detail: details.join('\n'),
  }
}
