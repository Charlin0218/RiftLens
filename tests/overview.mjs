import assert from 'node:assert/strict'

export async function verifyOverview(page) {
  const click = (name) =>
    page.getByRole('button', { name, exact: true }).click()
  const counts = () =>
    page
      .getByRole('table')
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.cells[0].textContent,
          Number(row.cells[1].textContent),
        ]),
      )
  for (const [width, height] of [
    [920, 660],
    [1250, 830],
  ]) {
    await page.setViewportSize({ width, height })
    await click('数据总览')
    const overview = page.locator('.overview')
    await overview.getByText('12 局有效 · 7 胜 5 负').waitFor()
    await overview.getByText('最长连胜 2 局 · 最长连败 1 局').waitFor()
    await click('模式')
    assert.deepEqual(await counts(), [
      ['单双排 #420', 10],
      ['极地大乱斗 #450', 2],
    ])
    await click('分路')
    assert.deepEqual(await counts(), [
      ['中路', 7],
      ['打野', 2],
      ['未提供', 2],
      ['下路', 1],
    ])
    await click('闪现位置')
    assert.equal(
      (await counts()).reduce((sum, row) => sum + row[1], 0),
      12,
    )
    await overview.getByLabel('统计范围').selectOption('10')
    await overview.getByText('10 局有效 · 6 胜 4 负').waitFor()
    for (const group of ['星期', '开局时段']) {
      await click(group)
      const grid = page.getByRole('table', { name: '开局时间分布' })
      assert.equal(await grid.getByRole('cell').count(), 28)
      const results = await grid.getByRole('cell').allTextContents()
      const scores = results
        .filter((text) => text !== '—')
        .map((text) =>
          text
            .match(/%(\d+) 胜 (\d+) 负/)
            .slice(1)
            .map(Number),
        )
      assert.equal(
        scores.reduce((sum, [wins]) => sum + wins, 0),
        6,
      )
      assert.equal(
        scores.reduce((sum, [, losses]) => sum + losses, 0),
        4,
      )
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      )
    }
    await click('模式')
    assert.deepEqual(await counts(), [
      ['单双排 #420', 8],
      ['极地大乱斗 #450', 2],
    ])
    await click('英雄')
    assert.equal((await counts())[0][1], 4)
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    )
    await page.getByRole('button', { name: '查看对局 →' }).first().click()
    assert.equal(await page.locator('.match-row').count(), 5)
  }
  console.log('个人分组统计、连续胜负、范围与英雄跳转通过')
}
