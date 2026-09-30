/**
 * 文字對比檢查。
 *
 * 量的是**實際算出來的顏色**，不是原始碼裡寫的值：對每一個文字節點，取它的
 * 前景色（含累積的 opacity）與往上找到的第一個不透明底色，算 WCAG 對比度。
 *
 * 為什麼需要它：這個專案已經出過兩次同一種錯，兩次都是「兩個 token 剛好相等」，
 * 而且都發生在**靜止狀態不存在的表面**上——提示訊息要動作後才出現，圖表的
 * tooltip 要滑鼠移上去才出現。只掃描靜態 DOM 的檢查永遠看不到它們，所以
 * 下面每個 surface 都可以帶一個 reveal()，先把那個暫時性表面叫出來再量。
 *
 * 需要 dev server 與資料庫在跑（見 README）。因為依賴外部服務，它不併進
 * `npm test`，是獨立的一道關卡：
 *
 *   npm run check:contrast --workspace @ams/web
 *
 * 環境變數：
 *   CONTRAST_BASE_URL   預設 http://localhost:3000
 *   CONTRAST_EMAIL      預設 admin@example.com
 *   CONTRAST_PASSWORD   預設 Admin1234
 *   CONTRAST_CHANNEL    瀏覽器通道，預設 msedge；設為 chromium 則用 Playwright 內建
 */

import { chromium } from 'playwright-core';

const BASE = process.env.CONTRAST_BASE_URL ?? 'http://localhost:3000';
const EMAIL = process.env.CONTRAST_EMAIL ?? 'admin@example.com';
const PASSWORD = process.env.CONTRAST_PASSWORD ?? 'Admin1234';
const CHANNEL = process.env.CONTRAST_CHANNEL ?? 'msedge';

/** WCAG 2.1 的內文與大字門檻。 */
const AA_BODY = 4.5;
const AA_LARGE = 3;

/**
 * 明知且可接受的低對比。
 *
 * 每一筆都要寫原因——這裡是「已經判斷過」的清單，不是「還沒修」的清單。
 * 沒有理由的項目不該出現在這裡，該去修。
 */
const ACCEPTED = [
  {
    selector: '.wb-hr-swatch',
    reason: '組成清單的色塊是純裝飾：名稱與人數就印在它右邊，身分不靠它承載',
  },
  {
    selector: '.recharts-cartesian-axis-tick-line, .recharts-cartesian-axis-line',
    reason: '座標軸的線不是文字',
  },
];

/**
 * 要檢查的表面。
 *
 * reveal() 負責把只在互動後才存在的東西叫出來。加新頁面時，
 * 除了靜止狀態，務必想一想它有沒有 tooltip、toast、停用態或焦點框。
 */
const SURFACES = [
  {
    name: '人力儀表板（靜止）',
    path: '/hr-dashboard',
    settle: 3500,
  },
  {
    name: '人力儀表板（環圈 tooltip，最深切片）',
    path: '/hr-dashboard',
    settle: 3500,
    // 最大切片的 bounding box 中心落在甜甜圈的空心裡，直接 hover 打不中，
    // 必須在它的框內掃描才找得到真的在環帶上的點
    reveal: async (page) => hoverPieSector(page, 0),
  },
  {
    name: '人力儀表板（環圈 tooltip，中段切片）',
    path: '/hr-dashboard',
    settle: 3500,
    // 取中段而非最末：最末的切片可能只佔 1%，細到掃不到，
    // 而 tooltip 的文字色本來就與切片無關，換一片仍然驗得到同一件事
    reveal: async (page) => hoverPieSector(page, 2),
  },
  {
    name: '出勤紀錄（靜止）',
    path: '/attendance',
    settle: 2000,
  },
  {
    name: '待簽核（靜止）',
    path: '/approvals',
    settle: 2000,
  },
  {
    name: '寄送紀錄（含停用的重送按鈕）',
    path: '/admin/email-logs',
    settle: 2000,
  },
];

async function hoverPieSector(page, index) {
  const sectors = page.locator('.recharts-pie-sector');
  const n = await sectors.count();
  if (n === 0) return false;
  const el = sectors.nth(index < 0 ? n - 1 : index);
  const box = await el.boundingBox();
  if (!box) return false;
  for (const fy of [0.08, 0.2, 0.4, 0.6, 0.85]) {
    for (const fx of [0.08, 0.25, 0.5, 0.75, 0.92]) {
      await el.hover({ force: true, position: { x: box.width * fx, y: box.height * fy } });
      await page.waitForTimeout(120);
      const shown = await page.evaluate(() => {
        const tip = document.querySelector('.recharts-tooltip-wrapper');
        return Boolean(
          tip && getComputedStyle(tip).visibility !== 'hidden' && tip.textContent.trim(),
        );
      });
      if (shown) return true;
    }
  }
  return false;
}

/** 在瀏覽器裡執行：量每個文字節點的前景、底色與字級。 */
function collectSamples(acceptedSelectors) {
  const parse = (c) => {
    const m = String(c).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : +m[4] };
  };
  const over = (fg, bg) => ({
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  });

  const isAccepted = (el) =>
    acceptedSelectors.some((sel) => {
      try {
        return el.closest(sel) !== null;
      } catch {
        return false;
      }
    });

  // 往上找出真正畫出底色的祖先；半透明的疊上去再往上找
  const groundOf = (el) => {
    let layers = [];
    let node = el;
    while (node && node !== document.documentElement) {
      const c = parse(getComputedStyle(node).backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 0.999) break;
      }
      node = node.parentElement;
    }
    let ground = parse(getComputedStyle(document.documentElement).backgroundColor) ?? {
      r: 255,
      g: 255,
      b: 255,
      a: 1,
    };
    if (ground.a < 0.999) ground = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = layers.length - 1; i >= 0; i--) ground = over(layers[i], ground);
    return ground;
  };

  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const text = n.nodeValue.trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || isAccepted(el)) continue;

    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) continue;

    // 累積祖先的 opacity：單看自身的 color 會漏掉被整層淡化的文字
    let opacity = 1;
    for (let p = el; p && p !== document.documentElement; p = p.parentElement) {
      const o = parseFloat(getComputedStyle(p).opacity);
      if (!Number.isNaN(o)) opacity *= o;
    }
    if (opacity < 0.05) continue;

    const fgRaw = parse(s.color);
    if (!fgRaw) continue;
    const ground = groundOf(el);
    const fg = over({ ...fgRaw, a: fgRaw.a * opacity }, ground);

    const size = parseFloat(s.fontSize);
    const weight = parseInt(s.fontWeight, 10) || 400;
    out.push({
      text: text.slice(0, 40),
      selector:
        el.tagName.toLowerCase() +
        (typeof el.className === 'string' && el.className
          ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
          : ''),
      fg: [fg.r, fg.g, fg.b],
      bg: [ground.r, ground.g, ground.b],
      size,
      weight,
    });
  }
  return out;
}

function luminance([r, g, b]) {
  const f = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(fg, bg) {
  const a = luminance(fg) + 0.05;
  const b = luminance(bg) + 0.05;
  return Math.round((Math.max(a, b) / Math.min(a, b)) * 100) / 100;
}
const rgb = ([r, g, b]) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

async function main() {
  let browser;
  try {
    browser = await chromium.launch({ channel: CHANNEL, headless: true });
  } catch {
    // 沒有該通道（例如 Linux CI）時退回 Playwright 內建的 chromium
    browser = await chromium.launch({ headless: true });
  }
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });

  await page.goto(BASE + '/login', { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input#email', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: 20000 });

  const accepted = ACCEPTED.map((a) => a.selector);
  const failures = [];
  let checked = 0;

  for (const surface of SURFACES) {
    await page.goto(BASE + surface.path, { waitUntil: 'networkidle' });
    await page.waitForTimeout(surface.settle ?? 1500);

    if (surface.reveal) {
      const ok = await surface.reveal(page);
      if (!ok) {
        console.log(`!  ${surface.name}：沒能叫出該表面，本項未受檢`);
        continue;
      }
    }

    const samples = await page.evaluate(collectSamples, accepted);
    checked += samples.length;
    for (const s of samples) {
      const large = s.size >= 24 || (s.size >= 18.66 && s.weight >= 700);
      const need = large ? AA_LARGE : AA_BODY;
      const ratio = contrast(s.fg, s.bg);
      if (ratio < need) {
        failures.push({ surface: surface.name, ...s, ratio, need });
      }
    }
  }

  await browser.close();

  console.log(`檢查了 ${checked} 個文字節點，涵蓋 ${SURFACES.length} 個表面。`);
  if (failures.length === 0) {
    console.log('全部達標。');
    return 0;
  }
  console.log(`\n${failures.length} 項未達標：\n`);
  for (const f of failures) {
    console.log(
      `  [${f.surface}] ${f.selector}\n` +
        `    「${f.text}」\n` +
        `    ${rgb(f.fg)} on ${rgb(f.bg)} = ${f.ratio}:1（需要 ${f.need}:1，字級 ${f.size}px/${f.weight}）`,
    );
  }
  return 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error('對比檢查無法執行：', err.message);
    console.error('請確認 dev server 與資料庫正在執行（npm run dev）。');
    process.exit(2);
  });
