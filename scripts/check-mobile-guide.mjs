// Browser smoke for the real local build only. No Supabase traffic or account writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mime = { '.js':'text/javascript', '.html':'text/html', '.css':'text/css', '.svg':'image/svg+xml', '.png':'image/png' };
const server = createServer(async (req,res) => {
  try {
    const name = new URL(req.url,'http://localhost').pathname;
    const file = path.resolve(root, '.' + (name === '/' ? '/index.html' : name));
    if (!file.startsWith(root + path.sep)) throw Error('Outside test root');
    let body = await fs.readFile(file);
    if (name === '/') body = body.toString().replace(/window\.AEROVIA_CONFIG = \{[\s\S]*?\};/, 'window.AEROVIA_CONFIG = null;')
      .replace('<script src="vendor/supabase.js"></script>','');
    res.writeHead(200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream'}); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const url = 'http://127.0.0.1:' + server.address().port;
await fs.mkdir(path.join(root,'test-results'),{recursive:true});
let browser;
try {
  browser = await chromium.launch({args:['--enable-unsafe-swiftshader']});
  for (const [width,height] of [[320,568],[390,720],[412,820],[1280,800]]) {
    const mobile = width<500;
    const context = await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile,deviceScaleFactor:1,colorScheme:width===390?'dark':'light'});
    // Refuse outside test-origin requests; fonts may use their fallback.
    await context.route('**/*',route => route.request().url().startsWith(url) ? route.continue() : route.abort());
    const page = await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(String(e)));
    const $ = sel=>page.locator(sel);
    const title = async str=>page.waitForFunction(t=>document.querySelector('#guideTitle').textContent===t,str);
    try {
      await page.clock.install({time:new Date('2026-12-17T22:14:00Z')});
      await page.goto(url);
      await $('#startName').fill('Guide Test Airline');
      await $('#startFind').fill('Amsterdam');
      await $('#startList button').first().click();
      await page.waitForTimeout(200);
      await page.screenshot({path:path.join(root,'test-results',width+'-found.png')});
      await $('#startGo').click();
      await title('Welcome, airline manager');
      await $('#guideAction').click(); await title('Your world map');
      await $('#guideAction').click(); await title('Dispatch your first flight');
      await $('#jobRadius button').last().click();
      await $('#jobList .fly:visible').first().waitFor({timeout:15000});
      if(mobile){
        await page.waitForFunction(()=>document.querySelector('#panel-jobs').classList.contains('wide'));
        let panel = await $('#panel-jobs').boundingBox(), nav = await $('.tabs').boundingBox(), guide = await $('#flightGuide').boundingBox();
        assert.ok(panel.y >= guide.y+guide.height-1, 'panel clear of coach');
        assert.ok(panel.y+panel.height <= nav.y+1,'panel clear of nav');
        assert.ok(nav.height <= 70,'compact nav');
        assert.ok(await $('#panel-jobs .scroll').evaluate(n=>n.scrollWidth<=n.clientWidth+1),'job list has no horizontal overflow');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no document overflow');
        await $('#jobList .fly.guide-target').first().waitFor({timeout:5000});
        await page.screenshot({path:path.join(root,'test-results',width+'-jobs.png')});
        await $('#jobWide').click(); assert.equal(await $('#panel-jobs').evaluate(n=>n.classList.contains('wide')),false);
        await $('#jobWide').click(); assert.equal(await $('#panel-jobs').evaluate(n=>n.classList.contains('wide')),true);
        await $('#jobAdvanced').click();
        assert.equal(await $('#jobFind').isVisible(),true);
        await $('#jobProfit').click();
        assert.equal(await $('#jobList .pay b.bad').count(),0);
        await $('#jobHome').click();
        assert.ok(await $('#jobList .job:not(.gone) .dest').evaluateAll(nodes=>nodes.every(n=>n.textContent==='Amsterdam')));
        await $('#jobClear').click();
        assert.equal(await $('#jobHome').getAttribute('aria-pressed'),'false');
        await $('#jobAdvanced').click();
      }
      const planned = $('#jobList .recommended .go').first();
      await planned.waitFor(); await $('#guideRoute').click();
      await $('#routeBrief').waitFor();
      assert.match(await $('#briefRoute').innerText(), /[A-Z]{3} → [A-Z]{3}/);
      assert.ok(await $('#briefFly').isEnabled());
      await page.waitForTimeout(350);
      await page.screenshot({path:path.join(root,'test-results',width+'-preview.png')});
      await $('#backJobs').click();
      await $('#panel-jobs').waitFor();
      // Merely visiting a later tab must not skip the actual dispatch.
      await $('#tab-fleet').click(); await title('Dispatch your first flight');
      await $('#guideAction').click();
      await $('#jobList .recommended .go').first().click(); await $('#briefFly').click();
      await title('Your aircraft is on its way');
      await page.reload(); await title('Grow your airline carefully');
      await page.screenshot({path:path.join(root,'test-results',width+'-fleet.png')});
      await $('#guideAction').click(); await title('Get to know your airport');
      await $('#bldList [data-b=gates]').click(); await title('Buildings and facilities');
      await page.screenshot({path:path.join(root,'test-results',width+'-airport.png')});
      await $('#guideAction').click(); await title('Contracts and reputation');
      await $('#guideAction').click();
      await page.waitForFunction(()=>['See your first earnings','Your airline is ready'].includes(document.querySelector('#guideTitle').textContent));
      if(await $('#guideTitle').textContent()==='See your first earnings') await page.clock.fastForward(20*60*1000);
      await title('Your airline is ready');
      await page.screenshot({path:path.join(root,'test-results',width+'-arrival.png')});
      await $('#guideAction').click(); await $('#flightGuide').waitFor({state:'hidden'});
      await page.reload(); await $('#hCash').waitFor();
      await page.waitForFunction(()=>document.querySelector('#hCash').textContent.length>0);
      assert.equal(await $('#flightGuide').isHidden(),true);
      await $('#tab-settings').click();
      await $('[data-do=guide]').click();
      await title('Welcome, airline manager');
      await $('#guidePause').click();
      await $('#flightGuide').waitFor({state:'hidden'});
      if (mobile) {
        await page.setViewportSize({width:height,height:width});
        await $('#tab-jobs').click();
        await $('#jobAdvanced').click();
        await $('#jobFind').fill('Amsterdam');
        await $('#jobClear').click();
        await $('#jobAdvanced').click();
        await page.screenshot({path:path.join(root,'test-results',width+'-landscape.png')});
      }
      assert.deepEqual(errors,[],'no unhandled browser errors');
      console.log('PASS',width+'x'+height);
    } catch (e) {
      await page.screenshot({path:path.join(root,'test-results',width+'-failure.png')}).catch(()=>{});
      console.error('FAIL',width+'x'+height,errors);
      throw e;
    } finally { await context.close(); }
  }
} finally {
  if(browser) await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
