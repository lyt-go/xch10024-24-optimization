import { chromium } from 'playwright'
const browser = await chromium.launch({ headless: true, env: { ...process.env, LD_LIBRARY_PATH: '/workspace/verify/libs/usr/lib/aarch64-linux-gnu:/workspace/verify/libs/lib/aarch64-linux-gnu' } })
const page = await browser.newPage()
await page.goto('about:blank')
console.log('chromium OK', browser.version())
await browser.close()
