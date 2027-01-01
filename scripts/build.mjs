// Сборка сайта в _site/: по отдельному HTML на каждую страницу.
//
// Исходник остаётся один — index.html со всеми view. Раньше GitHub Pages
// отдавал /space, /privacy и остальные адреса через 404.html (статус 404),
// поэтому ни Яндекс, ни Google их не индексировали. Теперь у каждой страницы
// свой файл со статусом 200, своим <head> и текстом прямо в HTML.
//
// Заодно JSX компилируется здесь, а не в браузере: Babel standalone и React
// с unpkg.com больше не грузятся (unpkg стоит на Cloudflare, который в РФ режут).
// По той же причине шрифты свои, а не с Google Fonts (см. FONTS ниже).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { CYR, translateHtml, babelTranslate, checkTranslation } from './i18n.mjs';
import { loadContent, renderContent, homeTools, homeToolsCss } from './content-pages.mjs';

const require = createRequire(import.meta.url);
const Babel = require('@babel/standalone');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
// Язык сборки. FITA_LOCALE=en (npm run build:en) собирает английскую версию
// для fita.fit в _site-en: тот же index.html, строки заменяются по словарю
// i18n/en.json (см. scripts/i18n.mjs). Русская сборка от этого не меняется.
const LOCALE = process.env.FITA_LOCALE || 'ru';
if (!['ru', 'en'].includes(LOCALE)) throw new Error(`FITA_LOCALE: ru или en, а не ${LOCALE}`);
const EN = LOCALE === 'en';
const RU_SITE = 'https://appfita.ru';
const EN_SITE = 'https://fita.fit';
const OUT = path.join(ROOT, EN ? '_site-en' : '_site');
const SITE = EN ? EN_SITE : RU_SITE;
// Русская версия ведёт в российский App Store. Английская — на ссылку без
// страны: Apple сам откроет витрину пользователя (будет ли там приложение,
// решают настройки доступности в App Store Connect, не сайт).
const RU_APP_STORE = 'https://apps.apple.com/ru/app/fita/id6794848328';
const APP_STORE = EN ? 'https://apps.apple.com/app/fita/id6794848328' : RU_APP_STORE;
// hreflang между appfita.ru и fita.fit. В английской сборке всегда; в русской —
// только с FITA_HREFLANG=1, когда fita.fit уже открывается: иначе ссылка в никуда.
const HREFLANG = EN || process.env.FITA_HREFLANG === '1';
const APP_STORE_ID = '6794848328';

// Аналитика и приглашения (analytics.js, referral.js). Настраивается окружением:
//   FITA_API_ORIGIN — ядро FITA, куда идут события и resolve кода приглашения;
//   FITA_ANALYTICS=0 — собрать без отправки событий (превью, локальная проверка);
//   FITA_APP_REFERRAL_LINK — шаблон ссылки «Открыть в приложении»,
//     https://api.fita.fit/r/{code}. По умолчанию выключено: включать только
//     после выхода версии приложения, которая разбирает /r/<code>, и после
//     обновления AASA/assetlinks в ядре. Иначе кнопка открывает приложение,
//     которое ссылку не понимает, или возвращает браузер обратно на сайт.
// Даже со включённой отправкой analytics.js молчит не на боевых хостах.
//
// The FITA core moved to api.fita.fit; api/mcp/link.appfita.ru are closed (410).
// The English site defaults to the new origin and refuses any appfita.ru host.
// The Russian build keeps its previous default until it is switched on purpose.
const RETIRED_HOST = /(^|[/.@])(api|mcp|link)\.appfita\.ru\b/;
const API_ORIGIN = process.env.FITA_API_ORIGIN || (EN ? 'https://api.fita.fit' : 'https://api.appfita.ru');
const COLLECT = process.env.FITA_ANALYTICS !== '0';
const APP_REFERRAL_LINK = process.env.FITA_APP_REFERRAL_LINK || '';
if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(API_ORIGIN)) throw new Error(`FITA_API_ORIGIN: нужен https-origin без пути, а не ${API_ORIGIN}`);
if (APP_REFERRAL_LINK && !/^https:\/\/[^"<>\s?#]+\{code\}$/.test(APP_REFERRAL_LINK)) {
  throw new Error('FITA_APP_REFERRAL_LINK: нужен https-шаблон, оканчивающийся на {code}, без query');
}
if (EN && /appfita\.ru/.test(API_ORIGIN + APP_REFERRAL_LINK)) {
  throw new Error('FITA_API_ORIGIN / FITA_APP_REFERRAL_LINK: appfita.ru hosts are closed, use https://api.fita.fit');
}

// Download page (GitHub Pages of runwithfun/FITA-Releases). One setting for both
// builds; the sources keep the current host and the build swaps it in every output
// (links, link text, JSON-LD, llms.txt, the banner script, analytics.js).
const LEGACY_RELEASES_HOST = 'releases.appfita.ru';
const RELEASES_ORIGIN = process.env.FITA_RELEASES_ORIGIN || `https://${LEGACY_RELEASES_HOST}`;
if (!/^https:\/\/[a-z0-9.-]+$/.test(RELEASES_ORIGIN)) throw new Error(`FITA_RELEASES_ORIGIN: bare https origin expected, got ${RELEASES_ORIGIN}`);
const RELEASES_HOST = RELEASES_ORIGIN.slice('https://'.length);
const withReleases = (text) => (RELEASES_HOST === LEGACY_RELEASES_HOST ? text : text.replaceAll(LEGACY_RELEASES_HOST, RELEASES_HOST));

// keep — какие view попадают в HTML страницы. Раньше на / и /space лежали оба
// view (главная и «Пространство»): у обеих страниц был одинаковый текст и два
// h1, поисковики видели дубли. Теперь на каждой только свой; переход между
// ними — обычная загрузка страницы (spa.js это умеет).
const PAGES = [
  {
    file: 'index.html',
    path: '/',
    view: 'view-home',
    keep: ['view-home'],
    app: true,
    fonts: 'app',
    track: true,
    referral: true,
    title: 'ФИТА — ИИ-компаньон здоровья: сон, пульс, восстановление',
    description:
      'Фита разбирает сон, пульс, HRV и нагрузку по данным Apple Watch, Garmin, Oura и Whoop и подсказывает, когда тренироваться, а когда восстановиться.',
    jsonld: true,
    alt: true,
    en: {
      title: 'FITA — AI health companion: sleep, heart rate, recovery',
      description:
        'FITA reads your sleep, heart rate, HRV and training load from Apple Watch, Garmin, Oura and Whoop and tells you when to train and when to recover.',
    },
  },
  {
    file: 'space.html',
    path: '/space',
    view: 'view-space',
    keep: ['view-space'],
    app: true,
    fonts: 'app',
    track: true,
    title: 'Пространство Фиты — экран, который собирается под тебя',
    description:
      'Виджеты, темы и чат с памятью: Фита собирает домашний экран под твой ритм и помнит прошлые разговоры. Соберите свой экран прямо на сайте.',
    alt: true,
    en: {
      title: 'FITA Space — a home screen that builds itself around you',
      description:
        'Widgets, themes and an AI chat with memory. FITA adapts to your rhythm. Design your personal home screen right on the site.',
    },
  },
  {
    file: 'privacy.html',
    path: '/privacy',
    view: 'view-privacy',
    keep: ['view-privacy'],
    fonts: 'doc',
    legal: true,
    en: { title: 'Privacy Policy — FITA', description: 'How FITA collects, uses and protects personal and health data: what we process, why, where it is stored and your rights.' },
    title: 'Политика конфиденциальности — Фита',
    description:
      'Как приложение Фита обрабатывает и защищает персональные данные и данные о здоровье: состав данных, цели, сроки хранения и права пользователя.',
  },
  {
    file: 'consent.html',
    path: '/consent',
    view: 'view-consent',
    keep: ['view-consent'],
    fonts: 'doc',
    legal: true,
    en: { title: 'Consent to Data Processing — FITA', description: 'Consent to processing of personal and health data for FITA users: what data, for what purposes, and how to withdraw consent.' },
    title: 'Согласие на обработку персональных данных — Фита',
    description:
      'Текст согласия на обработку персональных данных пользователей приложения Фита: перечень данных, цели, действия с ними и порядок отзыва.',
  },
  {
    file: 'terms.html',
    path: '/terms',
    view: 'view-terms',
    keep: ['view-terms'],
    fonts: 'doc',
    legal: true,
    en: { title: 'Terms of Use — FITA', description: 'FITA terms of use and community rules: accounts, user content, zero tolerance for abuse, moderation, the AI coach and liability.' },
    title: 'Условия использования — Фита',
    description:
      'Условия использования приложения Фита и правила сообщества: клубы, события, контент пользователей и ответственность сторон.',
  },
  {
    file: 'delete-account.html',
    path: '/delete-account',
    view: 'view-delete-account',
    keep: ['view-delete-account'],
    fonts: 'doc',
    legal: true,
    en: { title: 'Delete your FITA account — FITA', description: 'Request deletion of your FITA account and associated data, including if you no longer have the app installed.' },
    title: 'Удаление аккаунта — Фита',
    description:
      'Как запросить удаление аккаунта Фиты и связанных данных, в том числе если приложение уже удалено или войти нельзя.',
  },
  {
    file: 'delete-data.html',
    path: '/delete-data',
    view: 'view-delete-data',
    keep: ['view-delete-data'],
    fonts: 'doc',
    legal: true,
    en: { title: 'Delete your FITA data — FITA', description: 'Request deletion of FITA data while keeping your account, or ask us to erase records associated with your use of FITA.' },
    title: 'Удаление данных — Фита',
    description:
      'Как запросить удаление данных Фиты: часть записей при сохранении аккаунта или все данные, связанные с использованием сервиса.',
  },
  {
    file: '404.html',
    path: null,
    view: 'view-404',
    keep: ['view-404'],
    fonts: 'doc',
    title: 'Страница не найдена — Фита',
    description: 'Такой страницы нет.',
    noindex: true,
    en: { title: 'Page not found — FITA', description: 'This page does not exist.' },
  },
];

const T = (page) => (EN ? page.en : page);
const CONTENT = loadContent(ROOT);
const CONTENT_ROUTES = CONTENT.map(page => ({ ...page, path: `/${page.slug}`, file: `${page.slug}.html`, content: true }));

// Словарь перевода. Нет строки в словаре — сборка падает и пишет недостающие
// в i18n/en.missing.json: так в английской версии не останется русского.
const DICT = EN ? JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')) : null;
const missing = new Set();
const used = new Set();
const badMarkup = [];
// optional: ключ, которого может не быть (массив целиком) — тогда перевод поэлементно.
function tr(key, kind, optional) {
  if (!EN) return null;
  if (!Object.hasOwn(DICT, key)) {
    if (!optional) missing.add(key);
    return null;
  }
  used.add(key);
  const err = checkTranslation(key, DICT[key], kind);
  if (err) {
    badMarkup.push(`${err}: ${key.slice(0, 60)}`);
    return null;
  }
  return DICT[key];
}
const enPlugins = EN ? [babelTranslate(tr)] : [];

const VIEW_IDS = ['view-home', 'view-space', 'view-privacy', 'view-consent', 'view-terms', 'view-delete-account', 'view-delete-data', 'view-404'];

const hash = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function writeHashed(dir, base, ext, content) {
  if (typeof content === 'string') content = withReleases(content);
  const name = `${base}.${hash(content)}.${ext}`;
  fs.mkdirSync(path.join(OUT, dir), { recursive: true });
  fs.writeFileSync(path.join(OUT, dir, name), content);
  return `/${dir}/${name}`;
}

// ── 0. Чистый _site и статика ──────────────────────────────────────────
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), {
  recursive: true,
  filter: (f) => path.basename(f) !== '.DS_Store',
});
// <ключ>.txt в корне — подтверждение ключа IndexNow (см. scripts/indexnow.mjs);
// google*.html и yandex_*.html — подтверждение прав в Search Console и Вебмастере.
// Удалять их нельзя: консоли периодически перепроверяют права.
const verificationFiles = fs
  .readdirSync(ROOT)
  .filter((f) => /^[0-9a-f]{32}\.txt$/.test(f) || /^(google[0-9a-f]+|yandex_[0-9a-f]+)\.html$/.test(f) || f === 'BingSiteAuth.xml');
if (!EN) {
  for (const f of ['CNAME', '.nojekyll', 'robots.txt', 'llms.txt', 'favicon.ico', ...verificationFiles]) {
    fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  }
} else {
  // fita.fit: без CNAME/подтверждений appfita.ru; robots тот же, без русских
  // комментариев и со своим sitemap; llms.txt — английский.
  fs.copyFileSync(path.join(ROOT, 'favicon.ico'), path.join(OUT, 'favicon.ico'));
  fs.copyFileSync(path.join(ROOT, 'i18n', 'llms.en.txt'), path.join(OUT, 'llms.txt'));
  // Файлы Google и Bing и ключ IndexNow не привязаны к домену — подходят и для fita.fit.
  // Файл Яндекса выдан под appfita.ru, его не копируем.
  for (const f of verificationFiles.filter((f) => !f.startsWith('yandex_'))) {
    fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
  }
  const robots = fs
    .readFileSync(path.join(ROOT, 'robots.txt'), 'utf8')
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .join('\n')
    .replace(`${RU_SITE}/sitemap.xml`, `${EN_SITE}/sitemap.xml`)
    .replace(/^\n+/, '');
  fs.writeFileSync(path.join(OUT, 'robots.txt'), `# fita.fit — FITA, AI health companion. Open to all crawlers.\n\n${robots}`);
}

let src = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// ── 1. Шрифты: свои woff2 вместо Google Fonts ─────────────────────────
// Google Fonts — внешний CSS, который блокировал первую отрисовку (и в РФ
// ходит нестабильно). Файлы берём из @fontsource/* (те же woff2, что отдаёт
// Google, лицензия OFL), кладём к себе, @font-face пишем прямо в <head>.
// Браузер скачивает файл, только когда на странице есть символы из его
// unicode-range, поэтому лишние объявления ничего не стоят.
//
// У Instrument Serif, Courier Prime и Archivo нет кириллицы: русский текст
// в них и раньше рисовался запасным шрифтом из стека (Georgia, monospace),
// так что подключаем только их латиницу — вид страницы не меняется.
const FONT_SUBSETS = ['latin', 'latin-ext', 'cyrillic', 'cyrillic-ext'];
const FONTS = {
  // главная и «Пространство»: всё, что просили у Google Fonts
  app: [
    ['instrument-serif', '400'],
    ['instrument-serif', '400-italic'],
    ['courier-prime', '400'],
    ['courier-prime', '700'],
    ['archivo', '600'],
    ['archivo', '700'],
    ['archivo', '800'],
    ['cormorant-garamond', '400'],
    ['cormorant-garamond', '400-italic'],
    ['cormorant-garamond', '500'],
    ['cormorant-garamond', '500-italic'],
  ],
  // правовые страницы и 404: заголовки и машинописные подписи
  doc: [
    ['instrument-serif', '400'],
    ['courier-prime', '400'],
    ['courier-prime', '700'],
  ],
};
// preload шрифтов сейчас выключен намеренно. Пробовали Courier Prime 700
// и Archivo 800 (латиница первого экрана): Lighthouse mobile дал LCP 2.9 с
// и perf 95 против 2.6 с и 96–97 без preload — заголовок первого экрана
// рисуется запасным шрифтом сразу, а предзагрузка лишь конкурирует с HTML
// и CSS за канал. Механизм оставлен: имя файла fontsource без .woff2,
// например 'archivo-latin-800-normal'.
const FONT_PRELOAD = {
  app: [],
  doc: [],
};

const residualErrors = [];
const fontUrl = new Map(); // имя файла fontsource → опубликованный путь
function fontFaces(set) {
  const out = [];
  for (const [pkg, variant] of FONTS[set]) {
    const dir = path.dirname(require.resolve(`@fontsource/${pkg}/package.json`));
    const css = fs.readFileSync(path.join(dir, `${variant}.css`), 'utf8');
    for (const block of css.match(/@font-face\s*{[^}]*}/g) || []) {
      const file = block.match(/url\(\.\/files\/([^)]+\.woff2)\)/)[1];
      const subset = FONT_SUBSETS.find((s) => file.startsWith(`${pkg}-${s}-`) && !file.startsWith(`${pkg}-${s}-ext-`));
      if (!subset) continue; // vietnamese, greek и т.п. — не нужны
      if (!fontUrl.has(file)) {
        fontUrl.set(file, writeHashed('assets/fonts', file.replace(/\.woff2$/, ''), 'woff2', fs.readFileSync(path.join(dir, 'files', file))));
      }
      const get = (prop) => block.match(new RegExp(`${prop}:\\s*([^;]+);`))[1].trim();
      out.push(
        `@font-face{font-family:${get('font-family')};font-style:${get('font-style')};font-weight:${get('font-weight')};` +
          `font-display:swap;src:url(${fontUrl.get(file)}) format('woff2');unicode-range:${get('unicode-range')}}`,
      );
    }
  }
  return out.join('\n');
}
const fontHead = {};
for (const set of Object.keys(FONTS)) {
  const css = fontFaces(set);
  const preload = FONT_PRELOAD[set].map((name) => {
    const url = fontUrl.get(`${name}.woff2`);
    if (!url) throw new Error(`шрифт для preload не найден: ${name}`);
    return `<link rel="preload" href="${url}" as="font" type="font/woff2" crossorigin>`;
  });
  fontHead[set] = [...preload, `<style>\n${css}\n</style>`].join('\n');
}

// Ссылки на Google Fonts в исходнике остаются — с ними index.html можно открыть
// напрямую, без сборки. В опубликованные страницы они не попадают.
const googleFonts = /<link rel="preconnect" href="https:\/\/fonts\.(googleapis|gstatic)\.com"[^>]*>\s*|<link href="https:\/\/fonts\.googleapis\.com\/[^"]+" rel="stylesheet">\s*/g;
if ((src.match(googleFonts) || []).length !== 3) throw new Error('index.html: не нашёл ссылки на Google Fonts');
src = src.replace(googleFonts, '<!--FONTS-->\n');

// ── 2. Встроенные base64-картинки → файлы ──────────────────────────────
const MIME_EXT = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif', 'svg+xml': 'svg' };
src = src.replace(/data:image\/(png|jpeg|webp|gif|svg\+xml);base64,([A-Za-z0-9+/=]+)/g, (m, sub, b64) => {
  if (m.length < 4096) return m; // мелочь (иконки) пусть остаётся inline
  return writeHashed('assets/inline', 'img', MIME_EXT[sub], Buffer.from(b64, 'base64'));
});

// ── 3. JSX → JS ────────────────────────────────────────────────────────
// Раньше настройки повторяли Babel standalone в браузере: preset env без
// targets, то есть всё в ES5. Теперь env знает целевые браузеры (Safari/iOS 12+,
// Chrome 64+, Firefox 67+) и оставляет стрелки, деструктуризацию, spread и
// шаблонные строки как есть — меньше кода и нет «устаревшего JS».
// browserslist-запросы в standalone-сборке Babel не работают, поэтому версии
// перечислены явно.
//
// transform-block-scoping оставлен намеренно: JSX-блоки — обычные скрипты
// с общей глобальной областью, и в двух из них объявлено
// `const { P, SF, … } = window.FITA`. С настоящими const второй блок упал бы
// с «Identifier has already been declared»; с var (как было) — работает.
const BABEL_OPTS = {
  filename: 'Inline Babel script',
  presets: ['react', ['env', { targets: { chrome: '64', edge: '79', firefox: '67', safari: '12', ios: '12', samsung: '9' }, bugfixes: true }]],
  plugins: ['transform-block-scoping', 'transform-flow-strip-types', ...enPlugins],
  // без пробелов и комментариев: исходник читаемый лежит в index.html
  minified: true,
  comments: false,
  sourceMaps: false,
};
const appScripts = [];
src = src.replace(/<script type="text\/babel">([\s\S]*?)<\/script>\s*/g, (m, code) => {
  const out = Babel.transform(code, BABEL_OPTS).code;
  appScripts.push(writeHashed('assets/js', `app-${appScripts.length}`, 'js', out));
  return '';
});

// React: production-сборки со своего домена вместо development с unpkg.
src = src.replace(/<script src="https:\/\/unpkg\.com\/[^"]+"[^>]*><\/script>\s*/g, '');
// umd/ не перечислен в exports пакетов, поэтому путь — от package.json.
const pkgFile = (pkg, file) => path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file);
const vendor = [
  ['react', 'umd/react.production.min.js'],
  ['react-dom', 'umd/react-dom.production.min.js'],
].map(([pkg, file]) => writeHashed('assets/vendor', path.basename(file, '.js'), 'js', fs.readFileSync(pkgFile(pkg, file))));

// Babel выполнял JSX-блоки после разбора документа, когда все обычные
// скрипты уже отработали. defer в конце body даёт тот же порядок.
const appTags = [...vendor, ...appScripts].map((s) => `<script src="${s}" defer></script>`).join('\n');

// analytics.js и referral.js — обычные скрипты в корне, как spa.js; здесь
// только без комментариев и с хешем в имени. Настройки — атрибутами тега.
const minifyJs = (code) => Babel.transform(code, { minified: true, comments: false, sourceMaps: false, plugins: enPlugins }).code;
const ownScript = (file) => writeHashed('assets/js', path.basename(file, '.js'), 'js', minifyJs(fs.readFileSync(path.join(ROOT, file), 'utf8')));
const analyticsTag = `<script src="${ownScript('analytics.js')}" data-api="${API_ORIGIN}"${COLLECT ? ' data-collect="1"' : ''} defer></script>`;
const referralTag = `<script src="${ownScript('referral.js')}"${APP_REFERRAL_LINK ? ` data-app-link="${esc(APP_REFERRAL_LINK)}"` : ''} defer></script>`;

// Восстановление пути после старого 404-редиректа больше не нужно.
src = src.replace(/<script>\s*\/\* Restore path after GitHub Pages 404[\s\S]*?<\/script>\s*/, '');

// ── 4. Разрезаем body на view ──────────────────────────────────────────
const bodyOpen = src.indexOf('<body');
const footerStart = src.indexOf('<footer class="site-footer">');
const scriptsStart = src.indexOf('<script src="spa.js">');
const bodyEnd = src.lastIndexOf('</body>');
if ([bodyOpen, footerStart, scriptsStart, bodyEnd].some((i) => i < 0)) {
  throw new Error('index.html: не нашёл ожидаемую разметку (body/footer/spa.js)');
}

const views = {};
const starts = VIEW_IDS.map((id) => {
  const i = src.indexOf(`<div id="${id}"`);
  if (i < 0) throw new Error(`index.html: нет #${id}`);
  return [id, i];
}).sort((a, b) => a[1] - b[1]);
starts.forEach(([id, i], n) => {
  views[id] = src.slice(i, n + 1 < starts.length ? starts[n + 1][1] : footerStart);
});

let head = src.slice(0, bodyOpen);
let footer = src.slice(footerStart, scriptsStart);
let tailScripts = src.slice(scriptsStart, bodyEnd);
const contentCss = writeHashed('assets/css', 'content', 'css', fs.readFileSync(path.join(ROOT, 'assets/content.css')));
const toolsCss = writeHashed('assets/css', 'tools', 'css', Buffer.from(homeToolsCss));
const calculatorJs = writeHashed('assets/js', 'calculators', 'js', fs.readFileSync(path.join(ROOT, 'scripts/calculators.mjs')));

// Видимая ссылка на английскую версию — пара к «Russian version» на fita.fit.
if (!EN && HREFLANG) {
  footer = footer.replace('</nav>', '  <a href="https://fita.fit/" lang="en">English version</a>\n  </nav>');
  if (!footer.includes('English version')) throw new Error('index.html: нет </nav> в подвале');
}

// English build: everything is translated. Legal documents are separate English
// texts in i18n/legal/en/<name>.html (a global edition, not a word-for-word
// translation of the Russian one); they replace <main class="policy">.
const LEGAL_VIEWS = PAGES.filter((p) => p.legal).map((p) => p.view);
if (EN) {
  // комментарии HTML и CSS — русские пояснения для разработчиков, на fita.fit им не место
  const noComments = (s) =>
    s.replace(/<!--(?!FONTS-->)[\s\S]*?-->\s*/g, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, (css) => css.replace(/\/\*[\s\S]*?\*\//g, ''));
  head = translateHtml(noComments(head).replace('<html lang="ru">', '<html lang="en">'), tr);
  if (!head.includes('<html lang="en">')) throw new Error('index.html: нет <html lang="ru">');
  footer = translateHtml(noComments(footer), tr).replace('</nav>', '  <a href="https://appfita.ru/" hreflang="ru">Russian version</a>\n  </nav>');
  if (!footer.includes('hreflang="ru"')) throw new Error('index.html: нет </nav> в подвале');
  tailScripts = tailScripts.replace(/<script>([\s\S]*?)<\/script>/g, (m, code) => `<script>${minifyJs(code)}</script>`);
  for (const id of VIEW_IDS) {
    const v = noComments(views[id]);
    if (!LEGAL_VIEWS.includes(id)) {
      views[id] = translateHtml(v, tr);
      continue;
    }
    // the header goes through the dictionary, the document body is the English edition
    const start = v.indexOf('<main class="policy">');
    const end = v.indexOf('</main>', start) + '</main>'.length;
    if (start < 0 || end < '</main>'.length) throw new Error(`#${id}: нет <main class="policy">`);
    const name = id.replace('view-', '');
    const doc = fs.readFileSync(path.join(ROOT, 'i18n', 'legal', 'en', `${name}.html`), 'utf8').trim();
    if (!doc.startsWith('<main class="policy">') || !doc.endsWith('</main>')) throw new Error(`i18n/legal/en/${name}.html: нужен один <main class="policy">`);
    if (/\b(?:to be confirmed|TBD|TODO|FIXME)\b|\[AI provider/i.test(doc)) {
      throw new Error(`i18n/legal/en/${name}.html: unresolved editorial placeholder`);
    }
    views[id] = translateHtml(v.slice(0, start), tr) + doc + translateHtml(v.slice(end), tr);
  }
}

// ── 5. head для каждой страницы ────────────────────────────────────────
const decode = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

// FAQ для разметки берём из самой страницы: вопросы и ответы в JSON-LD обязаны
// совпадать с видимым текстом, а так они не разойдутся при правках.
const faq = [...views['view-home'].matchAll(/<div class="faq-item">\s*<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>\s*<\/div>/g)].map(
  (m) => ({ q: decode(m[1]), a: decode(m[2]) }),
);
if (faq.length < 6) throw new Error(`index.html: в блоке FAQ ${faq.length} вопросов, ожидалось 6+`);

function jsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE}/#org`,
        name: EN ? 'FITA' : 'ФИТА',
        alternateName: EN ? ['Fita'] : ['FITA', 'Фита'],
        url: `${SITE}/`,
        logo: `${SITE}/assets/fita-logo.jpg`,
        email: 'support@appfita.ru',
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE}/#website`,
        url: `${SITE}/`,
        name: EN ? 'FITA' : 'ФИТА',
        inLanguage: EN ? 'en' : 'ru-RU',
        publisher: { '@id': `${SITE}/#org` },
      },
      {
        '@type': 'MobileApplication',
        '@id': `${SITE}/#app`,
        name: EN ? 'FITA' : 'ФИТА',
        alternateName: EN ? 'Fita' : 'FITA',
        description: EN
          ? 'AI health companion: reads sleep, heart rate, HRV, stress and training load from Apple Watch, Garmin, Oura, Whoop and Fitbit, builds a home screen around the user and connects to AI assistants via MCP. The app interface is in Russian.'
          : 'ИИ-компаньон здоровья: разбирает сон, пульс, HRV, стресс и тренировочную нагрузку по данным Apple Watch, Garmin, Oura, Whoop и Fitbit, собирает домашний экран под пользователя и подключается к ИИ-ассистентам через MCP.',
        applicationCategory: 'HealthApplication',
        operatingSystem: 'iOS 16+, Android, Windows, macOS, Linux',
        inLanguage: 'ru',
        url: `${SITE}/`,
        installUrl: APP_STORE,
        downloadUrl: [APP_STORE, `${RELEASES_ORIGIN}/`],
        sameAs: [APP_STORE],
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'RUB' },
        image: `${SITE}/assets/og.jpg`,
        publisher: { '@id': `${SITE}/#org` },
      },
      {
        '@type': 'FAQPage',
        '@id': `${SITE}/#faq`,
        inLanguage: EN ? 'en' : 'ru-RU',
        mainEntity: faq.map(({ q, a }) => ({
          '@type': 'Question',
          name: q,
          acceptedAnswer: { '@type': 'Answer', text: a },
        })),
      },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

// GitHub Pages не знает /space/ (со слэшем) и отдаёт 404. Для известных
// страниц 404.html сразу уводит на адрес без слэша. Приглашение —
// appfita.ru/?ref=<code> (так его выдаёт ядро); короткий вариант /r/<code>
// статический хостинг отдаёт как 404, поэтому отсюда — на /?ref=<code>.
const known = [...PAGES, ...CONTENT_ROUTES].filter((p) => p.path && p.path !== '/').map((p) => p.path);
const slashRedirect = `<script>(function(){var k=${JSON.stringify(known)},p=location.pathname.replace(/\\/+$/,''),r=p.match(/^\\/r\\/([A-Za-z0-9]{4,16})$/);if(r){var q=new URLSearchParams(location.search);q.set('ref',r[1]);location.replace('/?'+q.toString()+location.hash);}else if(p!==location.pathname&&k.indexOf(p)>=0)location.replace(p+location.search+location.hash);})();</script>`;

function headFor(page) {
  const url = page.path ? `${SITE}${page.path}` : null;
  const { title, description } = T(page);
  const meta = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    page.noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`,
    ...(HREFLANG && page.alt
      ? [
          `<link rel="alternate" hreflang="ru" href="${RU_SITE}${page.path}">`,
          `<link rel="alternate" hreflang="en" href="${EN_SITE}${page.path}">`,
          // x-default — для тех, чей язык не русский и не английский: им понятнее английская версия.
          `<link rel="alternate" hreflang="x-default" href="${EN_SITE}${page.path}">`,
        ]
      : []),
    page.noindex ? slashRedirect : '',
    page.app ? `<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}">` : '',
    '<meta property="og:type" content="website">',
    `<meta property="og:site_name" content="${EN ? 'FITA' : 'ФИТА'}">`,
    `<meta property="og:locale" content="${EN ? 'en_US' : 'ru_RU'}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    url ? `<meta property="og:url" content="${url}">` : '',
    `<meta property="og:image" content="${SITE}/assets/og.jpg">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="675">',
    '<meta name="twitter:card" content="summary_large_image">',
    page.jsonld ? jsonLd() : '',
  ]
    .filter(Boolean)
    .join('\n');
  let h = head.replace(/<title>[\s\S]*?<\/title>/, meta);
  if (h === head) throw new Error('index.html: нет <title>');
  h = h.replace('<!--FONTS-->', fontHead[page.fonts]);
  return h;
}

// ── 6. Сборка страниц ──────────────────────────────────────────────────
const bodyClass = (view) =>
  view === 'view-home' ? 'route-home' : view === 'view-space' ? 'route-space' : 'route-doc';

for (const page of PAGES) {
  const body = page.keep
    .map((id) => {
      let v = views[id].replace(/ is-active"/, '"');
      if (id === page.view) v = v.replace(/class="view ([^"]*)"/, 'class="view $1 is-active"');
      // spa.js берёт document.title из data-title при переходах внутри страницы.
      const p = PAGES.find((x) => x.view === id);
      return v.replace(/data-title="[^"]*"/, `data-title="${esc(T(p).title)}"`);
    })
    .join('');

  // Правовые страницы и 404 — чистый текст, скрипты им не нужны (и аналитики там нет).
  const scripts =
    (page.app ? `${tailScripts}${appTags}\n` : '') +
    (page.track ? `${analyticsTag}\n` : '') +
    (page.referral ? `${referralTag}\n` : '');

  let html =
    headFor(page) +
    `<body class="${bodyClass(page.view)}">\n` +
    body +
    (page.view === 'view-home' ? `<link rel="stylesheet" href="${toolsCss}">${homeTools(CONTENT, LOCALE)}` : '') +
    footer +
    scripts +
    '</body>\n</html>\n';
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) throw new Error(`${page.file}: h1 должен быть ровно один, а их ${h1}`);
  if (EN) html = html.replaceAll(RU_APP_STORE, APP_STORE);
  if (EN) residual(page.file, html);
  fs.writeFileSync(path.join(OUT, page.file), withReleases(html));
}

for (const page of CONTENT) {
  const html = renderContent(page, { lang: LOCALE, site: SITE, pages: CONTENT, fontHead: fontHead.app, cssUrl: contentCss, jsUrl: calculatorJs, analyticsTag });
  if ((html.match(/<h1[\s>]/g) || []).length !== 1) throw new Error(`${page.slug}: expected one h1`);
  if (EN) residual(`${page.slug}.html`, html);
  fs.writeFileSync(path.join(OUT, `${page.slug}.html`), withReleases(html));
}
const contentIndex = CONTENT.map(page => `- [${page[LOCALE].h1}](${SITE}/${page.slug}): ${page[LOCALE].description}`).join('\n');
fs.appendFileSync(path.join(OUT, 'llms.txt'), `\n## ${EN ? 'Tools, device guides and MCP' : 'Инструменты, устройства и MCP'}\n\n${contentIndex}\n`);
fs.writeFileSync(path.join(OUT, 'llms.txt'), withReleases(fs.readFileSync(path.join(OUT, 'llms.txt'), 'utf8')));

if (EN) fs.writeFileSync(path.join(OUT, 'spa.js'), minifyJs(fs.readFileSync(path.join(ROOT, 'spa.js'), 'utf8')));
else fs.copyFileSync(path.join(ROOT, 'spa.js'), path.join(OUT, 'spa.js'));

// Английская версия: ни одной непереведённой строки — ни в HTML, ни в собранных скриптах.
function residual(name, text) {
  const left = text.replace(/data:[a-z/+]+;base64,[A-Za-z0-9+/=]+/g, '').match(/[^<>"'`]*[А-Яа-яЁё][^<>"'`]*/g);
  if (left) residualErrors.push(`${name}: ${left.slice(0, 5).map((s) => s.trim().slice(0, 80)).join(' | ')}`);
}
if (EN) {
  for (const f of fs.readdirSync(path.join(OUT, 'assets', 'js'))) residual(`assets/js/${f}`, fs.readFileSync(path.join(OUT, 'assets', 'js', f), 'utf8'));
  for (const f of ['spa.js', 'robots.txt', 'llms.txt']) residual(f, fs.readFileSync(path.join(OUT, f), 'utf8'));
  if (missing.size) {
    fs.writeFileSync(path.join(ROOT, 'i18n', 'en.missing.json'), JSON.stringify([...missing].sort(), null, 1) + '\n');
    throw new Error(`i18n/en.json: нет перевода для ${missing.size} строк, список — i18n/en.missing.json`);
  }
  fs.rmSync(path.join(ROOT, 'i18n', 'en.missing.json'), { force: true });
  if (badMarkup.length) throw new Error(`i18n/en.json: перевод не прошёл проверку:\n${[...new Set(badMarkup)].slice(0, 10).join('\n')}`);
  if (residualErrors.length) throw new Error(`в английской сборке остался русский текст:\n${residualErrors.join('\n')}`);
  // No closed core host may reach fita.fit: not in pages, scripts, llms.txt or robots.
  const retired = [];
  const scan = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name);
      if (f.isDirectory()) scan(p);
      else if (/\.(html|js|txt|xml|json|css)$/.test(f.name) && RETIRED_HOST.test(fs.readFileSync(p, 'utf8'))) retired.push(path.relative(OUT, p));
    }
  };
  scan(OUT);
  if (retired.length) throw new Error(`closed appfita.ru hosts in the English build: ${retired.slice(0, 10).join(', ')}`);
  const unused = Object.keys(DICT).filter((k) => !used.has(k));
  if (unused.length) console.warn(`i18n/en.json: не используются ${unused.length} строк: ${unused.slice(0, 10).join(' | ')}`);
}

// ── 7. sitemap.xml ─────────────────────────────────────────────────────
// lastmod должен меняться, только когда меняется страница: дату сборки
// Google считает недостоверной и перестаёт учитывать lastmod у всего сайта.
//
// Правовые страницы берут дату из «Редакция от ДД.ММ.ГГГГ» (English legal pages:
// <time datetime> in <p class="date">). Для главной
// и «Пространства» сравниваем видимый текст (+ title и description) новой
// сборки с тем, что сейчас на сайте: совпал — оставляем lastmod из живого
// sitemap, нет — ставим текущее время. Если сайт недоступен (сборка без
// сети) — дата последнего коммита по исходникам (в CI нужен fetch-depth: 0).
const textOf = (html) =>
  html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, ' ')
    .replace(/<title>([\s\S]*?)<\/title>/, ' $1 ')
    .replace(/<meta name="description" content="([^"]*)"[^>]*>/, ' $1 ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const textHash = (html) => crypto.createHash('sha256').update(textOf(html)).digest('hex');

async function fetchText(url) {
  if (process.env.FITA_BUILD_OFFLINE === '1') return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

function gitDate(paths) {
  try {
    const d = execFileSync('git', ['log', '-1', '--format=%cI', '--', ...paths], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (d) return d;
  } catch {}
  return new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

const liveSitemap = await fetchText(`${SITE}/sitemap.xml`);
const liveLastmod = new Map(
  [...(liveSitemap ?? '').matchAll(/<loc>([^<]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)].map((m) => [m[1], m[2]]),
);
const now = new Date().toISOString().replace(/\.\d{3}Z$/, '+00:00');

async function lastmod(page) {
  if (page.content) return page.updated;
  const m = views[page.view].match(/Редакция от (\d{2})\.(\d{2})\.(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const t = page.legal && views[page.view].match(/<p class="date">[^<]*<time datetime="(\d{4}-\d{2}-\d{2})">/);
  if (t) return t[1];
  const url = `${SITE}${page.path}`;
  const live = liveLastmod.has(url) ? await fetchText(url) : null;
  if (!live) return gitDate(['index.html', 'spa.js', 'assets']);
  const fresh = fs.readFileSync(path.join(OUT, page.file), 'utf8');
  return textHash(live) === textHash(fresh) ? liveLastmod.get(url) : now;
}

const urls = [];
const sitemapPages = [...PAGES, ...CONTENT_ROUTES].filter((x) => x.path);
for (const p of sitemapPages) {
  const mod = await lastmod(p);
  urls.push(`  <url><loc>${SITE}${p.path}</loc><lastmod>${mod}</lastmod></url>`);
  console.log(`sitemap ${p.path}: ${mod}`);
}
fs.writeFileSync(
  path.join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`,
);
fs.writeFileSync(
  path.join(OUT, 'sitemap.txt'),
  sitemapPages.map((p) => `${SITE}${p.path}`).join('\n') + '\n',
);

const size = (f) => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + ' КБ';
console.log(PAGES.map((p) => `${p.file}: ${size(p.file)}`).join('\n'));
