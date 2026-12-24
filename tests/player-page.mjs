import assert from 'node:assert/strict'

export async function verifyPlayerPage(page) {
  await page.setViewportSize({ width: 920, height: 660 })
  await page.getByRole('button', { name: '玩家查询', exact: true }).click()
  await page.getByRole('heading', { name: '玩家查询', exact: true }).waitFor()
  assert.equal(await page.locator('.player-tabs button').count(), 10)
  await page.getByRole('button', { name: '听风过峡谷', exact: true }).click()
  await page.getByRole('heading', { name: '听风过峡谷', exact: true }).waitFor()
  assert.ok((await page.locator('.player-match').count()) > 0)
  assert.ok(
    await page
      .locator('.player-profile')
      .innerText()
      .then((text) => !text.includes('当前登录账号')),
  )
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  await page.getByRole('button', { name: '雾里看花', exact: true }).click()
  assert.match(await page.locator('.player-match').first().innerText(), /失败/)
  await page.getByPlaceholder('搜索演示玩家').fill('不存在')
  await page.getByRole('button', { name: '精确查询', exact: true }).click()
  await page.getByRole('alert').waitFor()
  assert.match(await page.getByRole('alert').innerText(), /完整的 Riot ID|无法/)
  console.log('Scoped player query page OK')
}
