// Сборка обеих версий: русская (appfita.ru, _site) и английская (fita.fit,
// _site-en). Проверяем SEO-разметку, ссылки, аналитику и что в английской
// версии не осталось русского (правовые документы там — английская редакция).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { loadContent } from '../scripts/content-pages.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const build = (env = {}) =>
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: ROOT, env: { ...process.env, FITA_LOCALE: '', FITA_HREFLANG: '', FITA_APP_REFERRAL_LINK: '', FITA_ANALYTICS: '', FITA_API_ORIGIN: '', FITA_RELEASES_ORIGIN: '', FITA_BUILD_OFFLINE: '1', ...env }, stdio: 'pipe' });
const read = (dir, f) => fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
const CYR = /[А-Яа-яЁё]/;
const hrefs = (html) => [...new Set([...html.matchAll(/<(?:a|link)\b[^>]*?\shref="([^"]+)"/g)].map((m) => m[1]).filter((h) => !h.startsWith('/assets/') && !h.startsWith('/favicon')))].sort();
const jsonLd = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const scriptTag = (html, name) => (html.match(new RegExp(`<script src="/assets/js/${name}\\.[0-9a-f]+\\.js"[^>]*>`)) || [null])[0];

build({ FITA_LOCALE: 'ru' });
build();
const PAGES = ['index.html', 'space.html', 'privacy.html', 'consent.html', 'terms.html', 'delete-account.html', 'delete-data.html', '404.html'];
const ru = Object.fromEntries(PAGES.map((f) => [f, read('_site', f)]));
const en = Object.fromEntries(PAGES.map((f) => [f, read('_site-en', f)]));

test('built short invite redirects preserve campaign tags and anchors, with the path code taking priority', () => {
  for (const site of [ru, en]) {
    const script = [...site['404.html'].matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('location.replace'));
    assert.ok(script, '404 redirect exists in both builds');
    for (const [input, expected] of [
      ['/r/SPRING26?utm_source=Telegram&utm_medium=post&utm_campaign=launch&utm_term=fit&utm_content=bio&ref=WRONG#download', '/?utm_source=Telegram&utm_medium=post&utm_campaign=launch&utm_term=fit&utm_content=bio&ref=SPRING26#download'],
      ['/r/SPRING26/', '/?ref=SPRING26'],
      ['/space/?utm_source=telegram#download', '/space?utm_source=telegram#download'],
      ['/r/invalid-code?utm_source=telegram', null],
    ]) {
      let redirected = null;
      const url = new URL(input, 'https://appfita.ru');
      const location = {pathname:url.pathname,search:url.search,hash:url.hash,replace:value=>{redirected=value;}};
      vm.runInNewContext(script, {location,URLSearchParams});
      assert.equal(redirected, expected, input);
    }
  }
});

test('контент: короткие EN-сниппеты и единый русский бренд', () => {
  for (const file of fs.readdirSync(path.join(ROOT, '_site-en')).filter(f => f.endsWith('.html'))) {
    const description = read('_site-en', file).match(/<meta name="description" content="([^"]*)"/);
    if (description) assert.ok(description[1].length <= 155, `${file}: description`);
  }
  for (const page of loadContent(ROOT)) {
    assert.ok(page.en.description.length <= 155, `${page.id}: description`);
    assert.ok(page.en.title.length <= 60, `${page.id}: title`);
    assert.doesNotMatch(JSON.stringify(page.ru), /\bFITA\b/, page.id);
  }
});

test('русская версия: appfita.ru, без hreflang по умолчанию', () => {
  assert.match(ru['index.html'], /<html lang="ru">/);
  assert.match(ru['index.html'], /<link rel="canonical" href="https:\/\/appfita.ru\/">/);
  for (const f of PAGES) assert.doesNotMatch(ru[f], /hreflang|fita\.fit/, f);
  assert.equal(read('_site', 'CNAME').trim(), 'appfita.ru');
});

test('английская версия: lang, canonical, OG, hreflang, JSON-LD', () => {
  for (const [f, p] of [['index.html', '/'], ['space.html', '/space']]) {
    const h = en[f];
    assert.match(h, /<html lang="en">/, f);
    assert.ok(h.includes(`<link rel="canonical" href="https://fita.fit${p}">`), f);
    assert.ok(h.includes(`<meta property="og:url" content="https://fita.fit${p}">`), f);
    assert.ok(h.includes('<meta property="og:locale" content="en_US">'), f);
    assert.ok(h.includes(`<link rel="alternate" hreflang="ru" href="https://appfita.ru${p}">`), f);
    assert.ok(h.includes(`<link rel="alternate" hreflang="en" href="https://fita.fit${p}">`), f);
    assert.ok(h.includes(`<link rel="alternate" hreflang="x-default" href="https://fita.fit${p}">`), f);
    assert.doesNotMatch(h, /og:image" content="https:\/\/appfita/, f);
  }
  const ld = jsonLd(en['index.html'])['@graph'];
  assert.ok(ld.every((n) => !n.url || n.url.startsWith('https://fita.fit/')));
  const faq = ld.find((n) => n['@type'] === 'FAQPage');
  assert.equal(faq.inLanguage, 'en');
  assert.equal(faq.mainEntity.length, jsonLd(ru['index.html'])['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity.length);
  assert.ok(!CYR.test(JSON.stringify(ld)));
  assert.match(en['404.html'], /<meta name="robots" content="noindex">/);
});

test('English build: legal documents are English, canonical on fita.fit, listed in the sitemap', () => {
  const sitemap = read('_site-en', 'sitemap.xml');
  for (const f of ['privacy', 'consent', 'terms']) {
    const h = en[`${f}.html`];
    assert.match(h, /<html lang="en">/, f);
    assert.ok(h.includes(`<link rel="canonical" href="https://fita.fit/${f}">`), f);
    assert.ok(h.includes(`<meta property="og:url" content="https://fita.fit/${f}">`), f);
    assert.doesNotMatch(h, /<title>[^<]*in Russian/, f);
    assert.doesNotMatch(h, /Russian only|<div id="view-[a-z]+" lang="ru"/, f);
    assert.doesNotMatch(h, /rel="alternate" hreflang/, f);
    // the document body is the English edition from i18n/legal/en
    const doc = (s) => s.slice(s.indexOf('<main class="policy">'), s.indexOf('</main>') + '</main>'.length);
    assert.equal(doc(h), fs.readFileSync(path.join(ROOT, 'i18n', 'legal', 'en', `${f}.html`), 'utf8').trim(), f);
    assert.ok(!CYR.test(doc(h)), f);
    assert.doesNotMatch(doc(h), /to be confirmed|\[AI provider|FITA only reads it|Yandex AI Studio/i, f);
    assert.match(doc(h), /mailto:mail@proapp\.uk/, f);
    const updated = doc(h).match(/<time datetime="(\d{4}-\d{2}-\d{2})">/);
    assert.ok(updated, f);
    assert.ok(sitemap.includes(`<loc>https://fita.fit/${f}</loc><lastmod>${updated[1]}</lastmod>`), f);
  }
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), ['https://fita.fit/', 'https://fita.fit/space', 'https://fita.fit/privacy', 'https://fita.fit/consent', 'https://fita.fit/terms', 'https://fita.fit/delete-account', 'https://fita.fit/delete-data', ...loadContent(ROOT).map(p => `https://fita.fit/${p.slug}`)]);
  assert.doesNotMatch(read('_site-en', 'llms.txt'), /hosted in Russia|in Russian only/i);
});

test('deletion pages are public, name FITA, and take requests at the published mailbox', () => {
  const sitemapEn = read('_site-en', 'sitemap.xml');
  const sitemapRu = read('_site', 'sitemap.xml');
  for (const [file, pathName, subject] of [
    ['delete-account.html', 'delete-account', 'Delete%20my%20FITA%20account'],
    ['delete-data.html', 'delete-data', 'Delete%20my%20FITA%20data'],
  ]) {
    const enDoc = (s) => s.slice(s.indexOf('<main class="policy">'), s.indexOf('</main>') + '</main>'.length);
    const en = read('_site-en', file);
    const ru = read('_site', file);
    assert.match(en, /<html lang="en">/, file);
    assert.ok(en.includes(`<link rel="canonical" href="https://fita.fit/${pathName}">`), file);
    assert.equal(enDoc(en), fs.readFileSync(path.join(ROOT, 'i18n', 'legal', 'en', `${pathName}.html`), 'utf8').trim(), file);
    assert.ok(!CYR.test(enDoc(en)), file);
    assert.match(enDoc(en), /FITA/, file);
    for (const html of [en, ru]) {
      const expected = 'mailto:fitafitnessapp@gmail.com?subject=' + subject;
      const links = [...html.matchAll(/href="(mailto:[^"]+\?subject=[^"]+)"/g)].map(m => m[1]);
      assert.deepEqual(links, [expected, expected], file);
    }
    assert.match(enDoc(en), /<time datetime="2027-01-01">/, file);
    assert.ok(sitemapEn.includes(`<loc>https://fita.fit/${pathName}</loc><lastmod>2027-01-01</lastmod>`), file);
    assert.ok(sitemapRu.includes(`<loc>https://appfita.ru/${pathName}</loc><lastmod>2027-01-01</lastmod>`), file);
    assert.doesNotMatch(en, /<script src="\/assets\/js\/analytics/, file);
  }
  assert.match(read('_site-en', 'privacy.html'), /href="\/delete-account"/);
  assert.match(read('_site-en', 'privacy.html'), /href="\/delete-data"/);
  assert.match(read('_site', 'privacy.html'), /href="\/delete-account"/);
  assert.match(read('_site', 'privacy.html'), /href="\/delete-data"/);
});

test('текстовая карта: те же канонические URL, что в XML, на обоих доменах', () => {
  for (const [dir, site] of [['_site', 'https://appfita.ru'], ['_site-en', 'https://fita.fit']]) {
    const text = read(dir, 'sitemap.txt');
    const urls = text.trimEnd().split('\n');
    const xmlUrls = [...read(dir, 'sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(urls, xmlUrls);
    assert.equal(new Set(urls).size, urls.length);
    assert.ok(urls.every((url) => new URL(url).origin === site && !/\s/.test(url)));
    assert.ok(text.endsWith('\n'));
    assert.doesNotMatch(text, /^\uFEFF/);
  }
});

test('английская версия: ни одного русского слова', () => {
  for (const f of PAGES) {
    const visible = en[f]
      .replace(/data:[a-z/+]+;base64,[A-Za-z0-9+/=]+/g, '');
    assert.ok(!CYR.test(visible), `${f}: ${(visible.match(/[^<>"]*[А-Яа-яЁё][^<>"]*/) || [''])[0].slice(0, 80)}`);
  }
  for (const f of fs.readdirSync(path.join(ROOT, '_site-en', 'assets', 'js'))) {
    assert.ok(!CYR.test(read('_site-en', `assets/js/${f}`)), f);
  }
  for (const f of ['robots.txt', 'llms.txt', 'spa.js']) assert.ok(!CYR.test(read('_site-en', f)), f);
  assert.match(read('_site-en', 'robots.txt'), /^Sitemap: https:\/\/fita\.fit\/sitemap\.xml$/m);
  for (const f of ['CNAME', 'yandex_05b92f09f6b3d057.html']) {
    assert.ok(!fs.existsSync(path.join(ROOT, '_site-en', f)), f);
  }
  // Файл Google выдан на аккаунт, ключ IndexNow — на владельца: оба годятся и для fita.fit.
  for (const f of ['google0e397b29f133d71b.html', 'BingSiteAuth.xml', '14365f8de00c67b810d8f563c4f7b2ab.txt']) {
    assert.ok(fs.existsSync(path.join(ROOT, '_site-en', f)), f);
  }
});

const RU_STORE = 'https://apps.apple.com/ru/app/fita/id6794848328';
const EN_STORE = 'https://apps.apple.com/app/fita/id6794848328';

test('ссылки: английская версия ведёт туда же, что русская; App Store — без страны', () => {
  for (const f of PAGES) {
    const own = (h) => !h.startsWith('https://fita.fit') && !h.startsWith('https://appfita.ru');
    // the English privacy policy credits the DB-IP country database
    const enOnly = (h) => !(f === 'privacy.html' && h === 'https://db-ip.com/');
    assert.deepEqual(hrefs(en[f]).filter(own).filter(enOnly), hrefs(ru[f]).filter(own).map((h) => (h === RU_STORE ? EN_STORE : h)), f);
    assert.ok(!en[f].includes(RU_STORE), f);
  }
  assert.ok(hrefs(ru['index.html']).includes(RU_STORE));
  assert.ok(!ru['index.html'].includes(EN_STORE));
  assert.ok(hrefs(en['index.html']).includes(EN_STORE));
  assert.ok(hrefs(en['index.html']).includes('https://releases.appfita.ru/'));
  const app = jsonLd(en['index.html'])['@graph'].find((n) => n['@type'] === 'MobileApplication');
  assert.equal(app.installUrl, EN_STORE);
  assert.equal(jsonLd(ru['index.html'])['@graph'].find((n) => n['@type'] === 'MobileApplication').installUrl, RU_STORE);
  assert.ok(read('_site-en', 'llms.txt').includes(EN_STORE));
});

test('the default website lists both app languages and formats numbers in English', () => {
  assert.match(en['index.html'], /English and Russian/);
  assert.deepEqual(jsonLd(en['index.html'])['@graph'].find(n => n['@type'] === 'MobileApplication').inLanguage, ['en', 'ru']);
  assert.doesNotMatch(allText('_site-en'), /app interface (?:is )?in Russian|currently in Russian/i);
  const faq = jsonLd(en['index.html'])['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.ok(faq.mainEntity.some((q) => /English and Russian/.test(q.acceptedAnswer.text)));
  const js = fs.readdirSync(path.join(ROOT, '_site-en', 'assets', 'js')).map((f) => read('_site-en', `assets/js/${f}`)).join('\n');
  assert.ok(js.includes('"8,432 / 10,000"') && js.includes('"1,240 XP"'));
  assert.ok(!/"8[ \u00a0\u202f]432/.test(js));
});

test('аналитика и приглашения одинаковы в обеих версиях: тот же сборщик, кнопка приложения выключена', () => {
  for (const [site, api] of [[ru, 'https://api.appfita.ru'], [en, 'https://api.fita.fit']]) {
    for (const f of ['index.html', 'space.html']) {
      assert.ok(scriptTag(site[f], 'analytics').includes(`data-api="${api}" data-collect="1"`), f);
    }
    assert.ok(scriptTag(site['index.html'], 'referral'));
    assert.doesNotMatch(scriptTag(site['index.html'], 'referral'), /data-app-link/);
    for (const f of ['privacy.html', 'consent.html', 'terms.html', 'delete-account.html', 'delete-data.html', '404.html']) assert.equal(scriptTag(site[f], 'analytics'), null, f);
  }
  // в английском referral.js — английский текст про ожидаемое обновление
  const js = read('_site-en', scriptTag(en['index.html'], 'referral').match(/src="\/([^"]+)"/)[1]);
  assert.match(js, /future update/i);
  assert.match(read('_site-en', scriptTag(en['index.html'], 'analytics').match(/src="\/([^"]+)"/)[1]), /fita\.fit/);
});

test('переключатели сборки: hreflang в русской, сбор и кнопка приложения в английской', () => {
  build({ FITA_LOCALE: 'ru', FITA_HREFLANG: '1' });
  assert.ok(read('_site', 'index.html').includes('<link rel="alternate" hreflang="en" href="https://fita.fit/">'));
  assert.doesNotMatch(read('_site', 'privacy.html'), /hreflang/);
  build({ FITA_LOCALE: 'en', FITA_ANALYTICS: '0', FITA_APP_REFERRAL_LINK: 'https://api.fita.fit/r/{code}' });
  const h = read('_site-en', 'index.html');
  assert.doesNotMatch(scriptTag(h, 'analytics'), /data-collect/);
  assert.match(scriptTag(h, 'referral'), /data-app-link="https:\/\/api\.fita\.fit\/r\/\{code\}"/);
  // closed appfita.ru core hosts are refused for the English site
  for (const env of [{ FITA_API_ORIGIN: 'https://api.appfita.ru' }, { FITA_APP_REFERRAL_LINK: 'https://link.appfita.ru/r/{code}' }]) {
    assert.throws(() => build({ FITA_LOCALE: 'en', ...env }), /appfita\.ru hosts are closed/, JSON.stringify(env));
  }
  // one setting moves every download link, the JSON-LD and the download click detection
  build({ FITA_LOCALE: 'en', FITA_RELEASES_ORIGIN: 'https://releases.fita.fit' });
  const all = allText('_site-en');
  assert.doesNotMatch(all, /releases\.appfita\.ru/);
  assert.ok(hrefs(read('_site-en', 'index.html')).includes('https://releases.fita.fit/'));
  assert.deepEqual(jsonLd(read('_site-en', 'index.html'))['@graph'].find((n) => n['@type'] === 'MobileApplication').downloadUrl, [EN_STORE, 'https://releases.fita.fit/']);
  assert.match(read('_site-en', scriptTag(read('_site-en', 'index.html'), 'analytics').match(/src="\/([^"]+)"/)[1]), /origin==="https:\/\/releases\.fita\.fit"/);
  assert.ok(read('_site-en', 'llms.txt').includes('https://releases.fita.fit/'));
  assert.throws(() => build({ FITA_RELEASES_ORIGIN: 'https://releases.fita.fit/' }), /FITA_RELEASES_ORIGIN/);
  build({ FITA_LOCALE: 'ru' });
  build();
});

function allText(dir) {
  const out = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(html|js|txt|xml|json|css)$/.test(f.name)) out.push(fs.readFileSync(p, 'utf8'));
    }
  };
  walk(path.join(ROOT, dir));
  return out.join('\n');
}

test('support links, structured data and public summaries use the active mailbox', () => {
  for (const dir of ['_site', '_site-en']) {
    const content = allText(dir);
    assert.doesNotMatch(content, /support@appfita\.ru/i);
    const recipients = [...content.matchAll(/href="mailto:([^"?]+)/gi)].map(m => m[1]);
    assert.deepEqual([...new Set(recipients)].sort(), ['fitafitnessapp@gmail.com', 'mail@proapp.uk'], dir);
    assert.match(read(dir, 'privacy.html'), /href="mailto:fitafitnessapp@gmail\.com\?subject=Delete%20my%20FITA%20account"/);
    assert.match(read(dir, 'llms.txt'), /mail@proapp\.uk/);
    const home = read(dir, 'index.html');
    assert.match(home, /href="mailto:mail@proapp\.uk"/);
    assert.ok(jsonLd(home)['@graph'].some(n => n.email === 'mail@proapp.uk'));
  }
});

test('fita.fit has no closed appfita.ru host: only the Russian site and the releases page', () => {
  const all = allText('_site-en'); // the default English build left by the previous test
  assert.doesNotMatch(all, /\b(api|mcp|link)\.appfita\.ru/);
  // Allowed: links to the Russian site (hreflang, legal canonicals, "Russian version"), the
  // site's own host list in analytics.js and the releases page.
  const left = new Set([...all.matchAll(/[a-z0-9@.:/-]*appfita\.ru[^"'<>\s)]*/g)]
    .map((m) => m[0].replace(/\.$/, '').replace(/^mailto:/, '').replace(/^(https:\/\/appfita\.ru\/)[a-z0-9-]+$/, '$1<page>')));
  assert.deepEqual([...left].filter((u) => !/^(https:\/\/)?releases\.appfita\.ru(\/|$)/.test(u)).sort(),
    ['appfita.ru', 'https://appfita.ru/', 'https://appfita.ru/<page>', 'www.appfita.ru'].sort());
  assert.match(read('_site-en', 'mcp.html'), /https:\/\/mcp\.fita\.fit/);
  assert.match(read('_site-en', 'training-readiness.html'), /href="https:\/\/fita\.fit\/"/);
});

const CONTENT_PAGES = loadContent(ROOT);
test('content routes have complete SSR, reciprocal languages and matching structured data', () => {
  for (const lang of ['ru','en']) for (const page of CONTENT_PAGES) {
    const site = lang === 'ru' ? 'https://appfita.ru' : 'https://fita.fit';
    const html = read(lang === 'ru' ? '_site' : '_site-en', `${page.slug}.html`);
    assert.equal((html.match(/<h1[\s>]/g)||[]).length, 1, page.slug);
    assert.ok(html.includes(`<link rel="canonical" href="${site}/${page.slug}">`));
    assert.match(html, /hreflang="ru"/); assert.match(html, /hreflang="en"/); assert.match(html, /hreflang="x-default"/);
    const graph = jsonLd(html)['@graph'];
    assert.ok(graph.some(n=>n['@type']==='WebPage'));
    assert.ok(graph.some(n=>n['@type']==='BreadcrumbList'));
    const faq=graph.find(n=>n['@type']==='FAQPage');
    assert.equal(faq.mainEntity.length,page[lang].faq.length);
    for(const item of page[lang].faq){assert.ok(html.includes(item.q.replaceAll('&','&amp;').replaceAll('"','&quot;')));}
    const visible=html.replace(/<script[^>]*>[\s\S]*?<\/script>/g,'');
    assert.ok(visible.includes('<h2>'));assert.ok(visible.includes('MCP'));
    assert.ok(visible.includes(page[lang].lead.replaceAll('&','&amp;').replaceAll('"','&quot;')));
    assert.ok(visible.includes(lang==='ru'?'не являются медицинской консультацией':'not medical advice'));
    assert.ok(!html.includes('type="text/babel"'));
    if(page.calculator){assert.doesNotMatch(html,/<form\b/i);assert.ok(html.includes('<button type="button">'));}
    if(lang==='en')assert.ok(!CYR.test(html),page.slug);
    const sitemap=read(lang==='ru'?'_site':'_site-en','sitemap.xml');
    assert.ok(sitemap.includes(`<loc>${site}/${page.slug}</loc>`));
    assert.ok(read(lang==='ru'?'_site':'_site-en','llms.txt').includes(`${site}/${page.slug}`));
  }
});
test('home first screen remains in source and free tools link every calculator',()=>{
  for (const lang of ['ru','en']) {const html=(lang==='ru'?ru:en)['index.html'];
    assert.ok(html.includes('class="seo-tools"'));
    for(const page of CONTENT_PAGES.filter(p=>p.calculator))assert.ok(html.includes(`href="/${page.slug}"`));
  }
});
