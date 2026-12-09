require('dotenv').config({path:require('node:path').join(__dirname,'../.env.portals.local')});
const assert = require('node:assert/strict');
const {chromium} = require('@playwright/test');
(async()=>{
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:1000}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const base=process.env.PORTAL_TEST_URL || 'http://127.0.0.1:8080';
    await page.goto(base+'/owner/login');
    await page.locator('input[name="username"]').fill('nobiowner');
    await page.locator('input[name="password"]').fill(process.env.OWNER_SEED_PASSWORD);
    await page.locator('button[type="submit"],button.primary').first().click();
    await page.waitForURL('**/owner/dashboard');
    for(const width of [1440,390]) {
      await page.setViewportSize({width,height:1000});
      for(const route of ['security','email-settings','coupons']) {
        const response=await page.goto(base+'/owner/'+route);
        assert.equal(response.status(),200,route+' page');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route+' overflow');
        await page.screenshot({path:`test-results/owner-${route}-${width}.png`,fullPage:true});
      }
    }
    assert.deepEqual(errors,[]);
    console.log('Owner security, email settings and coupon pages: desktop/mobile passed; no browser exceptions.');
  } finally {await browser.close();}
})().catch(error=>{console.error(error.message);process.exitCode=1;});
