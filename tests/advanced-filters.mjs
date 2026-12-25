import assert from 'node:assert/strict'

export async function verifyAdvancedFilters(page) {
  await page.setViewportSize({ width: 920, height: 660 })
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const rows = page.locator('.match-row')
  const dialog = page.getByRole('dialog', { name: '高级筛选' })
  const open = async () => {
    await page.locator('.open-filters').click()
    await dialog.waitFor()
  }
  const width = async () =>
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
  const rule = (index, field) =>
    dialog.getByLabel('条件 ' + index + ' ' + field, { exact: true })
  await rows.first().waitFor()
  assert.equal(await rows.count(), 12)
  await open()
  await click('＋ 添加条件')
  await rule(1, '指标').selectOption('kills')
  await rule(1, '取值').fill('8')
  await click('＋ 添加条件')
  await rule(2, '指标').selectOption('win')
  const preview = dialog.locator('.filter-confirm span')
  assert.equal(await preview.innerText(), '匹配 3 局')
  await dialog.getByLabel('组合方式').selectOption('any')
  assert.equal(await preview.innerText(), '匹配 9 局')
  await dialog.getByLabel('组合方式').selectOption('all')
  await rule(1, '取值').fill('-1')
  assert.ok(await dialog.getByRole('button', { name: '应用筛选' }).isDisabled())
  await rule(1, '取值').fill('8')
  await dialog.getByLabel('筛选预设名称').fill('胜利 · 8 击杀')
  await click('保存为预设')
  await dialog.getByText('已保存到本机。').waitFor()
  assert.equal(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
    true,
  )
  if (process.env.RIFTLENS_FILTERS)
    await page.screenshot({ path: process.env.RIFTLENS_FILTERS, scale: 'css' })
  await click('应用筛选')
  assert.equal(await rows.count(), 3)
  assert.equal(
    await rows.locator('.score-kda').first().textContent(),
    '12 / 3 / 8',
  )
  await width()
  await open()
  await rule(1, '取值').fill('200')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.equal(await rows.count(), 3)
  assert.ok(
    await page
      .locator('.open-filters')
      .evaluate((element) => element === document.activeElement),
  )
  await open()
  await rule(1, '取值').fill('200')
  await click('应用筛选')
  await click('重置筛选')
  assert.equal(await rows.count(), 12)
  await click('玩家查询')
  await click('雾里看花')
  const wins = await rows.evaluateAll(
    (items) =>
      items.filter(
        (item) =>
          item.classList.contains('match-win') &&
          parseInt(item.querySelector('.score-kda').textContent) >= 8,
      ).length,
  )
  await open()
  await dialog
    .getByLabel('选择筛选预设')
    .selectOption({ label: '胜利 · 8 击杀' })
  assert.equal(await preview.innerText(), '匹配 ' + wins + ' 局')
  await click('应用筛选')
  assert.equal(await rows.count(), wins)
  await click('听风过峡谷')
  assert.equal(await rows.count(), 12)
  await width()
  await open()
  await dialog
    .getByLabel('选择筛选预设')
    .selectOption({ label: '胜利 · 8 击杀' })
  await click('删除预设')
  await click('确认删除')
  await dialog.getByText('预设已删除。').waitFor()
  assert.equal(
    await dialog.getByLabel('选择筛选预设').locator('option').count(),
    1,
  )
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  const names = ['极限  对局', '极限 对局', '极限··对局']
  const key = 'riftlens.match-filters.v1'
  await page.evaluate(
    ({ key, names }) =>
      localStorage.setItem(
        key,
        JSON.stringify(
          names.map((name, index) => ({
            name,
            filter: {
              combine: 'all',
              rules: [
                { field: 'kills', op: 'gte', value: index === 0 ? 99 : 1 },
              ],
            },
          })),
        ),
      ),
    { key, names },
  )
  await open()
  const presets = dialog.getByLabel('选择筛选预设')
  const labels = await presets.locator('option').allTextContents()
  assert.equal(new Set(labels).size, 4)
  assert.match(labels[1], /击杀至少99/)
  assert.match(labels[3], /击杀至少1/)
  await presets.selectOption({ index: 1 })
  assert.equal(await rule(1, '取值').inputValue(), '99')
  await click('删除预设')
  await click('确认删除')
  await dialog.getByText('预设已删除。').waitFor()
  assert.deepEqual(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key)).map((row) => row.name),
      key,
    ),
    names.slice(1),
  )
  await dialog.getByLabel('筛选预设名称').fill(names[0])
  assert.ok(
    await dialog.getByRole('button', { name: '保存为预设' }).isDisabled(),
  )
  assert.equal(
    await dialog.getByRole('button', { name: '删除预设' }).count(),
    0,
  )
  await presets.selectOption({ index: 1 })
  assert.equal(await rule(1, '取值').inputValue(), '1')
  console.log(
    'Advanced filters, validated local presets and per-player scope OK',
  )
}
