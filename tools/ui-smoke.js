'use strict';
/* EnvForge UI smoke by A.R.J: renders every view at desktop/tablet/phone
   sizes with hostile seeded data, checks horizontal overflow (including
   at large font size), hamburger/Back/Close navigation, redaction and
   reveal, PATH duplicates, editor preview/confirm/cancel, compare,
   backups restore preview, XSS escaping, reduced motion, frame budget,
   and saves an overview screenshot.
   Run: xvfb-run -a npx electron tools/ui-smoke.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0, checks = 0;
function check(name, cond, detail = '') {
  checks++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  if (!cond) failures++;
}

app.whenReady().then(async () => { try {
  const win = new BrowserWindow({
    width: 1180, height: 860, show: true,
    webPreferences: {
      preload: path.join(__dirname, 'ui-stub-preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
    },
  });
  await win.loadFile(path.join(__dirname, '..', 'index.html'));
  await sleep(900);
  const js = code => win.webContents.executeJavaScript(code);

  check('overview renders counts and health warnings',
    await js(`document.body.innerText.toLowerCase().includes('secrets') && document.body.innerText.includes('duplicate PATH')`));
  check('no script injection from hostile values',
    await js(`!document.querySelector('main script')`));

  const sizes = [[1180, 860], [860, 900], [700, 900], [420, 850], [360, 740]];
  const views = ['overview', 'variables', 'path', 'editor', 'compare', 'backups', 'guide', 'settings', 'pro'];
  for (const [w, h] of sizes) {
    win.setSize(w, h);
    await sleep(220);
    for (const v of views) {
      await js(`document.querySelector('[data-view="${v}"]')?.click()`);
      await sleep(120);
      const overflow = await js(
        `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth`);
      check(`no horizontal overflow ${v} @${w}px`, overflow <= 1, `overflow ${overflow}px`);
    }
  }
  win.setSize(420, 850); await sleep(220);
  await js(`document.documentElement.style.fontSize = '22px'`);
  for (const v of views) {
    await js(`document.querySelector('[data-view="${v}"]')?.click()`);
    await sleep(120);
    const overflow = await js(
      `Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth`);
    check(`no horizontal overflow ${v} @420px large font`, overflow <= 1, `overflow ${overflow}px`);
  }
  await js(`document.documentElement.style.fontSize = ''`);
  win.setSize(1180, 860); await sleep(250);

  /* Variables: redaction, search, reveal/hide. */
  await js(`document.querySelector('[data-view="variables"]').click()`);
  await sleep(200);
  check('secrets redacted, hostile value shown as text',
    await js(`document.body.innerText.includes('•••••••• (redacted)') &&
              document.body.innerText.includes('<script>alert(1)</script>') &&
              !document.body.innerText.includes('fake-revealed-value')`));
  await js(`{ const s=document.querySelector('#varSearch'); s.value='editor'; s.dispatchEvent(new Event('input',{bubbles:true})); }`);
  await sleep(150);
  check('search filters variables',
    await js(`document.querySelector('#varCount').innerText.startsWith('1 of')`));
  await js(`{ const s=document.querySelector('#varSearch'); s.value=''; s.dispatchEvent(new Event('input',{bubbles:true})); }`);
  await sleep(150);
  await js(`document.querySelector('[data-reveal="API_TOKEN"]').click()`);
  await sleep(200);
  check('explicit reveal shows the one value',
    await js(`document.body.innerText.includes('fake-revealed-value')`));
  await js(`document.querySelector('[data-reveal="API_TOKEN"]').click()`);
  await sleep(150);
  check('hide re-redacts', await js(`!document.body.innerText.includes('fake-revealed-value')`));

  /* PATH view. */
  await js(`document.querySelector('[data-view="path"]').click()`);
  await sleep(200);
  check('PATH duplicates and issues highlighted',
    await js(`document.body.innerText.includes('duplicate') &&
              document.body.innerText.includes('Directory does not exist') &&
              document.body.innerText.includes('1234 executables')`));

  /* Editor: preview modal, cancel, confirm. */
  await js(`document.querySelector('[data-view="editor"]').click()`);
  await sleep(200);
  check('editor lists files with redacted secrets',
    await js(`document.body.innerText.includes('10-base.conf') &&
              document.body.innerText.includes('managed block')`));
  await js(`document.querySelector('#editName').value='STUB_VAR';
            document.querySelector('#editValue').value='hello';
            document.querySelector('#planBtn').click()`);
  await sleep(250);
  check('preview modal shows exact line',
    await js(`!document.querySelector('#modalWrap').hidden &&
              document.querySelector('#modalBody').innerText.includes('STUB_VAR=hello')`));
  await js(`document.querySelector('#modalCancel').click()`);
  await sleep(200);
  check('cancel closes modal and reports nothing written',
    await js(`document.querySelector('#modalWrap').hidden &&
              document.querySelector('#toast').innerText.includes('Nothing was written')`));
  await js(`document.querySelector('#planBtn').click()`);
  await sleep(250);
  await js(`document.querySelector('#modalConfirm').click()`);
  await sleep(350);
  check('confirm reports success with backup name',
    await js(`document.querySelector('#toast').innerText.includes('backup')`));

  /* Compare. */
  await js(`document.querySelector('[data-view="compare"]').click()`);
  await sleep(150);
  await js(`document.querySelector('#cmpLoadCurrent').click();
            document.querySelector('#cmpLoadSaved').click();
            document.querySelector('#cmpBtn').click()`);
  await sleep(200);
  check('compare loads current/saved and reports differences',
    await js(`document.querySelector('#cmpResult').innerText.includes('Only in A') &&
              document.querySelector('#cmpResult').innerText.includes('/opt/bin')`));

  /* Backups restore preview. */
  await js(`document.querySelector('[data-view="backups"]').click()`);
  await sleep(150);
  await js(`document.querySelector('[data-restore="0"]').click()`);
  await sleep(250);
  check('restore preview opens',
    await js(`!document.querySelector('#modalWrap').hidden &&
              document.querySelector('#modalTitle').innerText.includes('restore')`));
  await js(`document.querySelector('#modalCancel').click()`);
  await sleep(150);

  /* Guide, settings reduced motion, Pro placeholder. */
  await js(`document.querySelector('[data-view="guide"]').click()`);
  await sleep(150);
  check('guide renders', await js(`document.body.innerText.includes('secret redaction')`));
  await js(`document.querySelector('[data-view="settings"]').click()`);
  await sleep(150);
  await js(`document.querySelector('#optMotion').checked=true;
            document.querySelector('#saveSettings').click()`);
  await sleep(200);
  check('reduced motion setting applies',
    await js(`document.body.classList.contains('reduced-motion')`));
  await js(`document.querySelector('[data-view="pro"]').click()`);
  await sleep(150);
  check('pro placeholder is honest (no checkout/wallet)',
    await js(`document.body.innerText.includes('no checkout, no wallet address')`));

  /* Hamburger drawer + Back. */
  await js(`document.querySelector('#hamburger').click()`);
  await sleep(200);
  check('hamburger opens drawer',
    await js(`!document.querySelector('#drawer').hidden &&
              document.querySelector('#hamburger').getAttribute('aria-expanded')==='true'`));
  await js(`document.querySelector('#drawerClose').click()`);
  await sleep(150);
  check('drawer Close works', await js(`document.querySelector('#drawer').hidden`));
  await js(`document.querySelector('#backBtn').click()`);
  await sleep(200);
  check('Back returns to previous view',
    await js(`!document.querySelector('#view-settings').hidden`));

  /* Animation frame budget: 60 rAF frames should average under 50 ms. */
  const frameMs = await js(`new Promise(resolve => {
    let frames = 0; const t0 = performance.now();
    const tick = () => { if (++frames >= 60) resolve((performance.now() - t0) / 60);
                         else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  })`);
  check('animation frame budget', frameMs < 50, `${frameMs.toFixed(1)} ms/frame`);

  /* Overview screenshot for visual inspection. */
  await js(`document.querySelector('[data-view="overview"]').click()`);
  await sleep(400);
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(__dirname, '..', 'ui-smoke-overview.png'), image.toPNG());
  check('overview screenshot saved', fs.existsSync(path.join(__dirname, '..', 'ui-smoke-overview.png')));

  console.log(`\nUI smoke: ${checks - failures}/${checks} passed`);
  app.exit(failures ? 1 : 0);
  } catch (e) { console.error('UI smoke error:', e && e.message); app.exit(1); }
});
