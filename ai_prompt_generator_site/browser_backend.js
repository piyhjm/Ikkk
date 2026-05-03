'use strict';

/**
 * ブラウザバックエンド抽象化レイヤー
 *
 * 環境変数 BROWSER_BACKEND で切替:
 *   - 'local'         : launchPersistentContext (Mac ローカル Chrome、デフォルト)
 *   - 'browserbase'   : Browserbase クラウドブラウザ + Persistent Context
 *   - 'steel'         : Steel.dev クラウドブラウザ (オープンソース、無料枠あり)
 *
 * Browserbase 利用時の追加環境変数:
 *   BROWSERBASE_API_KEY     - https://browserbase.com で発行
 *   BROWSERBASE_PROJECT_ID  - 同管理画面から取得
 *
 * Steel.dev 利用時の追加環境変数:
 *   STEEL_API_KEY           - https://app.steel.dev で発行
 *   STEEL_USE_PROXY         - 'true' で residential proxy 利用 (任意)
 *   STEEL_SOLVE_CAPTCHA     - 'true' で CAPTCHA 自動解決 (有料機能・任意)
 *
 * Browserbase 無料プラン: 月60分・1並列セッションが目安（プラン更新で変動）。
 *   契約後に各 .env に上記2つを設定 → BROWSER_BACKEND=browserbase で起動
 *   → 初回 setup() でクラウドブラウザ live URL が返るので、そのURL を Mac のブラウザで開いて
 *     ChatGPT/Grok/Instagram にログイン → context が永続保存される
 */

const path = require('path');
const fs = require('fs');

const BACKEND = (process.env.BROWSER_BACKEND || 'local').toLowerCase();
const BB_API_KEY = process.env.BROWSERBASE_API_KEY || '';
const BB_PROJECT_ID = process.env.BROWSERBASE_PROJECT_ID || '';
const STEEL_API_KEY = process.env.STEEL_API_KEY || '';
const STEEL_USE_PROXY = (process.env.STEEL_USE_PROXY || '').toLowerCase() === 'true';
const STEEL_SOLVE_CAPTCHA = (process.env.STEEL_SOLVE_CAPTCHA || '').toLowerCase() === 'true';
const STATE_FILE = path.join(__dirname, '.browserbase_state.json');

let chromium;
try { chromium = require('playwright').chromium; } catch (_e) { chromium = null; }

let Browserbase;
try { Browserbase = require('@browserbasehq/sdk').Browserbase; } catch (_e) { Browserbase = null; }

let SteelSDK;
try { SteelSDK = require('steel-sdk').Steel || require('steel-sdk').default; } catch (_e) { SteelSDK = null; }

let bbClient = null;
function getBBClient() {
  if (!Browserbase) throw new Error('@browserbasehq/sdk が未インストール: npm install @browserbasehq/sdk');
  if (!BB_API_KEY) throw new Error('BROWSERBASE_API_KEY が未設定 (.env を確認)');
  if (!bbClient) bbClient = new Browserbase({ apiKey: BB_API_KEY });
  return bbClient;
}

let steelClient = null;
function getSteelClient() {
  if (!SteelSDK) throw new Error('steel-sdk が未インストール: npm install steel-sdk');
  if (!STEEL_API_KEY) throw new Error('STEEL_API_KEY が未設定 (.env を確認、https://app.steel.dev で発行)');
  if (!steelClient) steelClient = new SteelSDK({ steelAPIKey: STEEL_API_KEY });
  return steelClient;
}

/* ---------- 状態永続化 ---------- */
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch (_e) { return {}; }
}
function saveState(s) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

/**
 * profileAlias ごとに永続コンテキスト（ログインセッション保持用）を取得 or 作成。
 * 一度作ったら state file に id を保存して以降再利用。
 */
async function getOrCreateBBContext(alias) {
  const state = loadState();
  state.contexts = state.contexts || {};
  if (state.contexts[alias]) return state.contexts[alias];
  if (!BB_PROJECT_ID) throw new Error('BROWSERBASE_PROJECT_ID が未設定 (.env)');
  const bb = getBBClient();
  const ctx = await bb.contexts.create({ projectId: BB_PROJECT_ID });
  state.contexts[alias] = ctx.id;
  saveState(state);
  return ctx.id;
}

/**
 * 新セッションを開始し、CDP 接続URL と liveView URL を返す。
 */
async function createBBSession(alias) {
  if (!BB_PROJECT_ID) throw new Error('BROWSERBASE_PROJECT_ID が未設定');
  const contextId = await getOrCreateBBContext(alias);
  const bb = getBBClient();
  const session = await bb.sessions.create({
    projectId: BB_PROJECT_ID,
    browserSettings: {
      context: { id: contextId, persist: true },
      viewport: { width: 1280, height: 900 },
    },
    keepAlive: false,
  });
  let liveView = null;
  try {
    const live = await bb.sessions.debug(session.id);
    liveView = (live && (live.debuggerFullscreenUrl || live.debuggerUrl)) || null;
  } catch (_e) {}
  return {
    sessionId: session.id,
    connectUrl: session.connectUrl,
    liveView,
  };
}

/**
 * Steel.dev: 新セッション開始 + 永続 cookie 復元。
 * Steel は Browserbase のような「永続 Context API」を直接持たないため、
 * cookies を state file に alias 単位で保存・復元することでログイン状態を維持。
 */
async function createSteelSession(alias) {
  const client = getSteelClient();
  const state = loadState();
  state.steel = state.steel || {};
  const saved = state.steel[alias] || {};
  const sessionContext = saved.cookies && saved.cookies.length
    ? { cookies: saved.cookies }
    : undefined;
  // timeout: 10分 (Hobby 無料プランの上限 15分 より余裕持たせて 10分=600000ms に)。
  // Instagram のリール解析は 10-30秒で終わるので 10分で十分。
  // 有料プランで延長したい場合は STEEL_SESSION_TIMEOUT_MS で上書き (最大 6時間=21600000)。
  const timeout = parseInt(process.env.STEEL_SESSION_TIMEOUT_MS || '600000', 10);
  const session = await client.sessions.create({
    sessionContext,
    useProxy: STEEL_USE_PROXY,
    solveCaptcha: STEEL_SOLVE_CAPTCHA,
    blockAds: false,
    timeout,
  });
  // Steel の connectOverCDP には apiKey をクエリで付与する必要がある
  const baseWs = session.websocketUrl;
  const sep = baseWs.includes('?') ? '&' : '?';
  const connectUrl = `${baseWs}${sep}apiKey=${encodeURIComponent(STEEL_API_KEY)}`;
  return {
    sessionId: session.id,
    connectUrl,
    liveView: session.sessionViewerUrl || null,
  };
}

/**
 * Steel セッション終了直前に cookies を保存する（次回ログイン状態維持）。
 */
async function saveSteelCookies(alias, ctx) {
  try {
    const cookies = await ctx.cookies();
    const state = loadState();
    state.steel = state.steel || {};
    state.steel[alias] = { cookies, savedAt: new Date().toISOString() };
    saveState(state);
  } catch (_e) {}
}

/* ---------- 統一インタフェース ---------- */

function isBrowserbase() { return BACKEND === 'browserbase'; }
function isSteel() { return BACKEND === 'steel'; }
function isCloud() { return BACKEND === 'browserbase' || BACKEND === 'steel'; }

/**
 * Playwright BrowserContext を取得（local or browserbase）。
 *
 * @param {Object} opts
 * @param {string} opts.profileDir   - local backend 用のプロファイルディレクトリ
 * @param {string} opts.profileAlias - browserbase backend 用のエイリアス（例: 'chatgpt', 'grok', 'instagram'）
 * @param {Object} opts.launchOptions - 既存の launchPersistentContext オプション
 * @returns {Promise<{context, info}>}  - info に { backend, sessionId, liveView } を含む
 */
async function getContext({ profileDir, profileAlias, launchOptions = {}, backend = null }) {
  if (!chromium) throw new Error('Playwright がインストールされていません');
  // 呼び出し側でバックエンドを指定可能 (per-service override)。未指定なら環境変数のグローバル設定。
  const effective = (backend || BACKEND).toLowerCase();

  if (effective === 'browserbase') {
    if (!BB_API_KEY || !BB_PROJECT_ID) {
      throw new Error('BROWSERBASE_API_KEY / BROWSERBASE_PROJECT_ID が未設定です (.env)');
    }
    const { sessionId, connectUrl, liveView } = await createBBSession(profileAlias);
    const browser = await chromium.connectOverCDP(connectUrl);
    let ctx = browser.contexts()[0];
    if (!ctx) ctx = await browser.newContext();

    const origClose = ctx.close.bind(ctx);
    ctx.close = async () => {
      try { await origClose(); } catch (_e) {}
      try { await browser.close(); } catch (_e) {}
    };

    return {
      context: ctx,
      info: { backend: 'browserbase', sessionId, liveView, alias: profileAlias },
    };
  }

  if (effective === 'steel') {
    if (!STEEL_API_KEY) {
      throw new Error('STEEL_API_KEY が未設定です (.env)。https://app.steel.dev で発行');
    }
    const { sessionId, connectUrl, liveView } = await createSteelSession(profileAlias);
    const browser = await chromium.connectOverCDP(connectUrl);
    let ctx = browser.contexts()[0];
    if (!ctx) ctx = await browser.newContext();

    // ctx.close 時に cookies を保存 → 次回ログイン状態維持
    const origClose = ctx.close.bind(ctx);
    ctx.close = async () => {
      await saveSteelCookies(profileAlias, ctx);
      try { await origClose(); } catch (_e) {}
      try { await browser.close(); } catch (_e) {}
    };
    // ページが閉じる前にも cookies を保存（プロセス kill 対策の保険として
    // 各 page の framedetached でスナップショット取る案もあるが、ここでは shutdown 時の保存に頼る）

    return {
      context: ctx,
      info: { backend: 'steel', sessionId, liveView, alias: profileAlias },
    };
  }

  // local backend (既存動作)
  if (!fs.existsSync(profileDir)) fs.mkdirSync(profileDir, { recursive: true });
  const opts = {
    headless: false,
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
    args: ['--disable-blink-features=AutomationControlled'],
    ...launchOptions,
  };
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(profileDir, { ...opts, channel: 'chrome' });
  } catch (_e) {
    ctx = await chromium.launchPersistentContext(profileDir, opts);
  }
  return { context: ctx, info: { backend: 'local', profileDir } };
}

module.exports = {
  BACKEND,
  isBrowserbase,
  isSteel,
  isCloud,
  getContext,
  createBBSession,
  createSteelSession,
  getBBClient,
  getSteelClient,
};
