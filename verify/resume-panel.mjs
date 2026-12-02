// 验证：在不带 ?request 的 /route 页面，直接点登记请求面板的「继续填写」
// 按钮时，表单不应被路由 query 监听器关闭（回归 watcher 竞态）。
import { chromium } from 'playwright'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const checks = []
const check = (name, cond, extra = '') => { checks.push(Boolean(cond)); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  -> ${extra}` : ''}`) }

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
const page = await browser.newPage()
await page.goto(`${BASE}/route`, { waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="filter-起始点位"]')
await page.evaluate(() => {
  const routeRow = {
    id: 1, status: '草稿', pending: true, abnormal: false,
    起始点位: 'P8', 终止点位: '终点A', 路段长度: '2.0',
    登记编号: 'ROUT-0001', 负责人: '', 生效版本: '', 附注: '来源查询编号：Q-SITE-0001；登记请求：RR-ROUTE-0001',
    来源查询编号: 'Q-SITE-0001', 登记请求编号: 'RR-ROUTE-0001', 来源点位ID: 102, 来源路径编号: 'P8',
  }
  localStorage.setItem('field-notebook:entries', JSON.stringify({ route: [routeRow] }))
  localStorage.setItem('field-notebook:route-requests-v1', JSON.stringify([
    {
      id: 'RR-ROUTE-0001', kind: 'route', moduleKey: 'route', status: 'submitted',
      values: { 起始点位: 'P8', 终止点位: '终点A', 路段长度: '2.0', 登记编号: 'ROUT-0001', 负责人: '', 生效版本: '', 附注: '' },
      source: { moduleKey: 'site', sessionId: 'Q-SITE-0001', rowId: 102, pathCode: 'P8', pointName: '北坡核对点' },
      routeId: 1, routeNo: 'ROUT-0001', error: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      events: [],
    },
  ]))
  localStorage.removeItem('field-notebook:workspace-state')
  localStorage.removeItem('field-notebook:query-sessions')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="route-request-card-RR-ROUTE-0001"]')
check('普通 /route 页面列出跨窗口登记请求', true)
check('实时表格显示已登记路线 row-1', await page.locator('[data-testid="row-1"]').count() === 1)

await page.click('[data-testid="resume-request-RR-ROUTE-0001"]')
await page.waitForSelector('[data-testid="create-modal"]', { timeout: 5000 })
await page.waitForTimeout(600) // 让 query watcher 的竞态有机会关闭弹窗
check('点面板续办后弹窗保持打开（watcher 竞态已修复）', await page.locator('[data-testid="create-modal"]').isVisible())
check('弹窗原稿终点/长度回填',
  (await page.locator('[data-testid="create-终止点位"]').inputValue()) === '终点A' &&
  (await page.locator('[data-testid="create-路段长度"]').inputValue()) === '2.0' &&
  (await page.locator('[data-testid="create-起始点位"]').inputValue()) === 'P8')
check('URL 已带上同一请求参数', new URL(page.url()).searchParams.get('request') === 'RR-ROUTE-0001')
await page.click('.modal .btn[type="button"]') // 取消
await page.waitForSelector('[data-testid="create-modal"]', { state: 'detached' })

await page.click('[data-testid="confirm-request-RR-ROUTE-0001"]')
await page.waitForSelector('[data-testid="action-message"]', { timeout: 10000 })
const msg = await page.locator('[data-testid="action-message"]').first().textContent()
check('面板确认路线成功', msg.includes('已确认'), msg.slice(0, 100))
await page.waitForSelector('[data-testid="row-1"][data-status="已确认"]')
check('表格路线状态刷新为已确认', true)

await browser.close()
const failed = checks.filter((v) => !v).length
console.log(`\n面板续办检查 ${checks.length} 项，失败 ${failed}`)
process.exit(failed ? 1 : 0)
