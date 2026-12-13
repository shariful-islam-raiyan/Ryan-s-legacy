// Local headless QA capture of our own dist/ build. Software WebGL (SwiftShader):
// screenshots + console errors only -- FPS from this means nothing for a phone.
// Usage: node qa/capture.mjs [outDir] [scenario ...]   scenarios: spawn car drive cafe city
import puppeteer from '/home/hatch/workspace/cinderlight-run-fix/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../dist');
const out = path.resolve(process.argv[2] || import.meta.dirname);
const wanted = process.argv.slice(3);
const MIME = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.glb':'model/gltf-binary','.png':'image/png'};
const server = http.createServer((req,res)=>{
  let p = decodeURIComponent(req.url.split('?')[0]); if (p==='/') p='/index.html';
  const f = path.join(root,p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('nf'); }
  res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Content-Length':fs.statSync(f).size});
  fs.createReadStream(f).pipe(res);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const port = server.address().port;
const CHROME = process.env.CHROME_PATH || '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--window-size=915,412'],
  defaultViewport: { width: 915, height: 412, deviceScaleFactor: 2, isMobile: true, hasTouch: true } });
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const SCEN = {
  spawn: { url:'/', file:'01-spawn-on-foot.png' },
  car:   { url:'/?spawn=car', file:'02-in-car.png' },
  // Hold GAS until the car is really moving (software WebGL runs game time
  // far slower than wall time, so a fixed sleep would shoot a parked car).
  // City-road driving: QA-teleport the car onto the cafe road (z=-19 checked
  // collider-clear from x=295 east), then really hold GAS. Driving straight
  // out of the carport goes over grass/beach and the carport roof fills the
  // frame for the first seconds -- noted in QA_REPORT, not hidden by this.
  drive: { url:'/?spawn=cafe', file:'03-driving.png', act: async (page)=>{
      await page.evaluate(()=>{ const g=window.__game, S=g.state;
        Object.assign(S.car,{x:295,z:-19,heading:Math.PI/2,speed:0}); g.enterCar(); g.teleport(295,-19); });
      await sleep(1500);
      await page.keyboard.down('KeyW');
      await page.waitForFunction(()=>Math.abs(window.__game.state.car.speed) > 10, {timeout:180000}).catch(()=>{});
    } },
  medium:{ url:'/', file:'06-spawn-medium-shadows.png', act: async (page)=>{
      await page.evaluate(()=>window.__game.setQuality('Medium')); } },
  loading:{ url:'/', file:'00-loading.png', early:true },
  cafe:  { url:'/?spawn=cafe', file:'04-mira-cafe.png' },
  pause: { url:'/', file:'05-pause-menu.png', act: async (page)=>{ await page.keyboard.press('Escape'); await sleep(400); } },
  mediumcafe:{ url:'/?spawn=cafe', file:'07-cafe-medium-shadows.png', act: async (page)=>{
      await page.evaluate(()=>window.__game.setQuality('Medium')); } },
};
fs.mkdirSync(out,{recursive:true});
const report = {};
for (const [name,s] of Object.entries(SCEN)) {
  if (wanted.length && !wanted.includes(name)) continue;
  const page = await browser.newPage();
  const errors=[], warns=[];
  page.on('console', m=>{ if(m.type()==='error') errors.push(m.text()); if(m.type()==='warning') warns.push(m.text()); });
  page.on('pageerror', e=>errors.push('PAGEERROR '+e.message));
  page.on('requestfailed', r=>errors.push('REQFAIL '+r.url()));
  const t0=Date.now();
  if (s.early) { // hold the GLBs back so the loading screen is really on screen
    await page.setRequestInterception(true);
    page.on('request', async (r)=>{ if (r.url().endsWith('.glb')) await sleep(25000); r.continue().catch(()=>{}); });
  }
  await page.goto(`http://127.0.0.1:${port}${s.url}`, {waitUntil:'load', timeout:120000});
  const settle = async () => { // nothing loading, chunk set stable
    let prev='';
    for (let i=0;i<60;i++){ await sleep(700);
      const cur = await page.evaluate(()=>JSON.stringify([[...window.__game.state.loaded.keys()].sort(), window.__game.state.loadingIds.size]));
      if (cur===prev && JSON.parse(cur)[1]===0) break; prev=cur; } };
  if (s.early) { await page.waitForFunction(()=>!!window.__game, {timeout:60000}); await sleep(1200); }
  else {
    await page.waitForFunction(()=>window.__game?.ready===true || window.__game?.error, {timeout:180000});
    await settle();
    if (s.act) { await s.act(page); if (name !== 'drive') await settle(); }
  }
  await sleep(600);
  await page.screenshot({path:path.join(out,s.file)});
  report[name] = await page.evaluate(()=>{ const g=window.__game, S=g.state; return {
    ready:g.ready, error:g.error||null, carFallback:!!g.carFallback, mode:S.mode, quality:S.quality,
    player:{x:+S.player.x.toFixed(2),z:+S.player.z.toFixed(2),heading:+S.player.heading.toFixed(3)},
    car:{x:+S.car.x.toFixed(2),z:+S.car.z.toFixed(2),heading:+S.car.heading.toFixed(3),speed:+S.car.speed.toFixed(2)},
    camYaw:+S.camYaw.toFixed(3), loadedChunks:[...S.loaded.keys()].sort(), failed:[...S.failedIds],
    colliders:S.colliders.length, bounds:S.bounds.map(n=>+n.toFixed(1)), time:+S.time.toFixed(1) }; });
  report[name].consoleErrors=errors; report[name].consoleWarnings=warns.slice(0,6);
  report[name].wallMs=Date.now()-t0; report[name].file=s.file;
  console.log(name, JSON.stringify(report[name]));
  await page.close();
}
fs.writeFileSync(path.join(out,'capture-report.json'), JSON.stringify(report,null,2));
await browser.close(); server.close();
