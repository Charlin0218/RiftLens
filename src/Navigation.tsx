import './navigation.css'

const pages = {
  战绩中心: 'M4 20V11H8V20ZM10 20V4H14V20ZM16 20V8H20V20Z',
  对局: 'm4 3 4 1 12 13-3 3L4 7Zm12 12-3 3m1-9 5-5 2-1-1 4-4 4m-7 3-5 5m1-5 5 5',
  玩家查询: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  数据总览: 'M11 3a9 9 0 1 0 10 10H11ZM15 3v6h6a8 8 0 0 0-6-6Z',
  自动化: 'M5 6h14v12H5zM12 6V2M2 10v4m20-4v4M9 10v2m6-2v2m-6 3h6M8 18v3m8-3v3',
  工具集:
    'M4 7h16a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1ZM8 7V4h8v3M3 12h18m-12-1v3m6-3v3',
  连接与同步:
    'M4 10a8 8 0 0 1 14-4l2 3m0-5v5h-5m5 5a8 8 0 0 1-14 4l-2-3m0 5v-5h5',
  本地档案: 'M3 4h18v5H3zM5 9v11h14V9m-10 4h6',
  设置: 'M4 6h8m4 0h4M4 12h2m4 0h10M4 18h9m4 0h3M12 4h4v4h-4zM6 10h4v4H6zM13 16h4v4h-4z',
}
/* Short labels keep the 64px narrow rail on one line per item. */
const shortNames: Record<string, string> = {
  战绩中心: '战绩',
  玩家查询: '玩家',
  数据总览: '总览',
  连接与同步: '连接',
  本地档案: '档案',
}

export function Navigation({
  current,
  busy,
  select,
  version,
}: {
  current: string
  busy: boolean
  select: (page: string) => void
  version: string
}) {
  return (
    <nav className="rail" aria-label="主导航">
      <div className="brand">
        <img src="./lens.svg" width="30" alt="" />
        <span>RiftLens</span>
      </div>
      {Object.entries(pages).map(([name, path], index) => (
        <button
          key={name}
          className={[
            name === '连接与同步' ? 'bottom-nav nav-section-start' : '',
            name === '自动化' ? 'nav-section-start' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          type="button"
          aria-label={name}
          title={name}
          disabled={busy}
          aria-current={current === name ? 'page' : undefined}
          aria-pressed={current === name}
          onKeyDown={(event) => {
            if (
              event.altKey ||
              event.ctrlKey ||
              event.metaKey ||
              event.shiftKey
            )
              return
            const names = Object.keys(pages)
            const targets: Record<string, number> = {
              ArrowDown: (index + 1) % names.length,
              ArrowUp: (index + names.length - 1) % names.length,
              Home: 0,
              End: names.length - 1,
              Escape: names.indexOf(current),
            }
            if (!Object.hasOwn(targets, event.key)) return
            event.preventDefault()
            event.currentTarget
              .closest('nav')
              ?.querySelectorAll('button')
              [targets[event.key]]?.focus()
          }}
          onClick={() => select(name)}
        >
          <svg
            viewBox="0 0 24 24"
            width="19"
            height="19"
            aria-hidden="true"
            stroke="currentColor"
            fill="none"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={path} />
          </svg>
          <span className="nav-label">{name}</span>
          <span className="nav-short" aria-hidden="true">
            {shortNames[name] ?? name}
          </span>
        </button>
      ))}
      <small>v{version}</small>
    </nav>
  )
}
