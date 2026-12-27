'use strict';
/* EnvForge UI smoke — A.R.J: renders every view at desktop/tablet/phone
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

  /* Final batch: audit, import preview, PATH cleanup, A.R.J footer. */
  await js(`document.querySelector('[data-view="editor"]').click()`);
  await sleep(150);
  check('cross-file audit renders',
    await js(`document.querySelector('#auditBody').innerText.includes('secret-looking')`));
  await js(`document.querySelector('#importText').value='IMPORTED_ONE=1\\nIMPORTED_TWO=2';
            document.querySelector('#importBtn').click()`);
  await sleep(250);
  check('import preview modal shows both variables',
    await js(`!document.querySelector('#modalWrap').hidden &&
              document.querySelector('#modalBody').innerText.includes('IMPORTED_ONE=1') &&
              document.querySelector('#modalBody').innerText.includes('IMPORTED_TWO=2')`));
  await js(`document.querySelector('#modalCancel').click()`);
  await sleep(150);
  await js(`document.querySelector('#editName').value='';
            document.querySelector('#editValue').value='';
            document.querySelector('[data-view="path"]').click()`);
  await sleep(150);
  await js(`document.querySelector('#cleanPathBtn').click()`);
  await sleep(200);
  check('cleaned PATH proposal fills editor without duplicates or empty entries',
    await js(`!document.querySelector('#view-editor').hidden &&
              document.querySelector('#editName').value==='PATH' &&
              document.querySelector('#editValue').value==='/usr/local/bin:/usr/bin:/missing-envforge:relative/bin' &&
              document.querySelector('#editMsg').innerText.includes('Nothing is written yet')`));
  check('A.R.J footer bar attached at bottom, two link sets, no overlap with drawer',
    await js(`(() => {
      const footer = document.querySelector('.arj-footer');
      const fr = footer.getBoundingClientRect();
      const sets = document.querySelectorAll('.arj-links').length;
      document.querySelector('#hamburger').click();
      const dr = document.querySelector('#drawer').getBoundingClientRect();
      const ok = sets === 2 && Math.abs(fr.bottom - window.innerHeight) <= 1 &&
        dr.bottom <= fr.top + 1 &&
        footer.innerText.includes('© A.R.J');
      document.querySelector('#drawerClose').click();
      return ok;
    })()`));
  check('footer icons load',
    await js(`[...document.querySelectorAll('.arj-footer img')].every(i => i.complete && i.naturalWidth > 0)`));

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

  // Overflow audit (2026-12-17): hostile long labels/numbers/paths/env
  // values in every view at 800x600/1024x768/1280x800, default + 22px
  // root font. Asserts document overflow <=1px, no element bbox beyond
  // the viewport, leaf text fits its container (ellipsis/scroll
  // wrappers allowed), and big numbers/timers stay inside their card.
  {
    const views = await js(`[...new Set([...document.querySelectorAll('[data-view]')].map(e => e.dataset.view))]`);
    const inject = `(() => { const LONG = 'UNBREAKABLE_' + 'X'.repeat(90);
      const PATH = '/home/user/' + 'verylongdirectoryname/'.repeat(6) + 'file-with-an-extremely-long-name.conf';
      document.querySelectorAll('body *').forEach(el => {
        if (el.children.length || ['SCRIPT','STYLE','OPTION','INPUT','TEXTAREA','SELECT','SVG','PATH','CANVAS','IMG','BR'].includes(el.tagName)) return;
        const t = (el.textContent || '').trim(); if (!t || el.dataset.hostile) return; el.dataset.hostile = 1;
        if (/^[\\d.,:%+\\-\\s\\/]+$/.test(t) && /\\d/.test(t)) el.textContent = '123,456,789,012,345';
        else if (el.closest('code,pre') || /[\\/=]/.test(t)) el.textContent = t + ' ' + PATH + '=' + LONG;
        else el.textContent = t + ' ' + LONG; });
      document.querySelectorAll('input,textarea').forEach(i => {
        if (i.type !== 'checkbox' && i.type !== 'radio' && !i.dataset.hostile) {
          i.dataset.hostile = 1; i.value = '/home/user/' + 'verylongdirectoryname/'.repeat(5) + 'x.conf'; } });
      return true; })()`;
    const audit = `(() => { const vw = document.documentElement.clientWidth; const out = [];
      const docOv = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - vw;
      if (docOv > 1) out.push('doc-overflow ' + docOv + 'px');
      const scrollAnc = el => { let p = el.parentElement;
        while (p && p !== document.body) { if (['auto','scroll'].includes(getComputedStyle(p).overflowX)) return true; p = p.parentElement; } return false; };
      const clipAnc = el => { let p = el.parentElement;
        while (p && p !== document.body) { if (['hidden','clip'].includes(getComputedStyle(p).overflowX)) return true; p = p.parentElement; } return false; };
      const vis = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[hidden]'); };
      document.querySelectorAll('body *').forEach(el => {
        if (!vis(el) || el.classList.contains('sr') || el.id === 'sparkCanvas') return;
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        const name = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') +
          (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
        if ((r.right > vw + 1 || r.left < -1) && !scrollAnc(el) && s.position !== 'fixed' &&
            ((el.textContent || '').trim() || !clipAnc(el)))
          out.push('bbox ' + name + ' ' + Math.round(r.left) + '-' + Math.round(r.right) + ' vw ' + vw);
        if (!el.children.length && (el.textContent || '').trim() && !['SCRIPT','STYLE'].includes(el.tagName)) {
          const ell = s.textOverflow === 'ellipsis' && ['hidden','clip'].includes(s.overflowX);
          if (!ell && !scrollAnc(el) && s.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
            out.push('text-fit ' + name + ' ' + el.scrollWidth + '>' + el.clientWidth);
          if (s.overflowY === 'hidden' && !ell && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 4)
            out.push('vclip ' + name + ' ' + el.scrollHeight + '>' + el.clientHeight);
          const box = el.closest('.card,.panel,.list-row,.shortcut-row,.step-row,.audit-row,.alert-row,.proc-card,.stat,.sysctl-card,.env-row,.var-row,li');
          if (box && box !== el && !scrollAnc(el)) { const c = box.getBoundingClientRect();
            if (r.right > c.right + 1 || r.left < c.left - 1) out.push('leaf-in-box ' + name); }
        } });
      document.querySelectorAll('.card .value,.stat-num,.score-num,.session-timer,#sessionTimer').forEach(el => {
        if (!vis(el)) return;
        const card = el.closest('.card,.panel,.stat,.score-ring,section,article') || el.parentElement;
        if (!card) return; const r = el.getBoundingClientRect(), c = card.getBoundingClientRect();
        if (r.left < c.left - 1 || r.right > c.right + 1) out.push('bignum-in-card ' + (el.className || el.id));
        if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden')
          out.push('bignum-scroll ' + (el.className || el.id)); });
      return out; })()`;
    for (const font of [0, 22]) for (const [w, h] of [[800, 600], [1024, 768], [1280, 800]]) {
      win.setSize(w, h); await sleep(120);
      await js(font ? `document.documentElement.style.fontSize = '22px'`
                    : `document.documentElement.style.fontSize = ''`);
      const bad = [];
      for (const v of views) {
        await js(`document.querySelector('[data-view="${v}"]')?.click()`); await sleep(70);
        await js(inject); await sleep(30);
        await js(`(() => { const sp = document.querySelector('#sessionPanel');
          if (sp && '${v}' === 'boost') { sp.hidden = false;
            const t = document.querySelector('#sessionTimer'); if (t) t.textContent = '127:59:59'; } })()`);
        const fails = await js(audit);
        if (fails.length) bad.push(v + ': ' + fails.slice(0, 3).join('; '));
      }
      check(`overflow audit hostile @${w}x${h} font${font || 'def'}`, bad.length === 0, bad.join(' | '));
    }
    // Hostile modal pass at 800x600 / 22px.
    win.setSize(800, 600); await sleep(120);
    await js(`document.documentElement.style.fontSize = '22px'`);
    await js(`document.querySelectorAll('.modal-wrap,.modal,[id*="modal" i]').forEach(m => {
      let p = m; while (p && p !== document.body) { if (p.hidden) p.hidden = false; p = p.parentElement; } })`);
    await js(inject); await sleep(80);
    const modalFails = await js(audit);
    check('overflow audit hostile modal @800x600 font22', modalFails.length === 0,
      modalFails.slice(0, 4).join('; '));
    await js(`document.documentElement.style.fontSize = ''`);
  }

  console.log(`\nUI smoke: ${checks - failures}/${checks} passed`);
  app.exit(failures ? 1 : 0);
  } catch (e) { console.error('UI smoke error:', e && e.message); app.exit(1); }
});
