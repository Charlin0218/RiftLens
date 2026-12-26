import { writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { extname } from 'node:path'

const labels = {
  auto: '自动连接',
  manual: '手动连接',
  folder: '目录连接',
  refresh: '刷新战绩',
  attempt: '连接尝试',
  picker: '选择目录',
  process: 'SDK 进程识别',
  ux: '当前会话大厅界面进程',
  elevation: 'Windows 提升状态对比',
  locate: '自动定位安装目录',
  modulePath: '进程路径查询',
  cimPath: 'Windows CIM 路径查询',
  imagePath: 'Windows 程序映像路径查询',
  layout: '起始目录类型',
  parent: '同安装根目录检查',
  directory: '检查游戏目录',
  file: '连接文件检查',
  sdkFile: 'SDK 目录识别',
  profile: '读取本人资料',
  history: '获取战绩',
  historySelf: '获取战绩（本人编号分页）',
  historyCurrent: '获取战绩（当前召唤师，无分页）',
  detail: '双方详情',
  verify: '再次核对身份',
  result: '本轮结果',
  finish: '最终结果',
  flow: '大厅阶段',
  action: '大厅操作',
  game: '本机对局',
  respawn: '复活倒计时',
  library: '本地档案',
  ai: 'AI 复盘',
  export: '导出日志',
  tags: '玩家标记',
} as const
type Stage = keyof typeof labels
const states = {
  begin: '开始',
  ok: '成功',
  ready: '已就绪',
  cancelled: '已取消',
  failed: '失败',
  partial: '只取得部分路径，继续核对',
  unknown: '未分类',
  offline: '未发现大厅进程',
  discovery: '未能核实大厅进程',
  clientAccess: '进程信息不可用',
  uxNone: '未检测到',
  uxOne: '仅一个',
  uxMany: '多个',
  levelSame: '大厅与 RiftLens 的提升状态相同',
  clientHigher: '仅大厅以提升权限运行',
  appHigher: '仅 RiftLens 以提升权限运行',
  levelUnknown: '无法判断提升状态',
  missingPath: '未获得程序目录',
  noSessionClient: '当前 Windows 会话未发现大厅',
  pathUnavailable: '当前会话有大厅进程，但无法取得程序路径',
  multiple: '多个客户端或安装目录',
  clientDir: 'LeagueClient 子目录',
  installDir: '安装目录候选',
  unconfirmed: '未确认同一安装，已跳过',
  folderInvalid: '未找到客户端程序',
  folderInactive: '未找到可用连接文件',
  zeroReported: '初次检查为 0 字节，正在复核',
  folderEmpty: '复核后连接文件仍为 0 字节',
  folderBusy: '连接文件被占用',
  folderLarge: '连接文件过大',
  folderFormat: 'SDK 无法识别文件格式',
  permission: '系统权限不足',
  connectError: '初始化异常',
  unreachable: '本机接口未响应',
  login: '尚未取得登录资料',
  badRequest: '大厅未接受请求',
  empty: '暂无战绩',
  invalid: '无可用记录',
  region: '无法核对大区',
  format: '不支持的数据格式',
  denied: '大厅拒绝请求',
  changed: '登录身份变化',
  limited: '请求受限',
  missing: '接口不可用',
  timeout: '超时',
  certificate: '证书校验失败',
  unavailable: '服务暂不可用',
  incomplete: '资料不完整',
  idle: '未启动',
} as const

const knownCodes = new Set([
  'EACCES',
  'EPERM',
  'EBUSY',
  'ENOENT',
  'ENOTDIR',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'ENOSPC',
  'EROFS',
  'EEXIST',
  'ABORT_ERR',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_HAS_EXPIRED',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_SQLITE_ERROR',
  'ERR_BAD_REQUEST',
  'ERR_BAD_RESPONSE',
])
// Never retain an exception, its message, or any arbitrary field from a request.
function safeDetails(reason: unknown) {
  const codes = new Set<string>()
  let cause = reason
  for (
    let index = 0;
    index < 6 && cause && typeof cause === 'object';
    index++
  ) {
    const error = cause as {
      message?: unknown
      code?: unknown
      errorCode?: unknown
      statusCode?: unknown
      cause?: unknown
    }
    for (const code of [error.code, error.errorCode]) {
      if (typeof code === 'string' && knownCodes.has(code)) codes.add(code)
    }
    if (
      typeof error.statusCode === 'number' &&
      Number.isInteger(error.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode < 600
    )
      codes.add('HTTP_' + error.statusCode)
    if (typeof error.message === 'string') {
      if (error.message.startsWith('Could not retrieve command line'))
        codes.add('PROCESS_QUERY_FAILED')
      if (error.message.startsWith('Process with PID '))
        codes.add('PROCESS_UNAVAILABLE')
      if (error.message.startsWith('Found process with PID '))
        codes.add('PROCESS_INFO_UNRECOGNIZED')
      if (error.message.startsWith('Lockfile does not have'))
        codes.add('FILE_SCHEMA_UNSUPPORTED')
      if (
        error.message.startsWith(
          'Could not retrieve port and password from lockfile',
        )
      )
        codes.add('FILE_FIELDS_INVALID')
    }
    cause = error.cause
  }
  return [...codes].join(' ')
}

export type Trace = (stage: Stage, state: string, reason?: unknown) => void
const limit = 200
export class Diagnostics {
  private readonly lines: string[] = []
  private sequence = 0
  private discarded = 0
  get size() {
    return this.lines.length
  }
  start(source: Stage): Trace {
    const id = ++this.sequence
    const start = performance.now()
    let attempt = 0
    return (stage, state, reason) => {
      if (!Object.hasOwn(labels, stage) || !Object.hasOwn(labels, source))
        return
      const code = Object.hasOwn(states, state)
        ? (state as keyof typeof states)
        : 'unknown'
      if (stage === 'attempt') attempt++
      const prefix =
        new Date().toISOString() +
        '  #' +
        id +
        ' ' +
        labels[source] +
        (attempt ? ' / 第' + attempt + '次' : '')
      const details = safeDetails(reason)
      const suffix =
        code + ' · ' + states[code] + (details ? '  ' + details : '')
      if (this.lines.length >= limit) {
        this.lines.shift()
        this.discarded++
      }
      this.lines.push(
        prefix +
          '  +' +
          Math.round(performance.now() - start) +
          'ms  ' +
          labels[stage] +
          '  ' +
          suffix,
      )
    }
  }
  failure(stage: Stage, state: string, reason?: unknown) {
    this.start(stage)(stage, state, reason)
  }
  report(version: string) {
    const build = /^\d+\.\d+\.\d+$/.test(version) ? version : 'unknown'
    const system = release().match(/^\d+(?:\.\d+){0,3}/)?.[0] ?? 'unknown'
    return [
      'RiftLens v' + build + '  错误与连接诊断',
      '系统 ' +
        process.platform +
        ' ' +
        system +
        ' ' +
        process.arch +
        '   Electron ' +
        (process.versions.electron ?? 'unknown'),
      '导出时间 ' + new Date().toISOString() + '  UTC',
      '本次运行最近 ' +
        this.lines.length +
        ' 条记录，已省略 ' +
        this.discarded +
        ' 条。按 # 编号分组，耗时从本组开始计算。',
      '仅记录预定义的阶段、结果与诊断码。无账号、目录路径、连接文件内容或网络请求正文。',
      '',
      ...this.lines,
      '',
    ].join('\r\n')
  }
}

export type ExportResult =
  'saved' | 'empty' | 'cancelled' | 'exists' | 'failed' | 'invalid'
export async function saveReport(
  log: Diagnostics,
  version: string,
  choose: () => Promise<string | undefined>,
): Promise<ExportResult> {
  if (!log.size) return 'empty'
  const report = log.report(version)
  try {
    const path = await choose()
    if (!path) return 'cancelled'
    if (extname(path).toLowerCase() !== '.txt') return 'invalid'
    await writeFile(path, '\uFEFF' + report, {
      encoding: 'utf8',
      flag: 'wx',
      mode: 0o600,
    })
    return 'saved'
  } catch (reason) {
    log.failure('export', 'failed', reason)
    return (reason as NodeJS.ErrnoException)?.code === 'EEXIST'
      ? 'exists'
      : 'failed'
  }
}
