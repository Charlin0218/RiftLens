import { writeFile } from 'node:fs/promises'

import { zipSync } from 'fflate'

const version = '16.24.1'
const cdn = 'https://ddragon.leagueoflegends.com/cdn/'

async function download(path) {
  const response = await fetch(cdn + path, {
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  })
  if (!response.ok) throw new Error(path + ' HTTP ' + response.status)
  return response
}

async function data(kind) {
  const response = await download(version + '/data/zh_CN/' + kind + '.json')
  return response.json()
}

async function build() {
  const [items, spells, trees] = await Promise.all(
    ['item', 'summoner', 'runesReforged'].map(data),
  )
  const paths = new Map()
  const icons = { items: {}, spells: {}, runes: {} }
  for (const [id, item] of Object.entries(items.data))
    icons.items[id] = sprite(item, paths)
  for (const spell of Object.values(spells.data))
    icons.spells[spell.key] = sprite(spell, paths)
  for (const tree of trees) {
    for (const perk of [tree, ...tree.slots[0].runes]) {
      const file = 'perk' + perk.id + '.png'
      paths.set(file, 'img/' + perk.icon)
      icons.runes[perk.id] = [perk.name, file, 0, 0, 1]
    }
  }
  const entries = [...paths]
  const images = {}
  for (let index = 0; index < entries.length; index += 4) {
    const batch = await Promise.all(
      entries.slice(index, index + 4).map(async ([file, path]) => {
        const image = Buffer.from(await (await download(path)).arrayBuffer())
        if (image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
          throw new Error('无效图集 ' + path)
        return [file, image]
      }),
    )
    Object.assign(images, Object.fromEntries(batch))
  }
  for (const group of [icons.items, icons.spells]) {
    for (const [, file, column, row, columns] of Object.values(group)) {
      const image = images[file]
      if (
        image.readUInt32BE(16) !== columns * 48 ||
        column >= columns ||
        image.readUInt32BE(20) < (row + 1) * 48
      )
        throw new Error('坐标越界 ' + file)
    }
  }
  const archive = zipSync(images, { level: 0, mtime: new Date(2026, 0, 1) })
  await writeFile(new URL('../assets/loadout.zip', import.meta.url), archive)
  await writeFile(
    new URL('../src/loadout.json', import.meta.url),
    JSON.stringify(icons) + '\n',
  )
  console.log(
    version,
    Object.entries(icons).map(([kind, group]) => [
      kind,
      Object.keys(group).length,
    ]),
  )
}

function sprite({ name, image }, paths) {
  const { sprite: file, x, y, w, h } = image
  if (
    !/^(item|spell)\d+\.png$/.test(file) ||
    w !== 48 ||
    h !== 48 ||
    x % w ||
    y % h ||
    x < 0 ||
    y < 0
  )
    throw new Error('无法解析图标 ' + name)
  paths.set(file, version + '/img/sprite/' + file)
  return [name, file, x / w, y / h, 10]
}

if (import.meta.main) await build()
