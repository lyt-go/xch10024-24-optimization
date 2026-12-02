// 补充验证：1) 通用模块（到访记录）的查询/动作/导出/登记不被新机制破坏；
// 2) P9 经重新查询进入新清单后可以正常带入路线。
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const ok = []
const check = (name, cond, extra = '') => { ok.push(Boolean(cond)); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  -> ${extra}` : ''}`) }

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
const context = await browser.newContext({ acceptDownloads: true })

// ---- A. P9 重新查询后可带入 ----
{
  const page = await context.newPage()
  await page.goto(`${BASE}/site`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="filter-区域名称"]')
  await page.evaluate(() => {
    const rows = [
      { id: 101, status: '待确认', pending: true, abnormal: false, 点位名称: '北坡核对点', 区域名称: '北坡', 路径编号: 'P7', 登记编号: 'SITE-P7', 负责人: '甲', 生效版本: 'v1', 附注: '' },
      { id: 102, status: '待确认', pending: true, abnormal: false, 点位名称: '北坡核对点', 区域名称: '北坡', 路径编号: 'P8', 登记编号: 'SITE-P8', 负责人: '甲', 生效版本: 'v1', 附注: '' },
      { id: 103, status: '待确认', pending: true, abnormal: false, 点位名称: '北坡新点', 区域名称: '北坡', 路径编号: 'P9', 登记编号: 'SITE-P9', 负责人: '丙', 生效版本: 'v1', 附注: '' },
    ]
    localStorage.setItem('field-notebook:entries', JSON.stringify({ site: rows, route: [] }))
    localStorage.removeItem('field-notebook:query-sessions')
    localStorage.removeItem('field-notebook:workspace-state')
    localStorage.removeItem('field-notebook:route-requests-v1')
  })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="filter-区域名称"]')
  await page.fill('[data-testid="filter-区域名称"]', '北坡')
  await page.click('[data-testid="query"]')
  await page.waitForSelector('[data-testid="session-code-103"]')
  const qid = (await page.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('重新查询北坡后 P9 进入新清单', (await page.locator('[data-testid="row-103"]').count()) === 1, qid)
  await page.click('[data-testid="carry-to-route-103"]')
  await page.waitForURL(/\/route\?request=RR-ROUTE-\d{4}/)
  const reqId = new URL(page.url()).searchParams.get('request')
  check('P9 可从重新查询的清单带入', (await page.locator('[data-testid="create-起始点位"]').inputValue()) === 'P9')
  await page.fill('[data-testid="create-终止点位"]', 'P9 终点')
  await page.fill('[data-testid="create-路段长度"]', '1.1')
  await page.click('[data-testid="submit-create"]')
  await page.waitForSelector(`[data-testid="route-request-card-${reqId}"][data-status="submitted"]`)
  const data = await page.evaluate(() => JSON.parse(localStorage.getItem('field-notebook:entries')))
  check('P9 路线写入且关联新查询编号',
    data.route.length === 1 && data.route[0]['起始点位'] === 'P9' && data.route[0]['来源查询编号'] === qid,
    JSON.stringify(data.route[0] && { start: data.route[0]['起始点位'], q: data.route[0]['来源查询编号'] }))
  await page.close()
}

// ---- B. 通用模块 /visit 回归 ----
{
  const page = await context.newPage()
  await page.goto(`${BASE}/visit`, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="row-1"]')
  const seedCount = await page.locator('.data-table tbody tr').count()
  check('到访记录默认种子列表渲染', seedCount >= 3, `rows=${seedCount}`)
  await page.fill('[data-testid="filter-观察人员"]', '样例2')
  await page.click('[data-testid="query"]')
  await page.waitForSelector('[data-testid="query-session-bar"]')
  const vqid = (await page.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('通用模块查询会话编号 Q-VISIT', /^Q-VISIT-\d{4}$/.test(vqid), vqid)
  check('筛选结果仅样例2(id=2)', (await page.locator('[data-testid="row-2"]').count()) === 1 &&
    (await page.locator('[data-testid="row-1"]').count()) === 0)
  await page.click('[data-testid="action-2-登记到访"]')
  await page.waitForSelector('[data-testid="action-message"]')
  const msg = await page.locator('[data-testid="action-message"]').first().textContent()
  check('通用动作流转成功提示', msg.includes('已确认'), msg.slice(0, 80))
  await page.waitForSelector('[data-testid="row-2"][data-status="已确认"]')
  check('会话视图按最新状态对账显示已确认', true)
  const dlP = page.waitForEvent('download')
  await page.click('[data-testid="export"]')
  const dl = await dlP
  const csvPath = path.join(process.cwd(), 'downloads', 'visit-old.csv')
  await dl.saveAs(csvPath)
  const csv = fs.readFileSync(csvPath, 'utf8')
  const id2Line = csv.split(/\r?\n/).find((l) => l.startsWith('"2",'))
  check('通用模块导出仍为快照当时状态（id2=待确认）', Boolean(id2Line && id2Line.includes('待确认')), `${dl.suggestedFilename()} | ${id2Line?.slice(0, 60)}`)
  // 通用登记后回到实时列表
  await page.click('[data-testid="open-create"]')
  await page.waitForSelector('[data-testid="create-modal"]')
  await page.fill('[data-testid="create-到访时刻"]', '2026-12-02 09:00')
  await page.fill('[data-testid="create-观察人员"]', '测试员')
  await page.fill('[data-testid="create-点位名称"]', '测试点位')
  await page.click('[data-testid="submit-create"]')
  await page.waitForSelector('[data-testid="row-4"]', { timeout: 10000 })
  const visitData = await page.evaluate(() => JSON.parse(localStorage.getItem('field-notebook:entries')).visit)
  check('通用登记新增第 4 条并在实时列表可见', visitData.length === 4 && visitData[3]['观察人员'] === '测试员', `count=${visitData.length}`)
  await page.close()
}

await browser.close()
const failed = ok.filter((v) => !v).length
console.log(`\n补充检查 ${ok.length} 项，失败 ${failed}`)
process.exit(failed ? 1 : 0)
