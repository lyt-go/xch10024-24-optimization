// 端到端复现任务叙事中的完整场景（多窗口 / 浏览器返回 / 快照清单 / 跨页登记）。
// 运行：LD_LIBRARY_PATH=... node scenario.mjs
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:5173'
const DL_DIR = path.join(process.cwd(), 'downloads')
fs.mkdirSync(DL_DIR, { recursive: true })

const results = []
function check(name, cond, extra = '') {
  results.push({ name, ok: Boolean(cond), extra: String(extra) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  -> ${extra}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const fixtureEntries = {
  site: [
    {
      id: 101, status: '待确认', pending: true, abnormal: false,
      点位名称: '北坡核对点', 区域名称: '北坡', 路径编号: 'P7',
      登记编号: 'SITE-P7', 负责人: '甲', 生效版本: 'v1', 附注: '同名点位 P7',
    },
    {
      id: 102, status: '待确认', pending: true, abnormal: false,
      点位名称: '北坡核对点', 区域名称: '北坡', 路径编号: 'P8',
      登记编号: 'SITE-P8', 负责人: '甲', 生效版本: 'v1', 附注: '同名点位 P8',
    },
    {
      id: 104, status: '待确认', pending: true, abnormal: false,
      点位名称: '南坡观测点', 区域名称: '南坡', 路径编号: 'S1',
      登记编号: 'SITE-S1', 负责人: '甲', 生效版本: 'v1', 附注: '',
    },
  ],
  route: [],
}

function readStore(page, key) {
  return page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), key)
}
async function siteRows(page) {
  const data = await readStore(page, 'field-notebook:entries')
  return data.site
}
function parseCsv(text) {
  const clean = text.replace(/^﻿/, '')
  const lines = clean.split(/\r?\n/).filter((l) => l.length)
  return lines.map((line) => {
    const out = []
    let cur = ''
    let q = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
        else if (ch === '"') q = false
        else cur += ch
      } else if (ch === '"') q = true
      else if (ch === ',') { out.push(cur); cur = '' }
      else cur += ch
    }
    out.push(cur)
    return out
  })
}

const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1000 } })
const pageA = await context.newPage()
pageA.on('console', (msg) => { if (msg.type() === 'error') console.log('  [pageA console.error]', msg.text().slice(0, 300)) })

try {
  // ---------- 播种 ----------
  await pageA.goto(`${BASE}/site`, { waitUntil: 'networkidle' })
  await pageA.waitForSelector('[data-testid="filter-区域名称"]')
  await pageA.evaluate((seed) => {
    localStorage.setItem('field-notebook:entries', JSON.stringify(seed))
    localStorage.removeItem('field-notebook:query-sessions')
    localStorage.removeItem('field-notebook:workspace-state')
    localStorage.removeItem('field-notebook:route-requests-v1')
  }, fixtureEntries)
  await pageA.reload({ waitUntil: 'networkidle' })
  await pageA.waitForSelector('[data-testid="filter-区域名称"]')

  // ---------- 1. 甲提交北坡查询 ----------
  await pageA.fill('[data-testid="filter-区域名称"]', '北坡')
  await pageA.click('[data-testid="query"]')
  await pageA.waitForSelector('[data-testid="query-session-bar"]')
  const qid = (await pageA.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('北坡查询生成原查询编号 Q-SITE-xxxx', /^Q-SITE-\d{4}$/.test(qid), qid)
  await pageA.waitForSelector('[data-testid="row-101"]')
  await pageA.waitForSelector('[data-testid="row-102"]')
  check('北坡旧查询当时结果含 P7(101)', await pageA.locator('[data-testid="session-code-101"]').textContent() === 'P7')
  check('北坡旧查询当时结果含 P8(102)', await pageA.locator('[data-testid="session-code-102"]').textContent() === 'P8')
  check('查询时刻 P9(103) 尚不存在于清单', await pageA.locator('[data-testid="row-103"]').count() === 0)
  check('查询历史登记该会话', await pageA.locator(`[data-testid="query-history-item-${qid}"]`).count() === 1)

  // ---------- 2. 选中 P7 作核对（行选中，身份按 id） ----------
  await pageA.click('[data-testid="row-101"]')
  await sleep(100)
  check('P7 行被选中且 data-selected=true',
    (await pageA.locator('[data-testid="row-101"]').getAttribute('data-selected')) === 'true')
  const p7NameSameAsP8 = (await siteRows(pageA)).find((r) => r.id === 101)['点位名称'] ===
    (await siteRows(pageA)).find((r) => r.id === 102)['点位名称']
  check('夹具中 P7/P8 同名（用于验证不按名称混淆）', p7NameSameAsP8)

  // ---------- 3. 改成南坡但不提交 ----------
  await pageA.fill('[data-testid="filter-区域名称"]', '南坡')
  await pageA.waitForSelector('[data-testid="draft-pending-notice"]')
  const draftNotice = await pageA.locator('[data-testid="draft-pending-notice"]').textContent()
  check('未提交南坡被明确提示且不覆盖北坡会话', draftNotice.includes('南坡') && draftNotice.includes(qid), draftNotice.slice(0, 80))
  check('当前生效条件仍是北坡', (await pageA.locator('[data-testid="active-query-filters"]').textContent()).includes('北坡'))

  // ---------- 4. 打开步行路线并使用其检索历史 ----------
  await pageA.click('nav.nav-list a[href="/route"]')
  await pageA.waitForSelector('[data-module="route"]')
  await pageA.waitForSelector('[data-testid="filter-起始点位"]')
  await pageA.fill('[data-testid="filter-起始点位"]', '路线页自己的检索词')
  await pageA.click('[data-testid="query"]')
  await pageA.waitForSelector('[data-testid="query-session-bar"]')
  const routeQid = (await pageA.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('步行路线有自己的查询编号 Q-ROUTE-xxxx', /^Q-ROUTE-\d{4}$/.test(routeQid), routeQid)

  // 离开后新增同范围 P9
  await pageA.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('field-notebook:entries'))
    data.site.push({
      id: 103, status: '待确认', pending: true, abnormal: false,
      点位名称: '北坡新点', 区域名称: '北坡', 路径编号: 'P9',
      登记编号: 'SITE-P9', 负责人: '丙', 生效版本: 'v1', 附注: '离开后新增',
    })
    localStorage.setItem('field-notebook:entries', JSON.stringify(data))
  })
  check('P9 已在数据层新增', (await siteRows(pageA)).some((r) => r['路径编号'] === 'P9'))

  // ---------- 5. 乙在另一个页撤回 P7（返回前） ----------
  const pageB = await context.newPage()
  await pageB.goto(`${BASE}/site`, { waitUntil: 'networkidle' })
  await pageB.waitForSelector('[data-testid="row-101"]')
  await pageB.click('[data-testid="action-101-撤回记录"]')
  await pageB.waitForFunction(() => {
    const data = JSON.parse(localStorage.getItem('field-notebook:entries'))
    const p7 = data.site.find((r) => r.id === 101)
    return p7 && p7.status === '已撤回'
  }, null, { timeout: 10000 })
  check('乙在另一窗口撤回 P7 已落盘', (await siteRows(pageB)).find((r) => r.id === 101).status === '已撤回')

  // ---------- 6. 甲浏览器返回点位 ----------
  await pageA.goBack({ waitUntil: 'networkidle' }).catch(() => {})
  await pageA.waitForSelector('[data-module="site"]')
  await pageA.waitForSelector('[data-testid="query-session-bar"]')
  await pageA.waitForSelector('[data-testid="session-conflict-notice"]', { timeout: 10000 })
  const restoredInput = await pageA.locator('[data-testid="filter-区域名称"]').inputValue()
  check('返回后查询框恢复未提交的南坡草稿（无需重输）', restoredInput === '南坡', `value=${restoredInput}`)
  const restoredQid = (await pageA.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('返回后恢复的是已提交的北坡查询编号', restoredQid === qid, `${restoredQid} vs ${qid}`)
  await pageA.waitForSelector('[data-testid="row-101"][data-status="已撤回"]')
  await pageA.waitForSelector('[data-testid="row-102"]')
  check('恢复清单仍是 P7/P8 两条',
    (await pageA.locator('[data-testid="row-101"]').count()) === 1 &&
    (await pageA.locator('[data-testid="row-102"]').count()) === 1)
  check('新增 P9 没有混进旧清单', await pageA.locator('[data-testid="row-103"]').count() === 0)
  const changedTag = await pageA.locator('[data-testid="status-changed-101"]').textContent()
  check('P7 行对账显示查询当时状态与当前撤回', changedTag.includes('待确认') && changedTag.includes('变更'), changedTag.trim())
  const histTestids = await pageA.locator('[data-testid="query-history-item"]').evaluateAll(
    (els) => els.map((e) => e.getAttribute('data-testid')),
  )
  check('点位历史只有 Q-SITE 会话，路线检索历史未带入',
    histTestids.every((t) => t.includes('Q-SITE')) && !histTestids.some((t) => t.includes(routeQid)),
    histTestids.join(','))

  // ---------- 7. 旧页面继续确认 P7 -> 状态冲突 ----------
  await pageA.click('[data-testid="action-101-确认点位"]')
  await pageA.waitForSelector('[data-testid="error-message"]', { timeout: 10000 })
  const conflictMsg = (await pageA.locator('[data-testid="error-message"]').first().textContent()).trim()
  check('冲突说明点名 P7 / 已撤回 / 原选项不可用',
    conflictMsg.includes('P7') && conflictMsg.includes('已撤回') && (conflictMsg.includes('不可用') || conflictMsg.includes('不能')),
    conflictMsg.slice(0, 120))
  const p7After = (await siteRows(pageA)).find((r) => r.id === 101)
  check('被撤回的 P7 没有被重新确认', p7After.status === '已撤回', p7After.status)
  const p8After = (await siteRows(pageA)).find((r) => r.id === 102)
  check('同名 P8 未被误操作，仍为待确认', p8After.status === '待确认', p8After.status)
  const withdrawnTag = await pageA.locator('[data-testid="row-101"] .status-withdrawn-tag').textContent()
  check('行内明确标注原确认选项不可用', withdrawnTag.includes('已撤回') && withdrawnTag.includes('不可用'), withdrawnTag.trim())

  // ---------- 8. 按那次结果导出北坡清单（快照状态） ----------
  const dlOldPromise = pageA.waitForEvent('download')
  await pageA.click('[data-testid="export"]')
  const dlOld = await dlOldPromise
  check('旧清单导出文件名带原查询编号', dlOld.suggestedFilename() === `site-${qid}.csv`, dlOld.suggestedFilename())
  await dlOld.saveAs(path.join(DL_DIR, 'beipo-old.csv'))
  const oldCsv = fs.readFileSync(path.join(DL_DIR, 'beipo-old.csv'), 'utf8')
  const oldRows = parseCsv(oldCsv)
  const oldHeader = oldRows[0]
  const codeIdx = oldHeader.indexOf('路径编号')
  const statusIdx = oldHeader.indexOf('status')
  const oldCodes = oldRows.slice(1).map((r) => r[codeIdx])
  const p7Line = oldRows.slice(1).find((r) => r[codeIdx] === 'P7')
  const p8Line = oldRows.slice(1).find((r) => r[codeIdx] === 'P8')
  check('导出文件沿用当时的 P7、P8', oldCodes.includes('P7') && oldCodes.includes('P8') && oldCodes.length === 2, oldCodes.join('|'))
  check('导出文件中 P7 状态是查询当时的「待确认」而非撤回', p7Line && p7Line[statusIdx] === '待确认', p7Line?.[statusIdx])
  check('导出文件中 P8 状态为当时状态', p8Line && p8Line[statusIdx] === '待确认', p8Line?.[statusIdx])
  check('导出文件不含后来新增的 P9', !oldCsv.includes('P9'))

  // ---------- 9. 改用仍有效的 P8 带入路线，填终点长度并提交 ----------
  await pageA.click('[data-testid="carry-to-route-102"]')
  await pageA.waitForURL(/\/route\?request=RR-ROUTE-\d{4}/)
  const reqId = new URL(pageA.url()).searchParams.get('request')
  check('带入 P8 后打开路线页并携带同一登记请求', /^RR-ROUTE-\d{4}$/.test(reqId), reqId)
  await pageA.waitForSelector('[data-testid="create-modal"]')
  const startVal = await pageA.locator('[data-testid="create-起始点位"]').inputValue()
  check('路线表单实际起点预填 P8（按 id 102，非同名 P7）', startVal === 'P8', startVal)
  await pageA.fill('[data-testid="create-终止点位"]', '北坡垭口终点')
  await pageA.fill('[data-testid="create-路段长度"]', '3.2')
  await pageA.waitForFunction((id) => {
    const reqs = JSON.parse(localStorage.getItem('field-notebook:route-requests-v1') || '[]')
    const r = reqs.find((x) => x.id === id)
    return r && r.values['终止点位'] === '北坡垭口终点' && r.values['路段长度'] === '3.2'
  }, reqId, { timeout: 10000 })
  check('终点与长度原稿已即时写入登记请求', true)
  await pageA.click('[data-testid="submit-create"]')
  await pageA.waitForSelector(`[data-testid="route-request-card-${reqId}"][data-status="submitted"]`, { timeout: 10000 })
  const routesAfterSubmit = (await readStore(pageA, 'field-notebook:entries')).route
  check('提交后只写入一条路线', routesAfterSubmit.length === 1, `count=${routesAfterSubmit.length}`)
  const route1 = routesAfterSubmit[0]
  check('路线记录写实际起点 P8 与原查询编号',
    route1['起始点位'] === 'P8' && route1['来源查询编号'] === qid && route1['登记请求编号'] === reqId,
    JSON.stringify({ start: route1['起始点位'], q: route1['来源查询编号'], req: route1['登记请求编号'] }))
  check('路线表可见新登记行 row-1', await pageA.locator('[data-testid="row-1"]').count() === 1)
  check('面板出现「确认路线」动作', await pageA.locator(`[data-testid="confirm-request-${reqId}"]`).count() === 1)

  // 发起登记的路线页关闭（回执尚未确认写入）
  await pageA.close()

  // ---------- 10. 值班员另一窗口凭同一请求打开并确认 ----------
  const pageC = await context.newPage()
  await pageC.goto(`${BASE}/route?request=${reqId}`, { waitUntil: 'networkidle' })
  await pageC.waitForSelector(`[data-testid="route-request-card-${reqId}"]`)
  check('另一窗口凭同一请求看到原稿（终点/长度保留）',
    (await pageC.locator(`[data-testid="route-request-card-${reqId}"]`).textContent()).includes('北坡垭口终点') &&
    (await pageC.locator(`[data-testid="route-request-card-${reqId}"]`).textContent()).includes('3.2'))
  check('已生成路线时不强制弹登记框', await pageC.locator('[data-testid="create-modal"]').count() === 0)
  check('面板显示来源查询编号与实际起点 P8',
    (await pageC.locator('[data-testid="route-source-query"]').textContent()).includes(qid) &&
    (await pageC.locator('[data-testid="route-source-query"]').textContent()).includes('P8'))
  await pageC.click(`[data-testid="confirm-request-${reqId}"]`)
  await pageC.waitForSelector('[data-testid="action-message"]', { timeout: 10000 })
  const confirmMsg = (await pageC.locator('[data-testid="action-message"]').first().textContent()).trim()
  check('确认成功提示含路线已确认与查询回执', confirmMsg.includes('已确认') && confirmMsg.includes(qid), confirmMsg.slice(0, 140))
  const routesConfirmed = (await readStore(pageC, 'field-notebook:entries')).route
  check('确认结果：唯一路线状态已确认且起点 P8 / 原查询编号正确',
    routesConfirmed.length === 1 && routesConfirmed[0].status === '已确认' &&
    routesConfirmed[0]['起始点位'] === 'P8' && routesConfirmed[0]['来源查询编号'] === qid,
    JSON.stringify(routesConfirmed.map((r) => ({ id: r.id, status: r.status, start: r['起始点位'], q: r['来源查询编号'] }))))
  const sessionsMap = await readStore(pageC, 'field-notebook:query-sessions')
  const qSession = sessionsMap.site.find((s) => s.id === qid)
  check('原查询记下路线引用回执（实际起点 P8、路线编号）',
    qSession.receipts.length === 1 && qSession.receipts[0].kind === 'route-confirmed' &&
    qSession.receipts[0].startPoint === 'P8' && qSession.receipts[0].routeNo === route1['登记编号'],
    JSON.stringify(qSession.receipts))
  check('确认成功未改写北坡清单快照（P7/P8 仍是查询当时状态）',
    qSession.resultIds.join(',') === '101,102' &&
    qSession.snapshot.map((r) => r.status).join(',') === '待确认,待确认' &&
    qSession.snapshot.map((r) => r['路径编号']).join(',') === 'P7,P8')

  // ---------- 11. 重送幂等：只得一条路线 ----------
  await pageC.click(`[data-testid="resume-request-${reqId}"]`)
  await pageC.waitForSelector('[data-testid="create-modal"]')
  await pageC.click('[data-testid="submit-create"]')
  await pageC.waitForSelector('[data-testid="action-message"]', { timeout: 10000 })
  const dupMsg = (await pageC.locator('[data-testid="action-message"]').first().textContent()).trim()
  check('同一请求重送返回幂等提示', dupMsg.includes('重送不会重复创建') || dupMsg.includes('已经生成路线'), dupMsg.slice(0, 120))
  const routesResend = (await readStore(pageC, 'field-notebook:entries')).route
  check('重送后仍只有一条路线', routesResend.length === 1, `count=${routesResend.length}`)
  const qSession2 = (await readStore(pageC, 'field-notebook:query-sessions')).site.find((s) => s.id === qid)
  check('回执不重复追加', qSession2.receipts.length === 1, `receipts=${qSession2.receipts.length}`)
  // 对已确认路线再点确认也是幂等
  await pageC.click('[data-testid="action-1-确认路线"]').catch(() => {})
  await sleep(300)
  const qSession3 = (await readStore(pageC, 'field-notebook:query-sessions')).site.find((s) => s.id === qid)
  check('重复确认已确认路线不产生新回执/新路线', qSession3.receipts.length === 1 &&
    (await readStore(pageC, 'field-notebook:entries')).route.length === 1)

  // ---------- 12. 不能确认分支：保留原稿，返回原查询按同一次登记续办 ----------
  const pageD = await context.newPage()
  await pageD.goto(`${BASE}/site`, { waitUntil: 'networkidle' })
  await pageD.waitForSelector('[data-testid="query-session-bar"]')
  await pageD.waitForSelector('[data-testid="carry-to-route-102"]')
  await pageD.click('[data-testid="carry-to-route-102"]')
  await pageD.waitForURL(/\/route\?request=RR-ROUTE-\d{4}/)
  const reqId2 = new URL(pageD.url()).searchParams.get('request')
  check('第二次登记请求编号不同', reqId2 !== reqId, reqId2)
  await pageD.waitForSelector('[data-testid="create-modal"]')
  check('第二个请求起点仍是 P8', await pageD.locator('[data-testid="create-起始点位"]').inputValue() === 'P8')
  await pageD.fill('[data-testid="create-终止点位"]', '东沟终点')
  await pageD.fill('[data-testid="create-路段长度"]', '1.8')
  await pageD.waitForFunction((id) => {
    const reqs = JSON.parse(localStorage.getItem('field-notebook:route-requests-v1') || '[]')
    const r = reqs.find((x) => x.id === id)
    return r && r.values['终止点位'] === '东沟终点' && r.values['路段长度'] === '1.8'
  }, reqId2, { timeout: 10000 })
  await pageD.close() // 原稿已落盘，页面关闭

  // 乙又撤回了 P8
  await pageB.bringToFront().catch(() => {})
  await pageB.click('[data-testid="action-102-撤回记录"]')
  await pageB.waitForFunction(() => {
    const data = JSON.parse(localStorage.getItem('field-notebook:entries'))
    const p8 = data.site.find((r) => r.id === 102)
    return p8 && p8.status === '已撤回'
  }, null, { timeout: 10000 })
  check('乙随后撤回 P8', (await siteRows(pageB)).find((r) => r.id === 102).status === '已撤回')

  const pageE = await context.newPage()
  await pageE.goto(`${BASE}/route?request=${reqId2}`, { waitUntil: 'networkidle' })
  await pageE.waitForSelector('[data-testid="create-modal"]')
  check('不能确认时原稿终点/长度仍在表单',
    (await pageE.locator('[data-testid="create-终止点位"]').inputValue()) === '东沟终点' &&
    (await pageE.locator('[data-testid="create-路段长度"]').inputValue()) === '1.8')
  await pageE.click('[data-testid="submit-create"]')
  await pageE.waitForSelector('[data-testid="modal-error"]', { timeout: 10000 })
  const blockedMsg = await pageE.locator('[data-testid="modal-error"]').textContent()
  check('提交被状态冲突拦截并说明 P8 已撤回、原稿保留',
    blockedMsg.includes('P8') && blockedMsg.includes('撤回') && blockedMsg.includes('保留'), blockedMsg.slice(0, 120))
  const routesBlocked = (await readStore(pageE, 'field-notebook:entries')).route
  check('冲突未产生第二条路线', routesBlocked.length === 1, `count=${routesBlocked.length}`)
  const req2Stored = (await readStore(pageE, 'field-notebook:route-requests-v1')).find((r) => r.id === reqId2)
  check('请求保留原稿且状态为 blocked',
    req2Stored.status === 'blocked' && req2Stored.values['终止点位'] === '东沟终点' && req2Stored.values['路段长度'] === '1.8')

  // 从浏览器返回原查询后按同一次登记续办
  const pageF = await context.newPage()
  await pageF.goto(`${BASE}/site`, { waitUntil: 'networkidle' })
  await pageF.waitForSelector('[data-testid="query-session-bar"]')
  await pageF.waitForSelector(`[data-testid="continue-route-request-${reqId2}"]`)
  check('原查询面板提供同一次登记的续办入口', true)
  await pageF.click(`[data-testid="continue-route-request-${reqId2}"]`)
  await pageF.waitForURL(/\/route\?request=RR-ROUTE-\d{4}/)
  await pageF.waitForSelector('[data-testid="create-modal"]')
  check('续办表单沿用同一请求的终点和长度',
    (await pageF.locator('[data-testid="create-终止点位"]').inputValue()) === '东沟终点' &&
    (await pageF.locator('[data-testid="create-路段长度"]').inputValue()) === '1.8' &&
    (new URL(pageF.url()).searchParams.get('request')) === reqId2)
  await pageF.goBack({ waitUntil: 'networkidle' }).catch(() => {})
  await pageF.waitForSelector('[data-module="site"]')
  await pageF.waitForSelector(`[data-testid="continue-route-request-${reqId2}"]`)
  check('浏览器返回原查询后续办入口仍在（同一次登记）', true)

  // ---------- 13. 重新提交南坡查询再导出 ----------
  const southInput = await pageF.locator('[data-testid="filter-区域名称"]').inputValue()
  check('返回点位后查询框仍是南坡条件', southInput === '南坡', `value=${southInput}`)
  await pageF.click('[data-testid="query"]')
  await pageF.waitForSelector('[data-testid="query-session-bar"]')
  const southQid = (await pageF.locator('[data-testid="active-query-id"]').textContent()).trim()
  check('重新提交南坡生成新查询编号 Q-SITE-0002', southQid === 'Q-SITE-0002', southQid)
  await pageF.waitForSelector('[data-testid="session-code-104"]')
  check('南坡这次实际结果是 S1(104)', (await pageF.locator('[data-testid="session-code-104"]').textContent()) === 'S1')
  const dlSouthPromise = pageF.waitForEvent('download')
  await pageF.click('[data-testid="export"]')
  const dlSouth = await dlSouthPromise
  await dlSouth.saveAs(path.join(DL_DIR, 'nanpo-new.csv'))
  const southCsv = fs.readFileSync(path.join(DL_DIR, 'nanpo-new.csv'), 'utf8')
  check('南坡导出是这次实际查询结果（含 S1，不含 P7/P8/P9）',
    southCsv.includes('S1') && southCsv.includes('南坡观测点') && !southCsv.includes('P7') && !southCsv.includes('P8') && !southCsv.includes('P9'))
  check('南坡导出文件名带新查询编号', dlSouth.suggestedFilename() === `site-${southQid}.csv`, dlSouth.suggestedFilename())

  // 北坡旧清单从原位置复查
  await pageF.click(`[data-testid="reopen-session-${qid}"]`)
  await pageF.waitForSelector(`[data-testid="active-query-id"]:has-text("${qid}")`)
  await pageF.waitForSelector('[data-testid="row-101"]')
  await pageF.waitForSelector('[data-testid="row-102"]')
  check('从查询历史原位置复查北坡旧清单：P7/P8 在，P9 不在',
    (await pageF.locator('[data-testid="row-103"]').count()) === 0 &&
    (await pageF.locator('[data-testid="active-query-id"]').textContent()).trim() === qid)
  const finalSessions = await readStore(pageF, 'field-notebook:query-sessions')
  check('会话按模块隔离存储：site 两个、route 一个',
    finalSessions.site.length === 2 && finalSessions.route.length === 1 &&
    finalSessions.site.every((s) => s.id.startsWith('Q-SITE')) &&
    finalSessions.route.every((s) => s.id.startsWith('Q-ROUTE')),
    JSON.stringify({ site: finalSessions.site.map((s) => s.id), route: finalSessions.route.map((s) => s.id) }))
  const finalRoutes = (await readStore(pageF, 'field-notebook:entries')).route
  check('全程最终只有一条路线（RR-0001 / P8 / qid / 已确认）',
    finalRoutes.length === 1 && finalRoutes[0].status === '已确认' &&
    finalRoutes[0]['起始点位'] === 'P8' && finalRoutes[0]['来源查询编号'] === qid,
    JSON.stringify(finalRoutes.map((r) => ({ id: r.id, status: r.status, start: r['起始点位'] }))))

  console.log('\n==== 场景验证汇总 ====')
} catch (error) {
  console.error('脚本异常中断:', error)
  results.push({ name: '脚本未异常', ok: false, extra: error.stack?.slice(0, 500) || String(error) })
} finally {
  const failed = results.filter((r) => !r.ok)
  console.log(`\n共 ${results.length} 项检查，通过 ${results.length - failed.length}，失败 ${failed.length}`)
  for (const r of failed) console.log(`  FAIL: ${r.name} ${r.extra}`)
  await browser.close()
  process.exit(failed.length ? 1 : 0)
}
