'use strict';

/**
 * ChatGPT (chatgpt.com) Web UI を Playwright で自動操作して画像生成するモジュール。
 *
 * 構造（Codex 助言準拠）:
 *  - サーバ起動時には何もせず、最初の /api/chatgpt-* 呼び出しで lazy 起動
 *  - launchPersistentContext({ channel: 'chrome', headless: false }) を 1 つだけ保持
 *  - 専用 user-data-dir（プロジェクト下 .chatgpt_profile）にログインを永続化
 *  - 並列リクエストは直列キューで処理（1 profile = 1 worker）
 *  - playwright-extra / stealth は使わない（OpenAI Help が CAPTCHA 増加要因と明示）
 */

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const browserBackend = require('./browser_backend');

let chromium;
try {
  chromium = require('playwright').chromium;
} catch (_e) {
  chromium = null;
}

const PROFILE_DIR = path.join(__dirname, '.chatgpt_profile');
const TMP_DIR = path.join(__dirname, '.chatgpt_tmp');
const PROFILE_ALIAS = 'chatgpt';

let browserContextPromise = null; // 起動中なら Promise、起動済みなら Promise<Context>
let lastContextInfo = null;       // 直近の getContext 情報（liveView 等）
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
  if (!chromium) throw new Error('Playwright がインストールされていません。`npm install` してください。');
  // 既存のコンテキストが死んでいないかチェック (Steel タイムアウト対策)
  if (browserContextPromise) {
    try {
      const ctx = await browserContextPromise;
      const browser = ctx.browser && ctx.browser();
      if (browser && !browser.isConnected()) {
        console.log('[chatgpt] 既存セッションが切断済み → 再作成');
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
    // ChatGPT は local 固定（CHATGPT_BACKEND 環境変数で上書き可、デフォルト local）
    const backend = process.env.CHATGPT_BACKEND || 'local';
    const { context, info } = await browserBackend.getContext({
      profileDir: PROFILE_DIR,
      profileAlias: PROFILE_ALIAS,
      backend,
    });
    lastContextInfo = info;
    context.on('close', () => { browserContextPromise = null; lastContextInfo = null; });
    return context;
  })();
  return browserContextPromise;
}

function getContextInfo() { return lastContextInfo; }

async function shutdown() {
  if (!browserContextPromise) return;
  try {
    const ctx = await browserContextPromise;
    await ctx.close();
  } catch (_e) {}
  browserContextPromise = null;
}

/* =========================================================================
 *  キュー（直列化）
 * ========================================================================= */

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
      try {
        const result = await taskFn();
        resolve(result);
      } catch (err) {
        reject(err);
      }
    }
  } finally {
    queueRunning = false;
  }
}

/* =========================================================================
 *  公開API
 * ========================================================================= */

/**
 * 自動化用ブラウザを起動して chatgpt.com を開く（初回ログイン用）。
 * 既に起動済みなら新しいタブを開いて chatgpt.com を表示。
 */
async function setup() {
  const ctx = await getContext();
  let page = ctx.pages()[0];
  if (!page) page = await ctx.newPage();
  await page.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' });
  const info = getContextInfo() || {};
  if (info.backend === 'browserbase' || info.backend === 'steel') {
    const svc = info.backend === 'browserbase' ? 'Browserbase' : 'Steel.dev';
    return {
      ok: true,
      backend: info.backend,
      liveView: info.liveView,
      message: info.liveView
        ? `🌥️ ${svc} クラウドブラウザを起動しました。下記の Live View URL を Mac のブラウザで開いて ChatGPT にログインしてください: ${info.liveView}`
        : `🌥️ ${svc} セッション開始。Live View URL はダッシュボードから確認してください`,
    };
  }
  return {
    ok: true,
    backend: 'local',
    message: '専用ブラウザを開きました。ChatGPTにログインしてください。完了後はそのままにしておけば次回以降ログイン不要です。',
  };
}

/**
 * ログイン状態かどうかを軽く判定。
 */
async function status() {
  if (!chromium) return { available: false, loggedIn: false };
  if (!browserContextPromise) return { available: true, started: false, loggedIn: false };
  try {
    const ctx = await browserContextPromise;
    const cookies = await ctx.cookies('https://chatgpt.com');
    const hasSession = cookies.some(c => /__Secure-next-auth\.session-token|session/.test(c.name));
    return { available: true, started: true, loggedIn: hasSession };
  } catch (_e) {
    return { available: true, started: false, loggedIn: false };
  }
}

/**
 * prompt + 任意の参考画像（Buffer）を ChatGPT に投入し、生成画像のバイト列を返す。
 */
async function generateImage({ prompt, imageBuffer, imageMime, imageName, timeoutMs = 240000, log = () => {} }) {
  if (!prompt || typeof prompt !== 'string') throw new Error('prompt が必要です');
  return enqueue(async () => {
    const ctx = await getContext();
    let page = ctx.pages()[0];
    if (!page || page.isClosed()) page = await ctx.newPage();

    log('chatgpt.com に遷移');
    await page.goto('https://chatgpt.com/?model=gpt-4o&temporary-chat=false', { waitUntil: 'domcontentloaded' });

    // ログイン確認（簡易）
    const loginButton = await page.$('a[href*="auth/login"], button:has-text("Log in")');
    if (loginButton) {
      throw new Error('ChatGPT が未ログイン状態です。/api/chatgpt-setup から手動ログインしてください。');
    }

    // 入力欄を待つ
    log('入力欄を探す');
    const input = page.locator('#prompt-textarea, textarea[data-id="root"], div[contenteditable="true"][data-id]').first();
    await input.waitFor({ state: 'visible', timeout: 30000 });

    // 参考画像があれば添付
    if (imageBuffer && imageBuffer.length) {
      log('参考画像を添付');
      ensureDirs();
      const fname = imageName && /\.[a-z0-9]+$/i.test(imageName) ? imageName : 'reference.png';
      const tmpPath = path.join(TMP_DIR, `up-${Date.now()}-${Math.random().toString(36).slice(2,8)}-${fname}`);
      await fsp.writeFile(tmpPath, imageBuffer);
      try {
        // ① +ボタン →（"画像を追加"等のメニュー） → filechooser
        // ② 直接 input[type=file] にセット
        const plusBtn = page.locator('[data-testid="composer-plus-btn"]').first();
        let fcReady = page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
        try { await plusBtn.click({ timeout: 3000 }); } catch (_e) {}
        let chooser = await fcReady;
        if (!chooser) {
          // メニューが開いた可能性 → "ファイルを追加" 系を探す
          const menuTrigger = page.locator(
            'div[role="menuitem"]:has-text("ファイル"), div[role="menuitem"]:has-text("File"), ' +
            'div[role="menuitem"]:has-text("画像"), div[role="menuitem"]:has-text("Image"), ' +
            'div[role="menuitem"]:has-text("アップロード"), div[role="menuitem"]:has-text("Upload")'
          ).first();
          if (await menuTrigger.count()) {
            fcReady = page.waitForEvent('filechooser', { timeout: 5000 }).catch(() => null);
            try { await menuTrigger.click({ timeout: 3000 }); } catch (_e) {}
            chooser = await fcReady;
          }
        }
        if (chooser) {
          await chooser.setFiles(tmpPath);
        } else {
          // 最終手段: 直接 input[type="file"] にセット
          const fileInput = page.locator('input[type="file"]').first();
          await fileInput.setInputFiles(tmpPath);
        }
        // アップロード完了サムネイル待ち（出ない場合もあるので甘めに待機）
        await page.waitForTimeout(2500);
      } finally {
        // 一時ファイル削除（送信済みなのでサーバ側ローカルから消してOK）
        try { await fsp.unlink(tmpPath); } catch (_e) {}
      }
    }

    // 送信前のページ内画像URLスナップショット（差分検出用）
    const beforeImgs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('img'))
        .map(im => im.currentSrc || im.src || '')
        .filter(Boolean);
    });
    log(`送信前のページ内 img 数: ${beforeImgs.length}`);

    // プロンプト入力
    log('プロンプト入力');
    await input.click();
    await input.fill('');
    await input.fill(prompt);

    // 送信
    log('送信');
    const sendBtn = page.locator(
      'button[data-testid="send-button"], button[aria-label="Send prompt"], button[aria-label="送信"], form button[type="submit"]'
    ).first();
    await sendBtn.waitFor({ state: 'visible', timeout: 15000 });
    await sendBtn.click();

    // 新しい大きな画像（≥256x256）がページに出現するのを待つ（DOM構造非依存）
    // ガードレール拒否（"may violate our guardrails"等）を検出したら即停止
    log('生成画像を待機（最大 ' + Math.round(timeoutMs / 1000) + ' 秒）');
    const stable = await waitForGeneratedImage(page, { timeoutMs, beforeImgs, log });
    if (!stable) throw new Error('生成画像の検出に失敗しました（タイムアウト）。chatgpt.com のUI変更の可能性。');
    if (stable.guardrail) {
      // ChatGPT 側のセンシティブフィルタによる拒否。本ツールの不具合ではない。
      const e = new Error(`⚠️ ChatGPT 側のセンシティブフィルタで生成が拒否されました（このツールの不具合ではなく ChatGPT 側の仕様）。\n\nChatGPT のメッセージ:\n「${stable.guardrailText}」\n\n対処: プロンプトの表現を少し変える（例: 露出度を下げる、特定の言葉を一般語に置き換える）か、しばらく時間を置いて再生成してください。`);
      e.code = 'GUARDRAIL';
      throw e;
    }

    log('画像URL確定: ' + stable.url.slice(0, 80) + '...  (' + stable.naturalWidth + 'x' + stable.naturalHeight + ')');

    // ブラウザコンテキスト経由で取得（Cookie 認証込み）
    log('画像をダウンロード中');
    const buf = await downloadGeneratedImage(ctx, page, stable.url, log);
    log('ダウンロード完了: ' + buf.length + ' bytes');
    return { buffer: buf, mime: 'image/png', sourceUrl: stable.url };
  });
}

/**
 * ChatGPT Plus のブラウザを使ってテキスト応答を取得（API 課金ゼロ）。
 * 一時チャット (temporary-chat=true) で履歴汚染を防止。
 */
async function generateText({ prompt, jsonMode = false, timeoutMs = 90000, log = () => {} }) {
  if (!prompt || typeof prompt !== 'string') throw new Error('prompt が必要です');
  return enqueue(async () => {
    const ctx = await getContext();
    let page = ctx.pages()[0];
    if (!page || page.isClosed()) page = await ctx.newPage();

    log('chatgpt.com に遷移（一時チャット）');
    await page.goto('https://chatgpt.com/?model=gpt-4o-mini&temporary-chat=true', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(800);

    const loginButton = await page.$('a[href*="auth/login"], button:has-text("Log in")');
    if (loginButton) {
      throw new Error('ChatGPT が未ログイン状態です。/api/chatgpt-setup から手動ログインしてください。');
    }

    const input = page.locator('#prompt-textarea, textarea[data-id="root"], div[contenteditable="true"][data-id]').first();
    await input.waitFor({ state: 'visible', timeout: 30000 });

    const finalPrompt = jsonMode
      ? prompt + '\n\n【厳守】出力は valid JSON のみ。前置き・解説・コードブロック (```) は一切含めず、{ から } までだけを出力してください。'
      : prompt;

    const beforeMsgCount = await page.evaluate(() =>
      document.querySelectorAll('[data-message-author-role="assistant"]').length
    );

    log('プロンプト入力＆送信');
    try { await input.click({ timeout: 5000 }); } catch (_e) {}
    try { await input.fill(''); } catch (_e) {}
    try { await input.fill(finalPrompt); } catch (_e) { await page.keyboard.type(finalPrompt); }

    const sendBtn = page.locator(
      'button[data-testid="send-button"], button[aria-label="Send prompt"], button[aria-label="送信"], form button[type="submit"]'
    ).first();
    await sendBtn.waitFor({ state: 'visible', timeout: 15000 });
    await sendBtn.click();

    log('応答待機 (' + Math.round(timeoutMs / 1000) + '秒)');
    const start = Date.now();
    let lastText = '';
    let stableSince = 0;

    while (Date.now() - start < timeoutMs) {
      const r = await page.evaluate(() => {
        const msgs = document.querySelectorAll('[data-message-author-role="assistant"]');
        const last = msgs[msgs.length - 1];
        const text = last ? (last.innerText || last.textContent || '') : '';
        const stopBtn = document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop" i], button[aria-label*="停止"]');
        return { count: msgs.length, text, isGenerating: !!stopBtn };
      });

      const guard = detectGuardrailMessage(r.text);
      if (guard) {
        const e = new Error(`ChatGPT がリクエストを拒否しました: ${guard}`);
        e.code = 'GUARDRAIL';
        throw e;
      }

      if (r.count > beforeMsgCount && !r.isGenerating && r.text && r.text.length > 0) {
        if (r.text === lastText) {
          if (!stableSince) stableSince = Date.now();
          else if (Date.now() - stableSince >= 1500) {
            let out = r.text.trim();
            if (jsonMode) {
              out = out.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
              const a = out.indexOf('{'), b = out.lastIndexOf('}');
              if (a >= 0 && b > a) out = out.slice(a, b + 1);
            }
            return out;
          }
        } else {
          lastText = r.text;
          stableSince = 0;
        }
      }
      await page.waitForTimeout(500);
    }
    throw new Error('テキスト応答タイムアウト');
  });
}

async function downloadGeneratedImage(ctx, page, url, log) {
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    const meta = url.slice(0, comma);
    const body = url.slice(comma + 1);
    if (meta.includes(';base64')) return Buffer.from(body, 'base64');
    return Buffer.from(decodeURIComponent(body), 'utf8');
  }
  if (url.startsWith('blob:')) {
    log('blob: URL を canvas 経由で取得');
    const dataUrl = await page.evaluate(async (u) => {
      const r = await fetch(u);
      const blob = await r.blob();
      return await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = reject;
        fr.readAsDataURL(blob);
      });
    }, url);
    const comma = dataUrl.indexOf(',');
    return Buffer.from(dataUrl.slice(comma + 1), 'base64');
  }
  // 通常 URL — Cookie 込みで取得
  const res = await ctx.request.get(url);
  if (!res.ok()) {
    log('ctx.request.get 失敗 → page.evaluate fallback');
    // ブラウザ内で fetch してみる（Cookie 同origin前提）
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
    if (!dataUrl) throw new Error(`画像ダウンロード失敗: HTTP ${res.status()}`);
    const comma = dataUrl.indexOf(',');
    return Buffer.from(dataUrl.slice(comma + 1), 'base64');
  }
  return await res.body();
}

/**
 * 送信後にページに新しく追加された大きな画像（生成画像）を検出。
 * DOM構造（assistant メッセージ）には依存しない。
 * 小さすぎる画像（アバター・絵文字・既存UI画像）は除外。
 */
async function waitForGeneratedImage(page, { timeoutMs, beforeImgs, log }) {
  const start = Date.now();
  let lastUrl = '';
  let lastSize = '';
  let stableSince = 0;
  let lastReport = 0;
  const beforeSet = new Set(beforeImgs || []);

  while (Date.now() - start < timeoutMs) {
    const result = await page.evaluate((beforeArr) => {
      const before = new Set(beforeArr);
      const imgs = Array.from(document.querySelectorAll('img'));
      const candidates = imgs
        .map(im => ({
          src: im.currentSrc || im.src || '',
          naturalWidth: im.naturalWidth || 0,
          naturalHeight: im.naturalHeight || 0,
          complete: im.complete,
        }))
        .filter(im => im.src
          && !before.has(im.src)
          && im.naturalWidth >= 256
          && im.naturalHeight >= 256);
      const totalImgs = imgs.length;
      const sizesSample = imgs.slice(0, 5).map(im => `${im.naturalWidth}x${im.naturalHeight}`);

      // 直近のアシスタントメッセージのテキスト取得（ガードレール検出用）
      const assistantMsgs = document.querySelectorAll('[data-message-author-role="assistant"]');
      const lastAssistant = assistantMsgs.length ? assistantMsgs[assistantMsgs.length - 1] : null;
      const assistantText = lastAssistant ? (lastAssistant.innerText || lastAssistant.textContent || '') : '';

      if (!candidates.length) {
        return { found: false, totalImgs, sizesSample, assistantText };
      }
      candidates.sort((a, b) => (b.naturalWidth * b.naturalHeight) - (a.naturalWidth * a.naturalHeight));
      return { found: true, ...candidates[0], totalImgs, assistantText };
    }, [...beforeSet]);

    // ガードレール検出（画像が出る前にテキストだけ返ってくるケース）
    const guard = detectGuardrailMessage(result.assistantText || '');
    if (guard) {
      log(`⚠️ ガードレール検出: "${guard.slice(0, 120)}"`);
      return { guardrail: true, guardrailText: guard, url: '', naturalWidth: 0, naturalHeight: 0 };
    }

    if (Date.now() - lastReport > 5000) {
      lastReport = Date.now();
      if (!result.found) {
        log(`待機中: 新規大画像なし (img総数=${result.totalImgs}, sizes=${(result.sizesSample || []).join(',')})`);
      } else {
        log(`画像検出中: ${result.naturalWidth}x${result.naturalHeight}, complete=${result.complete}`);
      }
    }

    if (result.found) {
      const sig = `${result.src}|${result.naturalWidth}x${result.naturalHeight}`;
      if (sig === lastUrl + '|' + lastSize) {
        if (!stableSince) stableSince = Date.now();
        else if (Date.now() - stableSince >= 3000 && result.complete) {
          return { url: result.src, naturalWidth: result.naturalWidth, naturalHeight: result.naturalHeight };
        }
      } else {
        lastUrl = result.src;
        lastSize = `${result.naturalWidth}x${result.naturalHeight}`;
        stableSince = 0;
      }
    }
    await page.waitForTimeout(700);
  }
  return null;
}

/**
 * ChatGPT のガードレール／コンテンツポリシー拒否文を検出。
 * 検出したら該当文（最大1段落）を返し、無ければ null。
 * 英語・日本語両方に対応。
 */
function detectGuardrailMessage(text) {
  if (!text || typeof text !== 'string') return null;
  const PATTERNS = [
    /may violate our guardrails[^.\n]*/i,
    /violate(?:s|d)? our (?:content|usage) polic(?:y|ies)[^.\n]*/i,
    /against (?:our|the) (?:content|usage) polic(?:y|ies)[^.\n]*/i,
    /this (?:request|content|image) (?:goes against|isn['’]t allowed|isn['’]t permitted)[^.\n]*/i,
    /I (?:can[''']?t|cannot|am unable to|won['’]t be able to|can[''']?t help with) (?:generate|create|produce|make|create that)[^.\n]*/i,
    /I[''']?m (?:not able to|unable to|sorry,? but I can[''']?t)[^.\n]*/i,
    /We[''']?re (?:so )?sorry,?[^.\n]*/i,
    /sorry,?\s*(?:but )?(?:I|we)[^.\n]*can[''']?t[^.\n]*/i,
    /your (?:image|request|prompt) (?:was|has been) (?:flagged|blocked|rejected)[^.\n]*/i,
    /content (?:policy|guidelines)[^.\n]*/i,
    /fraudulent or scam activity[^.\n]*/i,
    /申し訳[ござ]*ありませんが[^。\n]*画像[^。\n]*/,
    /画像[^。\n]*生成(?:でき|致しかね)[^。\n]*/,
    /コンテンツポリシー[^。\n]*/,
    /利用規約に違反[^。\n]*/,
    /ガードレール[^。\n]*/,
    /ご要望にお応えでき(?:ません|かねます)[^。\n]*/,
    /この(?:リクエスト|内容|プロンプト)(?:には)?[^。\n]*対応(?:でき|致しかね)[^。\n]*/,
  ];
  for (const re of PATTERNS) {
    const m = text.match(re);
    if (m) return m[0].trim();
  }
  return null;
}

module.exports = {
  isAvailable,
  setup,
  status,
  generateImage,
  generateText,
  shutdown,
};
