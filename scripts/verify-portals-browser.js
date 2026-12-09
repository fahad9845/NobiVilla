const {chromium}=require('@playwright/test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
require('dotenv').config({path:require('node:path').join(__dirname,'../.env.portals.local')});
(async()=>{
 const browser=await chromium.launch({headless:true});const errors=[];
 const base=process.env.PORTAL_TEST_URL||'http://localhost:8081';
 await fs.mkdir('test-results',{recursive:true});
 try{
  for(const prefix of ['owner','admin']){
   const context=await browser.newContext({viewport:{width:1440,height:1000}});const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/login')){const data=new URLSearchParams(req.postData());console.log(prefix+' submitted credential matches configuration:',data.get('password')===process.env[prefix.toUpperCase()+'_SEED_PASSWORD']);}});
   await page.goto(base+'/'+prefix+'/login');await page.screenshot({path:'test-results/'+prefix+'-login.png',fullPage:true});
   await page.getByLabel('Username or email').fill('invalid-portal-user');await page.locator('input[name=password]').fill('Invalid-password!');await page.getByRole('button',{name:'Sign in'}).click();await page.locator('.notice.error').waitFor();assert.ok(page.url().endsWith('/'+prefix+'/login'));
   await page.getByLabel('Username or email').fill(process.env[prefix.toUpperCase()+'_SEED_EMAIL']||prefix+'@nobivilla.example');await page.locator('input[name=password]').fill(process.env[prefix.toUpperCase()+'_SEED_PASSWORD']);
   await page.getByRole('button',{name:'Show password'}).click();assert.equal(await page.locator('input[name=password]').getAttribute('type'),'text');
   await page.getByRole('button',{name:'Hide password'}).click();if(prefix==='owner')await page.getByLabel('Remember me for 7 days').check();
   await page.getByRole('button',{name:'Sign in'}).click();await page.waitForURL('**/'+prefix+'/dashboard').catch(async error=>{await page.screenshot({path:'test-results/'+prefix+'-login-failure.png',fullPage:true});console.log('Login failure:',page.url(),await page.locator('.notice').allTextContents());throw error;});
   await page.reload();assert.ok(page.url().endsWith('/'+prefix+'/dashboard'));
   await page.getByRole('button',{name:'Menu',exact:false}).click();assert.ok(await page.locator('.portal-shell').evaluate(n=>n.classList.contains('sidebar-collapsed')));await page.getByRole('button',{name:'Menu',exact:false}).click();
   const theme=page.locator('.theme-toggle');assert.equal(await theme.evaluate(n=>Math.round(n.getBoundingClientRect().width)),36);await theme.click();const dark=await page.locator('html').evaluate(n=>n.classList.contains('dark'));await page.reload();assert.equal(await page.locator('html').evaluate(n=>n.classList.contains('dark')),dark);await theme.click();
   const cookies=await context.cookies();const cookie=cookies.find(c=>c.name==='nobivilla.sid');assert.ok(cookie.httpOnly);assert.equal(cookie.sameSite,'Lax');if(prefix==='owner')assert.ok(cookie.expires>0);else assert.equal(cookie.expires,-1);
   await page.screenshot({path:'test-results/'+prefix+'-dashboard-desktop.png',fullPage:true});
   const links=await page.locator('.portal-sidebar nav a').evaluateAll(nodes=>nodes.map(a=>a.getAttribute('href')));
   for(const href of links){const result=await page.goto(base+href);assert.equal(result.status(),200,href);await page.locator('h1').waitFor();}
   await page.goto(base+'/'+prefix+'/dashboard?section='+ (prefix==='owner'?'settings':'profile'));
   if(prefix==='owner'){
    await page.getByRole('button',{name:'Save platform settings'}).click();await page.locator('#confirm-dialog').waitFor({state:'visible'});await page.getByRole('button',{name:'Keep current state'}).click();
   }
   await page.setViewportSize({width:390,height:844});await page.goto(base+'/'+prefix+'/dashboard');
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.screenshot({path:'test-results/'+prefix+'-dashboard-mobile.png',fullPage:true});
   await page.getByRole('button',{name:'Menu'}).click();await page.locator('.portal-sidebar.open').waitFor();await page.getByRole('link',{name:'Change Password'}).click();await page.waitForURL('**/dashboard?section=password');
   await page.getByRole('button',{name:'Menu'}).click();await page.getByRole('button',{name:'Logout'}).click();await page.waitForURL('**/listings');
   const response=await page.goto(base+'/'+prefix+'/dashboard');assert.ok(page.url().endsWith('/'+prefix+'/login'));assert.equal(response.status(),200);
   await context.close();console.log(prefix+': login, role navigation ('+links.length+' sections), cookie security, responsive layout, password visibility, logout passed.');
  }
  assert.deepEqual(errors,[]);console.log('No browser runtime errors. Screenshots saved in test-results.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
