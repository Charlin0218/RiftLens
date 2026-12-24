import assert from 'node:assert/strict'
import { join } from 'node:path'

export async function verifyPanels(page) {
  const rows = page.locator('.match-row')
  const tab = (label) =>
    page.getByRole('tab', { name: label, exact: true }).click()
  const entry = page.locator('.match-item').first()
  await page.setViewportSize({ width: 1250, height: 830 })
  await rows.first().click()
  assert.equal(await entry.locator('.score-objectives').count(), 2)
  assert.equal(await entry.locator('.score-bans .portrait').count(), 10)
  for (const width of [1250, 920]) {
    await page.setViewportSize({ width, height: width === 920 ? 660 : 830 })
    for (const label of [
      '计分板',
      '图表',
      '详尽表格',
      '符文',
      '构建',
      '事件',
      '时间线',
      '个人复盘',
    ]) {
      await tab(label)
      const panel = page.getByRole('tabpanel')
      await panel.waitFor()
      if (['事件', '构建', '时间线'].includes(label))
        await panel.getByText(/演示时间线/).waitFor()
      if (width === 1250 && process.env.RIFTLENS_PANELS)
        await entry.screenshot({
          path: join(process.env.RIFTLENS_PANELS, label + '.png'),
          scale: 'css',
          animations: 'disabled',
        })
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        label + ' 横向溢出',
      )
      assert.ok(
        await entry
          .locator('.match-detail-tabs')
          .evaluate((node) => node.scrollWidth <= node.clientWidth),
        label + ' 页签不全',
      )
      if (label === '图表') {
        assert.equal(await panel.locator('.metric-line').count(), 10)
        await panel.getByLabel('对比指标').selectOption('gold')
        await panel.getByLabel('每分钟').check()
        await panel.getByLabel('从高到低').check()
        const values = await panel
          .locator('.metric-group')
          .first()
          .locator('.metric-line>b')
          .allTextContents()
        assert.deepEqual(
          [...values].sort(
            (a, b) =>
              Number(b.replaceAll(',', '')) - Number(a.replaceAll(',', '')),
          ),
          values,
        )
      } else if (label === '详尽表格') {
        const viewport = panel.locator('.measure-scroll')
        await viewport.focus()
        await viewport.evaluate((node) => {
          node.scrollLeft = node.scrollWidth
        })
        await page.keyboard.press('Tab')
        assert.ok(
          await viewport.evaluate((node) => {
            const button = document.activeElement
            return (
              node.contains(button) &&
              button.getBoundingClientRect().left >=
                node.querySelector('th[rowspan]').getBoundingClientRect().right
            )
          }),
          '焦点不应被固定列遮挡',
        )
        await viewport.evaluate((node) => {
          node.scrollLeft = node.scrollWidth
        })
        await panel.getByLabel('详尽表格分类').selectOption('对英雄伤害')
        assert.equal(await viewport.evaluate((node) => node.scrollLeft), 0)
        assert.equal(await panel.locator('tbody td').count(), 40)
      } else if (label === '符文') {
        assert.equal(await panel.locator('.rune-effect').count(), 12)
        const ally = panel.locator('.pair-card').first()
        await ally.locator('.pair-top button').first().click()
        assert.match(
          await ally.locator('.pair-name').textContent(),
          /听风过峡谷/,
        )
      } else if (label === '构建') {
        assert.match(
          await panel.locator('.pair-name').first().innerText(),
          /听风过峡谷/,
        )
        assert.equal(await panel.locator('.skill-grid').count(), 2)
        assert.ok((await panel.locator('.build-event').count()) > 8)
      } else if (label === '事件') {
        const before = await panel.locator('.event-line').count()
        await panel.getByLabel('英雄击杀').uncheck()
        assert.ok((await panel.locator('.event-line').count()) < before)
        const target = panel.locator('.event-line button').first()
        await target.focus()
        await page.keyboard.press('Enter')
        await panel.locator('.timeline-chart').waitFor()
        const slider = panel.locator('.frame-slider')
        assert.ok(
          await slider.evaluate(
            (node) =>
              node === document.activeElement &&
              node.getBoundingClientRect().bottom <= innerHeight + 1,
          ),
        )
        const frame = Number(await slider.inputValue())
        await page.keyboard.press('ArrowRight')
        assert.equal(Number(await slider.inputValue()), frame + 1)
        assert.ok(
          await panel
            .locator('.frame-slider')
            .evaluate((slider) => +slider.value < +slider.max),
        )
        await page.keyboard.press('Escape')
        assert.equal(await page.locator('.match-detail').count(), 0)
        assert.ok(
          await rows
            .first()
            .evaluate((node) => node === document.activeElement),
        )
        await rows.first().click()
      } else if (label === '时间线') {
        await panel.getByLabel('比较范围').selectOption('player')
        await panel.getByText('双线', { exact: true }).click()
        assert.equal(await panel.locator('polyline').count(), 2)
        await panel.getByLabel('时间线采样点').press('Home')
        assert.equal(
          await panel.locator('.timeline-summary time').textContent(),
          '0:00',
        )
      }
    }
  }
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.match-detail').count(), 0)
  console.log(
    'Eight match panels, comparisons, participant selection, event seeking and time-series keyboard controls OK',
  )
}
