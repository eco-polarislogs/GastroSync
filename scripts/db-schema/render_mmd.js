// Mermaid ER diyagramlarını PNG'ye çevirir (Edge + mermaid CDN)
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const DIR = process.argv[2];
const OUT = process.argv[3];
const names = process.argv.slice(4);
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new' });
  const page = await browser.newPage();
  await page.setViewport({ width: 2400, height: 1600, deviceScaleFactor: 2 });
  await page.setContent(`<!doctype html><html><head><meta charset="utf-8">
    <style>body{margin:0;background:#fff;font-family:"Segoe UI",Arial,sans-serif} #c{display:inline-block;padding:16px}</style>
    <script src="https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js"></script></head>
    <body><div id="c"></div></body></html>`, { waitUntil: 'networkidle0' });
  for (const n of names) {
    const src = fs.readFileSync(path.join(DIR, n + '.mmd'), 'utf8');
    const ok = await page.evaluate(async (src) => {
      mermaid.initialize({
        startOnLoad: false, theme: 'base', securityLevel: 'loose',
        er: { layoutDirection: 'TB', minEntityWidth: 120, entityPadding: 12, fontSize: 14, useMaxWidth: false },
        themeVariables: {
          fontFamily: 'Segoe UI, Arial, sans-serif', fontSize: '15px',
          primaryColor: '#ecfdf5', primaryBorderColor: '#047857', primaryTextColor: '#0f172a',
          lineColor: '#475569', secondaryColor: '#f8fafc', tertiaryColor: '#ffffff',
          attributeBackgroundColorOdd: '#ffffff', attributeBackgroundColorEven: '#f1f5f4',
        },
      });
      const { svg } = await mermaid.render('g' + Math.random().toString(36).slice(2), src);
      document.getElementById('c').innerHTML = svg;
      return true;
    }, src).catch((e) => { console.log('HATA', n, e.message); return false; });
    if (!ok) continue;
    const el = await page.$('#c');
    await el.screenshot({ path: path.join(OUT, `db-${n}.png`) });
    console.log('ok', n);
  }
  await browser.close();
})();
