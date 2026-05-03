'use strict';

/**
 * grok.com（SuperGrok 課金済みアカウント）を Playwright で自動操作して
 * Grok Imagine の image-to-video を実行するモジュール。
 *
 * 実装方針（Codex 助言準拠）:
 *  - chatgpt_automation.js と同パターン
 *  - launchPersistentContext({ channel: 'chrome', headless: false }) を 1 つ保持
 *  - 専用 user-data-dir（プロジェクト下 .grok_profile）にログイン永続化
 *  - 直列キュー（並列リクエストは順番待ち）
 *  - セレクタは固定 CSS に依存せず、role/text/aria-label の組み合わせで取得
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const browserBackend = require('./browser_backend');

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (_e) {
  chromium = null;
}

const PROFILE_DIR = path.join(__dirname, '.grok_profile');
const TMP_DIR = path.join(__dirname, '.grok_tmp');
const PROFILE_ALIAS = 'grok';

let browserContextPromise = null;
let lastContextInfo = null;
const queue = [];
let queueRunning = false;

function ensureDirs() {
  if (!fs.existsSync(PROFILE_DIR)) fs.mkdirSync(PROFILE_DIR, { recursive: true });
  if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });
}

function isAvailable() {
  return Boolean(chromium);
}

async function getContext() {
  if (!chromium) throw new Error('Playwright がインストールされていません。');
  // 既存のコンテキストが死んでいないかチェック (Steel タイムアウト対策)
  if (browserContextPromise) {
    try {
      const ctx = await browserContextPromise;
      const browser = ctx.browser && ctx.browser();
      if (browser && !browser.isConnected()) {
        console.log('[grok] 既存セッションが切断済み → 再作成');
        browserContextPromise = null;
        lastContextInfo = null;
      } else {
        return browserContextPromise;
      }
    } catch (_e) {
      browserContextPromise = null;
      lastContextInfo = null;
    }
  }
  ensureDirs();
  browserContextPromise = (async () => {
    // Grok は local 固定（GROK_BACKEND 環境変数で上書き可、デフォルト local）
    const backend = process.env.GROK_BACKEND || 'local';
    const { context, info } = await browserBackend.getContext({
      profileDir: PROFILE_DIR,
      profileAlias: PROFILE_ALIAS,
      backend,
    });
    lastContextInfo = info;
    // 全ページ初期化時に template/character 系の永続状態を消す。
    await context.addInitScript(() => {
      try {
        const KEY_RX = /template|character|girlfriend|boyfriend|preset/i;
        try {
          for (const k of Object.keys(localStorage || {})) {
            if (KEY_RX.test(k)) { try { localStorage.removeItem(k); } catch (_e) {} }
          }
        } catch (_e) {}
        try {
          for (const k of Object.keys(sessionStorage || {})) {
            if (KEY_RX.test(k)) { try { sessionStorage.removeItem(k); } catch (_e) {} }
          }
        } catch (_e) {}
      } catch (_e) {}
    });
    context.on('close', () => { browserContextPromise = null; lastContextInfo = null; });
    return context;
  })();
  return browserContextPromise;
}

function getContextInfo() { return lastContextInfo; }

async function shutdown() {
  if (!browserContextPromise) return;
  try { const ctx = await browserContextPromise; await ctx.close(); } catch (_e) {}
  browserContextPromise = null;
}

/* ---------- キュー（直列） ---------- */
function enqueue(taskFn) {
  return new Promise((resolve, reject) => {
    queue.push({ taskFn, resolve, reject });
    runQueue().catch(() => {});
  });
}
async function runQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (queue.length) {
      const { taskFn, resolve, reject } = queue.shift();
      try { resolve(await taskFn()); } catch (err) { reject(err); }
    }
  } finally { queueRunning = false; }
}

/* ---------- 公開API ---------- */

async function setup() {
  const ctx = await getContext();
  let page = ctx.pages()[0];
  if (!page) page = await ctx.newPage();
  await page.goto('https://grok.com/imagine', { waitUntil: 'domcontentloaded' });
  const info = getContextInfo() || {};
  if (info.backend === 'browserbase' || info.backend === 'steel') {
    const svc = info.backend === 'browserbase' ? 'Browserbase' : 'Steel.dev';
    return {
      ok: true,
      backend: info.backend,
      liveView: info.liveView,
      message: info.liveView
        ? `🌥️ ${svc} クラウドブラウザ起動。Live View URL を Mac のブラウザで開いて grok.com にログインしてください: ${info.liveView}`
        : `🌥️ ${svc} セッション開始。Live View URL はダッシュボードから確認`,
    };
  }
  return { ok: true, backend: 'local', message: 'Grok 専用ブラウザを開きました。grok.com にログインしてください（SuperGrok課金アカウント）。完了後はそのままにしておけば次回以降ログイン不要です。' };
}

async function status() {
  if (!chromium) return { available: false, loggedIn: false };
  if (!browserContextPromise) return { available: true, started: false, loggedIn: false };
  try {
    const ctx = await browserContextPromise;
    const cookies = await ctx.cookies('https://grok.com');
    const hasSession = cookies.some(c => /session|auth|sso|token/i.test(c.name));
    return { available: true, started: true, loggedIn: hasSession };
  } catch (_e) {
    return { available: true, started: false, loggedIn: false };
  }
}

async function generateVideo({ prompt, imageBuffer, imageName, timeoutMs = 360000, log = () => {} }) {
  if (!prompt || typeof prompt !== 'string') throw new Error('prompt が必要です');
  if (!imageBuffer || !imageBuffer.length) throw new Error('image が必要です（image-to-video）');

  return enqueue(async () => {
    const ctx = await getContext();

    // ChatGPT 自動化と同じ：既存ページを再利用（フォーカスを奪わない）
    let page = ctx.pages()[0];
    if (!page || page.isClosed()) page = await ctx.newPage();

    // 動画レスポンスをキャプチャするネットワーク監視
    // ブラウザが <video> に読み込んだ瞬間にバイト列を取っておく → 403 回避
    const videoResponses = new Map(); // url -> Buffer
    const responseHandler = async (response) => {
      try {
        const u = response.url();
        const ct = (response.headers()['content-type'] || '').toLowerCase();
        const isVideoCT = /video\//i.test(ct);
        const isVideoExt = /\.(mp4|webm|mov|m4v)(\?|$)/i.test(u);
        if (!isVideoCT && !isVideoExt) return;
        const cl = parseInt(response.headers()['content-length'] || '0', 10);
        if (cl > 200 * 1024 * 1024) return;
        const body = await response.body();
        if (body && body.length > 50 * 1024) {
          videoResponses.set(u, body);
        }
      } catch (_e) {}
    };
    page.on('response', responseHandler);

    // テンプレ復元防止のための徹底リセット
    // (1) クリーンURL遷移 (2) IndexedDB削除 (3) モーダル除去
    // (4) +New chat 意図的クリック (5) 構造ベースのチップ X 押し
    // (6) 残存検出 → 残ってたら例外
    await resetGrokSession(page, log);

    // ログイン確認
    const loginButton = await page.$('a[href*="login"], a[href*="auth"], button:has-text("Sign in"), button:has-text("ログイン")');
    if (loginButton) {
      throw new Error('Grok が未ログイン状態です。/api/grok-setup から手動ログインしてください。');
    }

    // 入力欄
    log('入力欄を探す');
    const input = page.locator('textarea:visible, [contenteditable="true"]:visible').first();
    await input.waitFor({ state: 'visible', timeout: 30000 });

    // Video モードに切替（Image モードがデフォルトの場合）
    log('動画モードに切替を試行');
    const videoTab = page.locator('[role="tab"], button, [role="button"]').filter({ hasText: /^\s*video\s*$|動画/i }).first();
    try {
      if (await videoTab.count()) {
        await videoTab.click({ timeout: 3000 });
        await page.waitForTimeout(500);
        log('動画モードに切替成功');
      } else {
        log('動画モードのタブが見つからず（既に動画モードか、UI 変更）');
      }
    } catch (_e) {
      log('動画モード切替クリック失敗（無視して続行）');
    }

    // 画像アップロード
    // 重要: テンプレカード一覧（"Add Girlfriend"等、サイズ200x300の巨大ボタン群）を
    // 絶対にクリックしない。`add` キーワードでテキストフィルタすると Add Girlfriend に
    // 誤マッチするため、(1) input[type=file] 直叩き優先、(2) filechooser のクリック対象は
    // 入力欄近傍のアイコン相当サイズに限定 する。
    log('参考画像をアップロード');
    ensureDirs();
    const fname = imageName && /\.[a-z0-9]+$/i.test(imageName) ? imageName : 'reference.png';
    const tmpPath = path.join(TMP_DIR, `up-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${fname}`);
    await fsp.writeFile(tmpPath, imageBuffer);
    try {
      // 戦略1: input[type=file] 直叩き（クリック不要・最も安全）
      const fi = page.locator('input[type="file"]');
      const fiCount = await fi.count();
      if (fiCount > 0) {
        log(`  input[type=file] ${fiCount}個発見 → setInputFiles`);
        await fi.last().setInputFiles(tmpPath);
        // アップロード完了待ち: 入力欄付近に thumbnail (img/picture) 出現
        const ok = await page.waitForFunction(() => {
          const input = document.querySelector('textarea, [contenteditable="true"]');
          if (!input) return false;
          const ir = input.getBoundingClientRect();
          for (const img of document.querySelectorAll('img, picture, [style*="background-image"]')) {
            const r = img.getBoundingClientRect();
            if (r.width < 24 || r.height < 24) continue;
            if (r.width > 200 || r.height > 200) continue; // テンプレカード除外
            // 入力欄の上方 250px 以内 or 入力欄内側
            if (r.bottom > ir.bottom + 5) continue;
            if (ir.top - r.bottom > 250) continue;
            if (r.right < ir.left - 50 || r.left > ir.right + 50) continue;
            return true;
          }
          return false;
        }, { timeout: 15000 }).catch(() => null);
        log(ok ? '  アップロード thumbnail 確認' : '  警告: thumbnail 未確認（15秒タイムアウト、続行）');
        await page.waitForTimeout(800);
      } else {
        // 戦略2: 入力欄近傍のアイコンボタンクリック → filechooser
        log('  input[type=file] 無し → 入力欄近傍のアイコンボタン経由');
        const fcReady = page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
        const click = await page.evaluate(() => {
          function visible(el) {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
          }
          const input = document.querySelector('textarea, [contenteditable="true"]');
          if (!input) return { ok: false, reason: 'no-input' };
          const inputRect = input.getBoundingClientRect();
          const candidates = [];
          for (const el of document.querySelectorAll('button, [role="button"], label')) {
            if (!visible(el)) continue;
            const r = el.getBoundingClientRect();
            // 入力欄の縦 ±200px、横 ±入力欄幅+50px
            if (r.bottom < inputRect.top - 200 || r.top > inputRect.bottom + 200) continue;
            if (r.right < inputRect.left - 50 || r.left > inputRect.right + 50) continue;
            // テンプレカード級の大型ボタン（200x300等）は除外
            if (r.width > 80 || r.height > 80) continue;
            const text = (el.textContent || '').trim();
            const aria = (el.getAttribute('aria-label') || '').toLowerCase();
            // テンプレカード文言は絶対除外
            if (/girlfriend|boyfriend|family/i.test(text)) continue;
            const isUpload =
              /upload|attach|paperclip|clip|file|画像|添付|アップロード/i.test(aria) ||
              /^(upload|attach|添付|画像|アップロード)$/i.test(text);
            if (!isUpload) continue;
            candidates.push({ el, r });
          }
          if (!candidates.length) return { ok: false, reason: 'no-candidate' };
          // 入力欄に近い順
          candidates.sort((a, b) =>
            Math.abs(a.r.top - inputRect.top) - Math.abs(b.r.top - inputRect.top));
          const best = candidates[0];
          best.el.click();
          return {
            ok: true,
            x: Math.round(best.r.left), y: Math.round(best.r.top),
            w: Math.round(best.r.width), h: Math.round(best.r.height),
            text: (best.el.textContent || '').trim().slice(0, 40),
            aria: best.el.getAttribute('aria-label') || '',
          };
        });
        if (click.ok) {
          log(`  uploadBtn クリック: text="${click.text}" aria="${click.aria}" @(${click.x},${click.y}) ${click.w}x${click.h}`);
          const chooser = await fcReady;
          if (chooser) {
            await chooser.setFiles(tmpPath);
            await page.waitForTimeout(2000);
          } else {
            log('  filechooser 未発火（クリック後3秒以内に出ず）');
            throw new Error('画像アップロードボタンを押したが filechooser が開かなかった');
          }
        } else {
          throw new Error(`画像アップロードボタンが見つかりません (${click.reason})`);
        }
      }
    } finally {
      try { await fsp.unlink(tmpPath); } catch (_e) {}
    }

    // プロンプト入力（クリック前にもう一度モーダル除去）
    log('プロンプト入力');
    await dismissModals(page, log);
    try {
      await input.click({ timeout: 8000 });
    } catch (_e) {
      log('通常クリック失敗 → force クリック');
      await input.click({ force: true, timeout: 5000 });
    }
    try { await input.fill(''); } catch (_e) {}
    try {
      await input.fill(prompt);
    } catch (_e) {
      await page.keyboard.type(prompt);
    }

    // 送信前のページ内 video URL スナップショット
    const beforeVideos = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('video'))
        .map(v => v.currentSrc || v.src || '')
        .filter(Boolean);
    });
    log(`送信前のページ内 video 数: ${beforeVideos.length}`);

    // 送信
    // Grok の送信ボタンはアイコンのみ（テキスト無し）なので構造ベースで特定。
    // 入力欄と同じ親コンテナ内、入力欄右端近傍のアイコンサイズ enabled ボタン。
    // upload/mic/menu/setting 系を明示除外（codex 助言）。
    log('送信');
    await dismissModals(page, log);

    // 送信ボタンが enabled 化するまで待機（fill 直後は disabled なケースあり）
    log('  送信ボタン enabled 化待機');
    const sendReady = await page.waitForFunction(() => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      const input = document.querySelector('textarea, [contenteditable="true"]');
      if (!input) return false;
      const ir = input.getBoundingClientRect();
      // 入力欄の親コンテナ（4階層上まで遡って一番大きいフォームっぽい範囲）
      let scope = input;
      for (let i = 0; i < 5 && scope.parentElement; i++) scope = scope.parentElement;
      for (const el of scope.querySelectorAll('button, [role="button"]')) {
        if (!visible(el)) continue;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < ir.top - 50 || r.top > ir.bottom + 50) continue;
        if (r.left < ir.right - 150 || r.left > ir.right + 150) continue;
        if (r.width < 20 || r.width > 80 || r.height < 20 || r.height > 80) continue;
        const text = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        if (/girlfriend|boyfriend|family|chibi|scribbli/i.test(text)) continue;
        if (/upload|attach|mic|microphone|menu|setting|file|paperclip|画像|添付|アップロード|マイク|設定/i.test(aria)) continue;
        if (/^(upload|attach|mic|menu)$/i.test(text)) continue;
        return true;
      }
      return false;
    }, { timeout: 15000 }).catch(() => null);
    if (!sendReady) log('  警告: 送信ボタン enabled 化タイムアウト（15秒、続行）');

    const sendInfo = await page.evaluate(() => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      const input = document.querySelector('textarea, [contenteditable="true"]');
      if (!input) return { ok: false, reason: 'no-input' };
      const inputRect = input.getBoundingClientRect();
      // 入力欄の親コンテナに絞る (codex 助言)
      let scope = input;
      for (let i = 0; i < 5 && scope.parentElement; i++) scope = scope.parentElement;
      const candidates = [];
      const allButtonsInScope = [];
      for (const el of scope.querySelectorAll('button, [role="button"]')) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < inputRect.top - 50 || r.top > inputRect.bottom + 50) continue;
        if (r.left < inputRect.right - 150 || r.left > inputRect.right + 150) continue;
        if (r.width < 20 || r.width > 80 || r.height < 20 || r.height > 80) continue;
        const text = (el.textContent || '').trim();
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true';
        allButtonsInScope.push({ text: text.slice(0, 30), aria, disabled, x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
        if (disabled) continue;
        if (/girlfriend|boyfriend|family|chibi|scribbli/i.test(text)) continue;
        // upload/mic/menu/setting/attach/file 明示除外 (codex 助言)
        if (/upload|attach|mic|microphone|menu|setting|file|paperclip|画像|添付|アップロード|マイク|設定/i.test(aria)) continue;
        if (/^(upload|attach|mic|menu)$/i.test(text)) continue;
        let priority = 0;
        if (/^(send|submit|送信|生成|generate|post)$/i.test(aria)) priority += 100;
        if (/send|submit|generate|post|送信|生成/i.test(aria)) priority += 50;
        if (el.getAttribute('type') === 'submit') priority += 30;
        priority += Math.max(0, r.right - inputRect.right + 100);
        candidates.push({ el, r, text, aria, priority });
      }
      if (!candidates.length) return { ok: false, reason: 'no-candidate', allButtonsInScope };
      candidates.sort((a, b) => b.priority - a.priority);
      const best = candidates[0];
      best.el.click();
      return {
        ok: true,
        text: best.text.slice(0, 40),
        aria: best.aria,
        x: Math.round(best.r.left), y: Math.round(best.r.top),
        w: Math.round(best.r.width), h: Math.round(best.r.height),
        priority: best.priority,
        candidateCount: candidates.length,
        allButtonsInScope,
      };
    });
    if (sendInfo.ok) {
      log(`送信ボタンクリック: text="${sendInfo.text}" aria="${sendInfo.aria}" @(${sendInfo.x},${sendInfo.y}) ${sendInfo.w}x${sendInfo.h} (候補${sendInfo.candidateCount}個, priority=${sendInfo.priority})`);
    } else {
      log(`送信ボタン未検出 (${sendInfo.reason}) — 入力欄スコープ内ボタン一覧:`);
      for (const b of (sendInfo.allButtonsInScope || []).slice(0, 20)) {
        log(`  - text="${b.text}" aria="${b.aria}" disabled=${b.disabled} @(${b.x},${b.y}) ${b.w}x${b.h}`);
      }
      log('  → Enter / Meta+Enter フォールバック');
      try { await input.press('Enter'); } catch (_e) {}
      await page.waitForTimeout(500);
      await page.keyboard.press('Meta+Enter').catch(() => {});
    }

    // 動画完了待ち
    log('動画生成を待機（最大 ' + Math.round(timeoutMs / 1000) + ' 秒）');
    const stable = await waitForGeneratedVideo(page, { timeoutMs, beforeVideos, log });
    if (!stable) throw new Error('生成動画の検出に失敗しました（タイムアウト）。grok.com の UI 変更の可能性。');

    log(`動画URL確定: ${stable.url.slice(0, 80)}... (readyState=${stable.readyState})`);

    // ダウンロード（ネットワーク応答キャッシュ優先）
    log('動画をダウンロード');
    try {
      const buf = await downloadGrokVideo(ctx, page, stable.url, videoResponses, log);
      log('ダウンロード完了: ' + buf.length + ' bytes');
      return { buffer: buf, mime: 'video/mp4', sourceUrl: stable.url };
    } finally {
      try { page.off('response', responseHandler); } catch (_e) {}
    }
  });
}

async function waitForGeneratedVideo(page, { timeoutMs, beforeVideos, log }) {
  const start = Date.now();
  let lastUrl = '';
  let stableSince = 0;
  let lastReport = 0;
  const beforeSet = new Set(beforeVideos || []);

  while (Date.now() - start < timeoutMs) {
    const result = await page.evaluate((beforeArr) => {
      const before = new Set(beforeArr);
      const vids = Array.from(document.querySelectorAll('video'));
      const candidates = vids
        .map(v => ({
          src: v.currentSrc || v.src || (v.querySelector('source') && v.querySelector('source').src) || '',
          readyState: v.readyState || 0,
          duration: v.duration || 0,
          paused: v.paused,
        }))
        .filter(v => v.src && !before.has(v.src));
      const totalVideos = vids.length;
      if (!candidates.length) return { found: false, totalVideos };
      // duration が確定しているもの優先
      candidates.sort((a, b) => (b.duration || 0) - (a.duration || 0));
      return { found: true, ...candidates[0], totalVideos };
    }, [...beforeSet]);

    if (Date.now() - lastReport > 5000) {
      lastReport = Date.now();
      if (!result.found) {
        log(`待機中: 新規 video なし (video総数=${result.totalVideos})`);
      } else {
        log(`動画検出中: readyState=${result.readyState}, duration=${result.duration}`);
      }
    }

    if (result.found && result.readyState >= 2 && result.duration > 0) {
      if (result.src === lastUrl) {
        if (!stableSince) stableSince = Date.now();
        else if (Date.now() - stableSince >= 3000) {
          return { url: result.src, readyState: result.readyState, duration: result.duration };
        }
      } else {
        lastUrl = result.src;
        stableSince = 0;
      }
    }
    await page.waitForTimeout(800);
  }
  return null;
}

async function downloadGrokVideo(ctx, page, url, videoResponses, log) {
  // 0. ネットワーク応答キャッシュから取得（最優先・最堅牢）
  if (videoResponses && videoResponses.size) {
    if (videoResponses.has(url)) {
      log('ネットワーク応答キャッシュにヒット (URL一致)');
      return videoResponses.get(url);
    }
    // URL が blob: でブラウザ内部生成だった場合、対応する http(s) 応答を取る
    let largest = null;
    let largestUrl = '';
    for (const [u, b] of videoResponses.entries()) {
      if (!largest || b.length > largest.length) { largest = b; largestUrl = u; }
    }
    if (largest) {
      log(`ネットワーク応答キャッシュから最大の動画を採用 (${largestUrl.slice(0, 80)}..., ${largest.length} bytes)`);
      return largest;
    }
  }

  // 1. UI のダウンロードボタン（広めのセレクタ）
  log('UI のダウンロードボタンを探索');
  const dlSelectors = [
    'button[aria-label*="download" i]',
    'button[aria-label*="save" i]',
    'a[download]',
    'a[aria-label*="download" i]',
    '[role="button"][aria-label*="download" i]',
    'button:has-text("Download")',
    'button:has-text("Save")',
    'button:has-text("保存")',
    'button:has-text("ダウンロード")',
  ];
  for (const sel of dlSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (!(await btn.count())) continue;
      log('  DLボタン発見: ' + sel);
      const dlPromise = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
      try { await btn.click({ timeout: 3000 }); } catch (_e) {
        try { await btn.click({ force: true, timeout: 2000 }); } catch (_e2) {}
      }
      const download = await dlPromise;
      if (download) {
        const stream = await download.createReadStream();
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        const buf = Buffer.concat(chunks);
        log('  DLボタン経由で取得成功: ' + buf.length + ' bytes');
        return buf;
      }
    } catch (_e) {}
  }

  // 2. 特殊スキーム
  if (url.startsWith('blob:')) {
    log('blob: URL を fetch + base64 化');
    const dataUrl = await page.evaluate(async (u) => {
      try {
        const r = await fetch(u);
        const blob = await r.blob();
        return await new Promise((resolve, reject) => {
          const fr = new FileReader();
          fr.onload = () => resolve(fr.result);
          fr.onerror = reject;
          fr.readAsDataURL(blob);
        });
      } catch (e) { return null; }
    }, url);
    if (dataUrl) {
      const comma = dataUrl.indexOf(',');
      return Buffer.from(dataUrl.slice(comma + 1), 'base64');
    }
  }
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    return Buffer.from(url.slice(comma + 1), 'base64');
  }

  // 3. ctx.request に Referer を明示
  log('ctx.request で Referer 付きで取得を試行');
  try {
    const res = await ctx.request.get(url, {
      headers: { Referer: 'https://grok.com/imagine', Origin: 'https://grok.com' },
    });
    if (res.ok()) return await res.body();
    log(`  失敗: HTTP ${res.status()}`);
  } catch (e) {
    log('  例外: ' + (e.message || e));
  }

  // 4. ページ内 fetch
  log('page.evaluate fetch で取得を試行');
  const dataUrl = await page.evaluate(async (u) => {
    try {
      const r = await fetch(u, { credentials: 'include' });
      if (!r.ok) return null;
      const blob = await r.blob();
      return await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
    } catch (_e) { return null; }
  }, url);
  if (dataUrl) {
    const comma = dataUrl.indexOf(',');
    return Buffer.from(dataUrl.slice(comma + 1), 'base64');
  }

  // 5. 全戦略失敗
  throw new Error('動画ダウンロード失敗: 全戦略で取得不可（ネットワークキャッシュにも残っていない）');
}

/**
 * 入力欄の近傍にある「テンプレートチップの X 閉じボタン」を構造ベースで探してクリック。
 * チップ親要素のテキストには依存しない（"Add Girlfriend" など Grok 側の文言変動に強い）。
 * 安全策:
 *   - 入力欄の上方200px以内、左右は入力欄±50px以内のみ対象
 *   - サイズ 12〜40px 角の小ボタンのみ（大型ボタンは絶対に触らない）
 *   - aria-label/テキスト/svg-only で close-like と判定
 *   - "new" を含むものは除外（サイドバーの「+ New chat」誤クリック防止）
 */
async function clearNearbyTemplateChip(page, log) {
  const result = await page.evaluate(() => {
    function visible(el) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    }
    const input = document.querySelector('textarea, [contenteditable="true"]');
    if (!input) return { ok: false, reason: 'no-input', clicked: 0 };
    const inputRect = input.getBoundingClientRect();
    const candidates = Array.from(document.querySelectorAll('button, [role="button"]'));
    let clicked = 0;
    const clickedTexts = [];
    for (const btn of candidates) {
      if (!visible(btn)) continue;
      const r = btn.getBoundingClientRect();
      // 入力欄の上方 200px 以内
      if (r.bottom > inputRect.top + 5) continue;
      if (inputRect.top - r.bottom > 200) continue;
      // 左右は入力欄の範囲±50px
      if (r.right < inputRect.left - 50 || r.left > inputRect.right + 50) continue;
      // X ボタンサイズ
      if (r.width < 12 || r.width > 40 || r.height < 12 || r.height > 40) continue;
      const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
      const text = (btn.textContent || '').trim();
      const hasSvg = !!btn.querySelector('svg');
      // "new" を含むものは除外（New chat 誤クリック防止）
      if (/new/i.test(aria) || /new/i.test(text)) continue;
      const isCloseLike =
        /close|remove|dismiss|clear|×|✕|✖/i.test(aria) ||
        /^(×|✕|✖|x)$/i.test(text) ||
        (hasSvg && text === '');
      if (!isCloseLike) continue;
      try {
        btn.click();
        clicked++;
        clickedTexts.push(aria || text || 'svg-only');
      } catch (_e) {}
    }
    return { ok: clicked > 0, clicked, clickedTexts };
  });
  if (result.ok) {
    log(`  チップ X ボタン ${result.clicked} 個クリック: ${result.clickedTexts.join(',')}`);
    await page.waitForTimeout(500);
  } else {
    log('  チップ X ボタン未検出');
  }
  return result.ok;
}

/**
 * サイドバーの「+ New chat」を多段戦略でクリック。
 * 戦略1: テキスト一致（サイドバー左400px以内、位置制限なし）
 * 戦略2: aria-label 一致（位置不問）
 * 戦略3: href 一致（/chat/new 系のリンク）
 * 戦略4: サイドバーが折り畳み中なら開いてから戦略1再実行
 * 戦略5: キーボードショートカット
 * 安全策: テキスト/aria/href のいずれかが必ず "new" 系を含むことを必須にして
 * サイドバー折り畳み中でも "+" 単独で誤クリックしないようにする。
 */
async function clickNewChat(page, log) {
  async function tryByText(extraLeftPx = 400) {
    return page.evaluate((left) => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      for (const el of document.querySelectorAll('button, a, [role="button"]')) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left > left) continue;
        const text = (el.textContent || '').trim();
        if (text.length > 80) continue;
        if (!/new\s*chat|new\s*conversation|new\s*thread|新しいチャット|新規チャット|新規会話|新しい会話/i.test(text)) continue;
        el.click();
        return { ok: true, text, x: Math.round(r.left), y: Math.round(r.top) };
      }
      return { ok: false };
    }, extraLeftPx);
  }
  async function tryByAria() {
    return page.evaluate(() => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      for (const el of document.querySelectorAll('button, a, [role="button"]')) {
        if (!visible(el)) continue;
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        if (!aria) continue;
        if (!/new\s*chat|new\s*conversation|new\s*thread|新しいチャット|新規チャット/i.test(aria)) continue;
        el.click();
        return { ok: true, aria };
      }
      return { ok: false };
    });
  }
  async function tryByHref() {
    return page.evaluate(() => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      for (const a of document.querySelectorAll('a[href]')) {
        if (!visible(a)) continue;
        const href = a.getAttribute('href') || '';
        if (!/\/(chat|imagine)\/(new|create)$|\/(chat|imagine)\?.*new=1|^\/$/.test(href)) continue;
        const text = (a.textContent || '').trim();
        // アイコンのみリンクも許容するが、テキストありなら "new" を含むこと
        if (text && !/new|新|home|ホーム/i.test(text)) continue;
        a.click();
        return { ok: true, href, text };
      }
      return { ok: false };
    });
  }
  async function expandSidebar() {
    // サイドバートグル候補（aria に "sidebar" / "navigation" / "menu"、左端付近）
    return page.evaluate(() => {
      function visible(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
      }
      for (const el of document.querySelectorAll('button, [role="button"]')) {
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.left > 80) continue; // 画面左端
        if (r.top > 100) continue; // 画面上端
        const aria = (el.getAttribute('aria-label') || '').toLowerCase();
        if (/sidebar|navigation|menu|expand|open/.test(aria)) {
          el.click();
          return { ok: true, aria };
        }
      }
      return { ok: false };
    });
  }

  let r = await tryByText(400);
  if (r.ok) { log(`  + New chat クリック (text): "${r.text}" @(${r.x},${r.y})`); await page.waitForTimeout(1500); return true; }
  r = await tryByAria();
  if (r.ok) { log(`  + New chat クリック (aria): "${r.aria}"`); await page.waitForTimeout(1500); return true; }
  r = await tryByHref();
  if (r.ok) { log(`  + New chat クリック (href): "${r.href}" "${r.text}"`); await page.waitForTimeout(1500); return true; }

  // サイドバーを開いて再試行
  const sb = await expandSidebar();
  if (sb.ok) {
    log(`  サイドバー展開: "${sb.aria}"`);
    await page.waitForTimeout(800);
    r = await tryByText(400);
    if (r.ok) { log(`  + New chat クリック (after expand): "${r.text}"`); await page.waitForTimeout(1500); return true; }
  }

  // キーボードショートカット
  log('  + New chat ボタン未検出 → Meta+Shift+O ショートカット試行');
  await page.keyboard.press('Meta+Shift+O').catch(() => {});
  await page.waitForTimeout(1500);
  return false;
}

/**
 * 診断ダンプ: 現状を log に出す。観測ベースで修正するために必須。
 */
async function dumpGrokDiagnostics(page, log, label = '') {
  const diag = await page.evaluate(() => {
    function visible(el) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    }
    const url = location.href;
    let lsKeys = [], ssKeys = [];
    try { lsKeys = Object.keys(localStorage); } catch (_e) {}
    try { ssKeys = Object.keys(sessionStorage); } catch (_e) {}
    const bodyText = (document.body && document.body.innerText || '').slice(0, 8000);
    const hasGirlfriend = /girlfriend|boyfriend/i.test(bodyText);
    const hasTemplate = /template|テンプレート/i.test(bodyText);
    const hasCharacter = /character|キャラクター/i.test(bodyText);
    // 入力欄
    const input = document.querySelector('textarea, [contenteditable="true"]');
    const inputRect = input ? input.getBoundingClientRect() : null;
    // ボタン候補（上部 500px と左 450px）
    const buttons = [];
    for (const b of document.querySelectorAll('button, a, [role="button"]')) {
      if (!visible(b)) continue;
      const r = b.getBoundingClientRect();
      if (r.top > 500 && r.left > 450) continue;
      buttons.push({
        text: (b.textContent || '').trim().slice(0, 60),
        aria: b.getAttribute('aria-label') || '',
        href: b.getAttribute('href') || '',
        x: Math.round(r.left), y: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
        tag: b.tagName.toLowerCase(),
      });
    }
    // video 数
    const videos = document.querySelectorAll('video').length;
    // chat history 検出（リスト系のロール）
    const histItems = document.querySelectorAll('[role="listitem"], [role="article"], li').length;
    return { url, lsKeys, ssKeys, hasGirlfriend, hasTemplate, hasCharacter, inputRect, buttons, videos, histItems };
  });
  log(`[診断${label ? ' ' + label : ''}] URL: ${diag.url}`);
  log(`[診断] storage: ls=${diag.lsKeys.length}キー(${diag.lsKeys.filter(k => /template|character|girlfriend|preset/i.test(k)).join(',') || '関連無し'}) ss=${diag.ssKeys.length}キー`);
  log(`[診断] body文字: girlfriend=${diag.hasGirlfriend} template=${diag.hasTemplate} character=${diag.hasCharacter}`);
  log(`[診断] video数=${diag.videos} 履歴項目数=${diag.histItems} 入力欄=${diag.inputRect ? `(${Math.round(diag.inputRect.left)},${Math.round(diag.inputRect.top)}) ${Math.round(diag.inputRect.width)}x${Math.round(diag.inputRect.height)}` : 'なし'}`);
  log(`[診断] 上部/サイドバー可視ボタン ${diag.buttons.length} 個:`);
  for (const b of diag.buttons.slice(0, 40)) {
    log(`  - <${b.tag}> "${b.text}" aria="${b.aria}" href="${b.href}" @(${b.x},${b.y}) ${b.w}x${b.h}`);
  }
  return diag;
}

/**
 * Grok のテンプレ状態を徹底リセットする。
 * codex 助言に基づく多段防御:
 *   1. /imagine にクリーンパスで遷移（addInitScript で storage は既に消えてる）
 *   2. URL にパラメータが残っていれば再遷移
 *   3. IndexedDB から template/character 系を削除
 *   4. モーダル除去
 *   5. + New chat を意図的にクリック → 必要なら /imagine 再遷移
 *   6. 構造ベースのチップ X クリック（補助）
 *   7. fail-fast: 入力欄近傍に "Girlfriend" / "Template" / "Character" 文字列が
 *      残っていたら例外（誤適用での生成を防止）
 */
async function resetGrokSession(page, log) {
  log('Grok セッションをリセット');

  // 1. クリーン URL で遷移
  log('  /imagine に遷移');
  await page.goto('https://grok.com/imagine', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);

  // 2. URL にパラメータが残っていれば剥がす（template= 含む）
  try {
    const u = new URL(page.url());
    if (u.search || u.hash) {
      log(`  URL パラメータ ${u.search}${u.hash} を剥がして再遷移`);
      await page.goto(u.origin + u.pathname, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
    }
  } catch (_e) {}

  // 3. IndexedDB の template/character 系 DB を削除（imagine は除外: 核心 DB の可能性）
  try {
    const idb = await page.evaluate(async () => {
      try {
        if (!indexedDB || !indexedDB.databases) return [];
        const dbs = await indexedDB.databases();
        const removed = [];
        for (const db of dbs) {
          if (!db.name) continue;
          if (/template|character|girlfriend|preset/i.test(db.name)) {
            try { indexedDB.deleteDatabase(db.name); removed.push(db.name); } catch (_e) {}
          }
        }
        return removed;
      } catch (_e) { return []; }
    });
    if (idb.length) log(`  IndexedDB 削除: ${idb.join(',')}`);
  } catch (_e) {}

  // 4. モーダル除去
  await dismissModals(page, log);

  // 5. 入力欄上方の "選択中" チップだけクリア（テンプレカード一覧 y≈57 とは別物）
  await clearNearbyTemplateChip(page, log);

  // 6. 診断ダンプ
  await dumpGrokDiagnostics(page, log, 'after-reset');

  // 7. fail-fast 検証: 入力欄の上方 ±150px だけを見る。
  //   テンプレカード一覧は y≈57 で固定、入力欄は通常下部にある。
  //   入力欄付近に Girlfriend/Boyfriend 文字が出るのは「選択中チップ」のときだけ。
  const residue = await page.evaluate(() => {
    const input = document.querySelector('textarea, [contenteditable="true"]');
    if (!input) return { hit: false, reason: 'no-input', sample: '' };
    const inputRect = input.getBoundingClientRect();
    const lines = [];
    for (const el of document.querySelectorAll('*')) {
      try {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        // 入力欄の上 150px 以内のみ（カード一覧は除外される）
        if (r.bottom > inputRect.top + 5) continue;
        if (inputRect.top - r.bottom > 150) continue;
        if (r.right < inputRect.left - 50 || r.left > inputRect.right + 50) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none') continue;
        const t = (el.textContent || '').trim();
        if (t.length > 0 && t.length < 100) lines.push(t);
      } catch (_e) {}
    }
    const joined = lines.join(' | ');
    return {
      hit: /girlfriend|boyfriend/i.test(joined),
      sample: joined.slice(0, 600),
    };
  });
  if (residue.hit) {
    log(`⚠️ 入力欄付近にテンプレ選択中チップ検出: ${residue.sample}`);
    throw new Error('Grok の入力欄付近にテンプレが選択された状態です。Grok ブラウザでテンプレを閉じてから再実行してください。');
  }
  log('入力欄付近のテンプレ残存検証 OK');
}

/**
 * 画面に開いているモーダル/ダイアログを閉じる。
 *  - Escape キーを 2 回押す
 *  - 残れば dialog-portal 内の close/閉じる/Got it/OK 系ボタンをクリック
 *  - 最後に dialog-portal 内の data-state="open" が消えるのを待つ
 */
async function dismissModals(page, log) {
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(250);
  }
  const closeSelectors = [
    '#dialog-portal button[aria-label*="close" i]',
    '#dialog-portal button[aria-label*="dismiss" i]',
    '#dialog-portal button[aria-label*="閉じる" i]',
    '#dialog-portal button:has-text("Close")',
    '#dialog-portal button:has-text("Dismiss")',
    '#dialog-portal button:has-text("閉じる")',
    '#dialog-portal button:has-text("OK")',
    '#dialog-portal button:has-text("Got it")',
    '#dialog-portal button:has-text("Continue")',
    '#dialog-portal button:has-text("Skip")',
    '#dialog-portal button:has-text("Later")',
  ];
  for (const sel of closeSelectors) {
    try {
      const btn = page.locator(sel).first();
      if (await btn.count()) {
        await btn.click({ timeout: 1500 });
        await page.waitForTimeout(400);
      }
    } catch (_e) {}
  }
  // 最終確認: dialog-portal が空 or data-state=closed になるまで（最大3秒）
  const cleared = await page.waitForFunction(() => {
    const portal = document.getElementById('dialog-portal');
    if (!portal) return true;
    const open = portal.querySelector('[data-state="open"]');
    return !open;
  }, { timeout: 3000 }).catch(() => null);
  if (!cleared) {
    log && log('ダイアログが閉じきりませんでした（force click でフォールバックします）');
  }
}

module.exports = {
  isAvailable,
  setup,
  status,
  generateVideo,
  shutdown,
};
