import { mkdir, writeFile } from 'node:fs/promises'

const version = '16.24.1'
const root = 'https://ddragon.leagueoflegends.com/cdn/'

// Stat slots are absent from runesReforged. Verify these against the client
// perkstyles/perks data when updating the Data Dragon release.
const statRows = [
  [5008, 5005, 5007],
  [5008, 5010, 5001],
  [5011, 5013, 5001],
]
const stats = [
  [5008, '自适应之力', 'AdaptiveForce'],
  [5005, '攻击速度', 'AttackSpeed'],
  [5007, '技能急速', 'CDRScaling'],
  [5010, '移动速度', 'MovementSpeed'],
  [5001, '成长生命值', 'HealthPlus'],
  [5011, '生命值', 'HealthScaling'],
  [5013, '韧性与减速抵抗', 'Tenacity'],
]

async function download(path) {
  const url = new URL(path, root)
  if (!url.href.startsWith(root)) throw new Error('无效的静态资源目录 ' + path)
  const response = await fetch(url, {
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(path + ' HTTP ' + response.status)
  return response
}

async function embed(path, index) {
  const image = Buffer.from(await (await download('img/' + path)).arrayBuffer())
  if (image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw new Error('图标不是有效的 PNG ' + path)
  const left = (index % 8) * 64
  const top = Math.floor(index / 8) * 64
  return `<image x="${left}" y="${top}" width="64" height="64" href="data:image/png;base64,${image.toString('base64')}"/>`
}

async function build() {
  const response = await download(version + '/data/zh_CN/runesReforged.json')
  const trees = await response.json()
  const images = []
  const icons = {}
  function icon(id, name, path) {
    if (icons[id]) throw new Error('重复的符文编号 ' + id)
    icons[id] = { name, index: images.length }
    images.push(path)
  }
  const paths = trees
    .map((tree) => {
      const rows = tree.slots.map((slot, row) =>
        slot.runes.map(({ id, icon: file, name }) => {
          if (row > 0) icon(id, name, file)
          return id
        }),
      )
      return { id: tree.id, name: tree.name, rows }
    })
    .sort((left, right) => left.id - right.id)
  for (const [id, name, key] of stats)
    icon(id, name, 'perk-images/StatMods/StatMods' + key + 'Icon.png')
  const height = Math.ceil(images.length / 8) * 64
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="${height}" viewBox="0 0 512 ${height}">`,
  ]
  for (let start = 0; start < images.length; start += 4) {
    const batch = images.slice(start, start + 4)
    lines.push(
      ...(await Promise.all(
        batch.map((path, index) => embed(path, start + index)),
      )),
    )
  }
  lines.push('</svg>')
  await mkdir(new URL('../public/', import.meta.url), { recursive: true })
  await writeFile(
    new URL('../public/rune-icons.svg', import.meta.url),
    lines.join('\n') + '\n',
  )
  await writeFile(
    new URL('../src/runeData.json', import.meta.url),
    JSON.stringify({ paths, statRows, icons }) + '\n',
  )
  console.log(version, paths.length, '个符文系，', images.length, '枚图标')
}

if (import.meta.main) await build()
