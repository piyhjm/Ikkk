'use strict';

/**
 * Instagram 自動投稿モジュール（API 不要、Playwright ブラウザ自動操作）
 *
 * 状態: 骨組みのみ。実装は次セッション。
 *
 * 設計（chatgpt_automation.js / grok_automation.js と同パターン）:
 * - launchPersistentContext({ channel: 'chrome', headless: false }) で実 Chrome 1個常駐
 * - 専用プロファイル `.instagram_profile/` にログイン永続化
 * - 直列キュー
 * - 投稿: instagram.com → "Create" → ファイル選択 → "Reel" モード → キャプション貼付 → "Share"
 *
 * 注意:
 * - TOS 違反リスクあり（既プロジェクト同様承知前提）
 * - Reel 投稿フローは UI 変更が頻繁、構造ベース検出推奨
 * - キャプション・ハッシュタグは引数で受ける
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const browserBackend = require('./browser_backend');

let chromium;
try { chromium = require('playwright').chromium; } catch (_e) { chromium = null; }

const PROFILE_DIR = path.join(__dirname, '.instagram_profile');
const PROFILE_ALIAS = 'instagram';

let browserContextPromise = null;
let lastContextInfo = null;
const queue = [];
let queueRunning = false;

function ensureDirs() {
  if (!fs.existsSync(PROFILE_DIR)) fs.mkdirSync(PROFILE_DIR, { recursive: true });
}

function isAvailable() { return Boolean(chromium); }

async function getContext() {
  if (!chromium) throw new Error('Playwright がインストールされていません');
  // 既存のコンテキストが死んでいないかチェック (Steel タイムアウト対策)
  if (browserContextPromise) {
    try {
      const ctx = await browserContextPromise;
      const browser = ctx.browser && ctx.browser();
      if (browser && !browser.isConnected()) {
        console.log('[instagram] 既存セッションが切断済み → 再作成');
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
    // Instagram のみクラウド経由を許容（INSTAGRAM_BACKEND が無ければグローバル BROWSER_BACKEND、それも無ければ local）
    const backend = process.env.INSTAGRAM_BACKEND || browserBackend.BACKEND || 'local';
    const { context, info } = await browserBackend.getContext({
      profileDir: PROFILE_DIR,
      profileAlias: PROFILE_ALIAS,
      launchOptions: { acceptDownloads: false },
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
  try { (await browserContextPromise).close(); } catch (_e) {}
  browserContextPromise = null;
}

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

async function isLoggedIn() {
  if (!browserContextPromise) return false;
  try {
    const ctx = await browserContextPromise;
    const cookies = await ctx.cookies('https://www.instagram.com');
    // sessionid 必須、空・短すぎは未ログイン扱い
    const sid = cookies.find(c => c.name === 'sessionid' || /sessionid/i.test(c.name));
    return !!(sid && sid.value && sid.value.length > 10);
  } catch (_e) { return false; }
}

async function setup() {
  const ctx = await getContext();
  let page = ctx.pages()[0];
  if (!page) page = await ctx.newPage();
  await page.goto('https://www.instagram.com/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const loggedIn = await isLoggedIn();
  const info = getContextInfo() || {};
  if (info.backend === 'browserbase' || info.backend === 'steel') {
    const svc = info.backend === 'browserbase' ? 'Browserbase' : 'Steel.dev';
    return {
      ok: true,
      backend: info.backend,
      loggedIn,
      liveView: info.liveView,
      message: loggedIn
        ? `✅ Instagram は既にログイン済みです（${svc} クラウドブラウザ）`
        : (info.liveView
          ? `🌥️ ${svc} クラウドブラウザ起動。Live View URL を Mac のブラウザで開いて Instagram にログインしてください: ${info.liveView}`
          : `🌥️ ${svc} セッション開始。Live View URL はダッシュボードから確認`),
    };
  }
  return {
    ok: true,
    backend: 'local',
    loggedIn,
    message: loggedIn
      ? '✅ Instagram は既にログイン済みです'
      : '🤖 専用ブラウザを開きました。Instagram にログインしてください（ウィンドウは閉じない）。完了後「🔍 ログイン状態を確認」を押してください',
  };
}

async function status() {
  if (!chromium) return { available: false, loggedIn: false, started: false };
  if (!browserContextPromise) return { available: true, started: false, loggedIn: false };
  try {
    const loggedIn = await isLoggedIn();
    return { available: true, started: true, loggedIn };
  } catch (_e) { return { available: true, started: false, loggedIn: false }; }
}

/**
 * Reel 投稿。
 * @param {Object} opts
 * @param {Buffer} opts.videoBuffer - 動画バイナリ
 * @param {string} opts.caption     - キャプション+ハッシュタグ
 * @param {Function} opts.log
 *
 * TODO（次セッション）:
 *  1. 既存ページ再利用: const page = ctx.pages()[0]
 *  2. https://www.instagram.com/ に遷移
 *  3. 「作成」ボタン特定 (aria-label="作成" or "Create")
 *  4. ポップアップで動画ファイル選択 (input[type=file] 直叩き優先)
 *  5. 「Reel として投稿」を選択（ダイアログの選択肢）
 *  6. キャプション欄にテキスト入力 (contenteditable)
 *  7. 「シェア」ボタンクリック
 *  8. 完了モーダル待ち、URL or post id 取得
 *  9. ガードレール / shadowban ワーニング検出
 *
 * 構造ベース検出を必須に (テキスト依存はやめる)。検出失敗時は dump 出力。
 */
async function postReel({ videoBuffer, caption, log = () => {} }) {
  return enqueue(async () => {
    throw new Error('postReel は未実装です。次セッションで Playwright UI 自動操作を実装します。');
  });
}

/**
 * 公開リール URL の "メタデータのみ" を取得（動画ファイルは取らない）。
 * 取得対象: キャプション本文・ハッシュタグ・音源表示文字・著者ユーザー名・サムネ URL
 *
 * 用途: 取得したメタを ChatGPT に渡して「雰囲気を抽象化」→ 完全新規プロンプト生成
 *       原文の文字列は内部処理用のみ。出力は ChatGPT が抽象化したもののみ。
 *
 * 必須: instagram_automation.setup() 済（ログイン済セッション）
 */
async function fetchReelMetadata({ url, log = () => {} }) {
  return enqueue(async () => {
    if (!url || !/instagram\.com/i.test(url)) {
      throw new Error('Instagram URL ではありません');
    }
    const ctx = await getContext();
    // ログイン状態は cookie で判定（テキストヒューリスティックは UI 変更で誤検知するため不可）
    if (!(await isLoggedIn())) {
      throw new Error('Instagram にログインしていません。「🤖 IGログイン」ボタンから専用ブラウザでログインしてください。');
    }
    let page = ctx.pages()[0];
    if (!page || page.isClosed()) page = await ctx.newPage();
    log('遷移: ' + url);
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const meta = await page.evaluate(() => {
      function getText(el) { return el ? (el.innerText || el.textContent || '').trim() : ''; }
      const article = document.querySelector('article') || document.body;

      // Caption 取得: 複数戦略
      let caption = '';
      // 戦略1: og:description / og:title
      const ogDesc = document.querySelector('meta[property="og:description"]');
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogDesc) caption = ogDesc.getAttribute('content') || '';
      // 戦略2: JSON-LD
      if (!caption || caption.length < 30) {
        const jsonLd = document.querySelector('script[type="application/ld+json"]');
        if (jsonLd) {
          try {
            const j = JSON.parse(jsonLd.textContent);
            const cands = [j.caption, j.description, j.articleBody, j.name].filter(Boolean);
            for (const c of cands) if (c.length > caption.length) caption = c;
          } catch (_e) {}
        }
      }
      // 戦略3: article 内の h1 + 最長 span を結合
      if (!caption || caption.length < 30) {
        const h1 = article.querySelector('h1');
        const h1Text = getText(h1);
        let longestSpan = '';
        for (const s of article.querySelectorAll('span')) {
          const t = s.innerText || '';
          if (t.length > longestSpan.length && t.length < 2500 && !s.querySelector('a[role="link"]')) {
            longestSpan = t;
          }
        }
        const combined = [h1Text, longestSpan].filter(Boolean).join('\n').trim();
        if (combined.length > caption.length) caption = combined;
      }
      // 戦略4: meta description (general fallback)
      if (!caption || caption.length < 30) {
        const m = document.querySelector('meta[name="description"]');
        if (m) {
          const t = m.getAttribute('content') || '';
          if (t.length > caption.length) caption = t;
        }
      }
      caption = (caption || '').trim();
      const hashtags = (caption.match(/#[^\s#　]+/g) || []);

      // Author: og:title から取れる場合が多い (e.g. "@username on Instagram: ...")
      let author = '';
      const ogTitleText = ogTitle ? (ogTitle.getAttribute('content') || '') : '';
      const m1 = ogTitleText.match(/@([\w._-]+)/);
      if (m1) author = m1[1];
      if (!author) {
        const authorLink = article.querySelector('a[role="link"][href^="/"]');
        if (authorLink) {
          const t = getText(authorLink);
          if (t && t !== 'Instagram' && !t.includes('http')) author = t;
        }
      }

      // Audio info
      const audioLink = Array.from(article.querySelectorAll('a'))
        .find(a => /\/reels\/audio|\/audio\/|original.{0,3}audio|オリジナル.?オーディオ/i.test(a.href + a.innerText));
      const audioText = audioLink ? getText(audioLink) : '';
      const audioHref = audioLink ? audioLink.href : '';

      // Thumbnail
      const ogImage = document.querySelector('meta[property="og:image"]');
      const thumbnailUrl = ogImage ? ogImage.getAttribute('content') : '';

      return {
        ok: true,
        caption,
        captionLength: caption.length,
        hashtagCount: hashtags.length,
        hashtags,
        author,
        audioText,
        audioHref,
        thumbnailUrl,
        url: location.href,
        ogTitle: ogTitleText,
      };
    });
    log(`メタ取得: caption=${meta.captionLength}文字 / tags=${meta.hashtagCount} / author=${meta.author}`);
    return meta;
  });
}

module.exports = { isAvailable, setup, status, postReel, fetchReelMetadata, shutdown };
