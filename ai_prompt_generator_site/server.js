'use strict';

require('dotenv').config();

const path = require('path');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const chatgpt = require('./chatgpt_automation');
const grok = require('./grok_automation');
const instagram = require('./instagram_automation');
const scheduler = require('./scheduler');

const PORT = parseInt(process.env.PORT || '3000', 10);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const XAI_API_KEY = process.env.XAI_API_KEY || '';
const OPENAI_IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || 'gpt-image-1';
const XAI_VIDEO_MODEL = process.env.XAI_VIDEO_MODEL || 'grok-imagine-video';
const RATE_LIMIT_PER_MIN = parseInt(process.env.RATE_LIMIT_PER_MIN || '10', 10);
const RATE_LIMIT_PER_DAY = parseInt(process.env.RATE_LIMIT_PER_DAY || '200', 10);

// テキスト生成バックエンド: 'browser' (ChatGPT Plus 自動操作・課金ゼロ) / 'api' (OpenAI API)
// デフォルトは browser（API 課金回避・サブスク内消化）。明示的に 'api' を指定するとそちらを使う。
const TEXT_BACKEND = (process.env.TEXT_BACKEND || 'browser').toLowerCase();

/**
 * テキスト生成共通ヘルパー。
 * デフォルト browser、API キーが有効で TEXT_BACKEND=api の場合のみ API を使う。
 * jsonMode=true の場合は JSON 文字列を返す（呼び出し側で parse）。
 */
async function runTextTask({ system, user, jsonMode = false, temperature = 0.7, log = () => {} }) {
  const fullPrompt = (system ? system + '\n\n---\n\n' : '') + user;
  if (TEXT_BACKEND === 'api' && OPENAI_API_KEY) {
    log('[text-task] backend=api (OpenAI)');
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    messages.push({ role: 'user', content: user });
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${OPENAI_API_KEY}` },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        temperature,
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      const e = new Error(data.error ? data.error.message : `OpenAI API エラー (${r.status})`);
      e.status = r.status;
      throw e;
    }
    return data.choices?.[0]?.message?.content || '';
  }
  // browser
  log('[text-task] backend=browser (ChatGPT Plus 自動操作)');
  if (!chatgpt.isAvailable()) throw new Error('Playwright 未インストール');
  return await chatgpt.generateText({ prompt: fullPrompt, jsonMode, log });
}

if (typeof fetch !== 'function') {
  console.error('このアプリは Node.js 18 以上が必要です（fetch が無い）。Node を更新してください。');
  process.exit(1);
}

const app = express();

app.use(cors({ origin: true }));
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
});

const generateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: RATE_LIMIT_PER_MIN,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '短時間に生成リクエストが多すぎます。少し待って再試行してください。' },
});

const dailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: RATE_LIMIT_PER_DAY,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '本日の生成回数上限に達しました。' },
});

function bufferToDataUrl(buffer, mimetype) {
  const safeMime = mimetype && mimetype.startsWith('image/') ? mimetype : 'image/png';
  return `data:${safeMime};base64,${buffer.toString('base64')}`;
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    openaiKey: Boolean(OPENAI_API_KEY),
    xaiKey: Boolean(XAI_API_KEY),
    imageModel: OPENAI_IMAGE_MODEL,
    videoModel: XAI_VIDEO_MODEL,
    chatgptAutomation: chatgpt.isAvailable(),
    grokAutomation: grok.isAvailable(),
  });
});

/* =========================================================================
 *  ChatGPT 自動化エンドポイント
 * ========================================================================= */

app.post('/api/chatgpt-setup', async (_req, res) => {
  if (!chatgpt.isAvailable()) {
    return res.status(500).json({ error: 'Playwright 未インストール。`npm install` を実行してください。' });
  }
  try {
    const r = await chatgpt.setup();
    return res.json(r);
  } catch (err) {
    console.error('[chatgpt-setup]', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

app.get('/api/chatgpt-status', async (_req, res) => {
  try {
    const r = await chatgpt.status();
    return res.json(r);
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

app.post(
  '/api/chatgpt-generate',
  generateLimiter,
  dailyLimiter,
  upload.single('image'),
  async (req, res) => {
    if (!chatgpt.isAvailable()) {
      return res.status(500).json({ error: 'Playwright 未インストール。`npm install` を実行してください。' });
    }
    const prompt = (req.body.prompt || '').toString().trim();
    if (!prompt) return res.status(400).json({ error: 'プロンプトが空です。' });

    try {
      const r = await chatgpt.generateImage({
        prompt,
        imageBuffer: req.file ? req.file.buffer : null,
        imageMime: req.file ? req.file.mimetype : null,
        imageName: req.file ? req.file.originalname : null,
        log: (m) => console.log('[chatgpt-generate]', m),
      });
      // 履歴に保存（失敗しても生成結果は返す）
      let historyId = null;
      try {
        const meta = await saveToHistory({
          type: 'image',
          buffer: r.buffer,
          mime: r.mime,
          prompt,
          sourceUrl: r.sourceUrl,
          refImageName: req.file ? req.file.originalname : null,
        });
        historyId = meta.id;
      } catch (e) { console.error('[history-save]', e); }
      // 写真.app 自動保存
      // 優先順: クライアントが明示的に autoSavePhotos を送ってきたらそれに従う、
      // 無ければ環境変数 (AUTO_SAVE_IMAGES_TO_PHOTOS) のデフォルト
      const explicitClient = req.body.autoSavePhotos !== undefined
        ? String(req.body.autoSavePhotos).toLowerCase() === 'true'
        : (req.body.skipAutoSavePhotos !== undefined
          ? !(String(req.body.skipAutoSavePhotos).toLowerCase() === 'true')
          : null);
      const shouldAutoSave = explicitClient !== null ? explicitClient : AUTO_SAVE_IMAGES_TO_PHOTOS;
      let autoSaved = false;
      let autoSaveError = null;
      if (shouldAutoSave && process.platform === 'darwin') {
        try {
          await importToPhotosApp(r.buffer, '.png');
          autoSaved = true;
          console.log('[chatgpt-generate] 📸 auto-saved to Photos.app');
        } catch (e) {
          autoSaveError = e.message;
          console.error('[chatgpt-generate auto-save-photos]', e.message);
        }
      }
      const dataUrl = `data:${r.mime};base64,${r.buffer.toString('base64')}`;
      return res.json({ dataUrl, sourceUrl: r.sourceUrl, historyId, autoSavedToPhotos: autoSaved, autoSaveError });
    } catch (err) {
      console.error('[chatgpt-generate]', err);
      // err.code (例: 'GUARDRAIL') があればフロントに伝搬
      const status = err && err.code === 'GUARDRAIL' ? 422 : 500;
      return res.status(status).json({
        error: err.message || String(err),
        code: err && err.code ? err.code : undefined,
      });
    }
  },
);

/* =========================================================================
 *  Grok 自動化エンドポイント（grok.com / SuperGrok 経由）
 * ========================================================================= */

app.post('/api/grok-setup', async (_req, res) => {
  if (!grok.isAvailable()) {
    return res.status(500).json({ error: 'Playwright 未インストール。' });
  }
  try {
    const r = await grok.setup();
    return res.json(r);
  } catch (err) {
    console.error('[grok-setup]', err);
    return res.status(500).json({ error: err.message || String(err) });
  }
});

app.get('/api/grok-status', async (_req, res) => {
  try {
    const r = await grok.status();
    return res.json(r);
  } catch (err) {
    return res.status(500).json({ error: err.message || String(err) });
  }
});

app.post(
  '/api/grok-generate-video',
  generateLimiter,
  dailyLimiter,
  upload.single('image'),
  async (req, res) => {
    if (!grok.isAvailable()) {
      return res.status(500).json({ error: 'Playwright 未インストール。' });
    }
    if (!req.file) return res.status(400).json({ error: '元画像が必要です。' });
    const prompt = (req.body.prompt || '').toString().trim();
    if (!prompt) return res.status(400).json({ error: 'プロンプトが空です。' });

    try {
      const r = await grok.generateVideo({
        prompt,
        imageBuffer: req.file.buffer,
        imageName: req.file.originalname,
        log: (m) => console.log('[grok-generate-video]', m),
      });
      // 履歴に保存（失敗しても生成結果は返す）
      let historyId = null;
      try {
        const meta = await saveToHistory({
          type: 'video',
          buffer: r.buffer,
          mime: r.mime || 'video/mp4',
          prompt,
          sourceUrl: r.sourceUrl,
          refImageName: req.file.originalname,
        });
        historyId = meta.id;
      } catch (e) { console.error('[history-save]', e); }
      // 写真.app 自動保存（クライアントが明示送信→従う、無ければ env のデフォルト）
      const explicitClient = req.body.autoSavePhotos !== undefined
        ? String(req.body.autoSavePhotos).toLowerCase() === 'true'
        : (req.body.skipAutoSavePhotos !== undefined
          ? !(String(req.body.skipAutoSavePhotos).toLowerCase() === 'true')
          : null);
      const shouldAutoSave = explicitClient !== null ? explicitClient : AUTO_SAVE_VIDEOS_TO_PHOTOS;
      let autoSaved = false;
      let autoSaveError = null;
      if (shouldAutoSave && process.platform === 'darwin') {
        try {
          await importToPhotosApp(r.buffer, '.mp4');
          autoSaved = true;
          console.log('[grok-generate-video] 📸 auto-saved to Photos.app');
        } catch (e) {
          autoSaveError = e.message;
          console.error('[grok-generate-video auto-save-photos]', e.message);
        }
      }
      // バイナリをそのまま返す
      res.setHeader('Content-Type', r.mime || 'video/mp4');
      res.setHeader('X-Source-Url', r.sourceUrl || '');
      if (historyId) res.setHeader('X-History-Id', historyId);
      if (autoSaved) res.setHeader('X-Auto-Saved-To-Photos', 'true');
      if (autoSaveError) res.setHeader('X-Auto-Save-Error', encodeURIComponent(autoSaveError));
      return res.send(r.buffer);
    } catch (err) {
      console.error('[grok-generate-video]', err);
      return res.status(500).json({ error: err.message || String(err) });
    }
  },
);

app.post(
  '/api/generate-image',
  generateLimiter,
  dailyLimiter,
  upload.single('image'),
  async (req, res) => {
    if (!OPENAI_API_KEY) {
      return res.status(400).json({ error: 'OPENAI_API_KEY が設定されていません（.env を確認）。' });
    }
    const prompt = (req.body.prompt || '').toString().trim();
    if (!prompt) {
      return res.status(400).json({ error: 'プロンプトが空です。' });
    }
    const size = (req.body.size || '1024x1024').toString();
    const quality = (req.body.quality || 'medium').toString();

    try {
      let openaiRes;
      let openaiUrl;
      if (req.file) {
        // image-to-image（編集）— multipart で OpenAI に投げる
        openaiUrl = 'https://api.openai.com/v1/images/edits';
        const form = new FormData();
        form.append('model', OPENAI_IMAGE_MODEL);
        form.append('prompt', prompt);
        form.append('size', size);
        form.append('quality', quality);
        form.append('n', '1');
        const blob = new Blob([req.file.buffer], { type: req.file.mimetype || 'image/png' });
        const filename = req.file.originalname || 'reference.png';
        form.append('image', blob, filename);
        openaiRes = await fetch(openaiUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
          body: form,
        });
      } else {
        // text-to-image
        openaiUrl = 'https://api.openai.com/v1/images/generations';
        openaiRes = await fetch(openaiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model: OPENAI_IMAGE_MODEL,
            prompt,
            size,
            quality,
            n: 1,
          }),
        });
      }

      const data = await openaiRes.json().catch(() => ({}));
      if (!openaiRes.ok) {
        const message = data && data.error && data.error.message
          ? data.error.message
          : `OpenAI API エラー (${openaiRes.status})`;
        return res.status(openaiRes.status).json({ error: message, raw: data });
      }

      const item = data && data.data && data.data[0];
      if (!item) {
        return res.status(502).json({ error: 'OpenAI から画像が返りませんでした。', raw: data });
      }

      const result = {};
      if (item.b64_json) {
        result.dataUrl = `data:image/png;base64,${item.b64_json}`;
      }
      if (item.url) {
        result.url = item.url;
      }
      if (!result.dataUrl && !result.url) {
        return res.status(502).json({ error: 'OpenAI のレスポンスに画像データが含まれていません。', raw: data });
      }
      return res.json(result);
    } catch (err) {
      console.error('[generate-image]', err);
      return res.status(500).json({ error: err && err.message ? err.message : '画像生成中にエラーが発生しました。' });
    }
  },
);

app.post(
  '/api/generate-video',
  generateLimiter,
  dailyLimiter,
  upload.single('image'),
  async (req, res) => {
    if (!XAI_API_KEY) {
      return res.status(400).json({ error: 'XAI_API_KEY が設定されていません（.env を確認）。' });
    }
    if (!req.file) {
      return res.status(400).json({ error: '元になる画像が必要です。' });
    }
    const prompt = (req.body.prompt || '').toString().trim();
    if (!prompt) {
      return res.status(400).json({ error: 'プロンプトが空です。' });
    }
    const duration = parseInt(req.body.duration || '8', 10);
    const aspectRatio = (req.body.aspect_ratio || '9:16').toString();
    const resolution = (req.body.resolution || '720p').toString();

    const dataUrl = bufferToDataUrl(req.file.buffer, req.file.mimetype);

    try {
      const xaiRes = await fetch('https://api.x.ai/v1/videos/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${XAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: XAI_VIDEO_MODEL,
          prompt,
          image: { url: dataUrl },
          duration,
          aspect_ratio: aspectRatio,
          resolution,
        }),
      });

      const data = await xaiRes.json().catch(() => ({}));
      if (!xaiRes.ok) {
        const message = data && data.error
          ? (typeof data.error === 'string' ? data.error : data.error.message)
          : `xAI API エラー (${xaiRes.status})`;
        return res.status(xaiRes.status).json({ error: message, raw: data });
      }

      const requestId = data.request_id || data.id;
      if (!requestId) {
        return res.status(502).json({ error: 'xAI から request_id が返りませんでした。', raw: data });
      }
      return res.json({ requestId, raw: data });
    } catch (err) {
      console.error('[generate-video]', err);
      return res.status(500).json({ error: err && err.message ? err.message : '動画生成中にエラーが発生しました。' });
    }
  },
);

app.get('/api/video-status/:requestId', async (req, res) => {
  if (!XAI_API_KEY) {
    return res.status(400).json({ error: 'XAI_API_KEY が設定されていません（.env を確認）。' });
  }
  const requestId = req.params.requestId;
  if (!requestId) {
    return res.status(400).json({ error: 'requestId が必要です。' });
  }
  try {
    const xaiRes = await fetch(`https://api.x.ai/v1/videos/${encodeURIComponent(requestId)}`, {
      headers: { Authorization: `Bearer ${XAI_API_KEY}` },
    });
    const data = await xaiRes.json().catch(() => ({}));
    if (!xaiRes.ok) {
      const message = data && data.error
        ? (typeof data.error === 'string' ? data.error : data.error.message)
        : `xAI API エラー (${xaiRes.status})`;
      return res.status(xaiRes.status).json({ error: message, raw: data });
    }
    return res.json({
      status: data.status,
      progress: data.progress,
      videoUrl: data.video && data.video.url,
      duration: data.video && data.video.duration,
      raw: data,
    });
  } catch (err) {
    console.error('[video-status]', err);
    return res.status(500).json({ error: err && err.message ? err.message : 'ステータス取得中にエラーが発生しました。' });
  }
});

/* =====================================================
   生成履歴ライブラリ
   ai_prompt_generator_site/history/{YYYY-MM-DD_HHmmss_type_rand}/{media.{ext}, meta.json}
   ===================================================== */
const fsSync = require('fs');
const HISTORY_DIR = path.join(__dirname, 'history');

async function saveToHistory({ type, buffer, mime, prompt, sourceUrl, refImageName }) {
  if (!fsSync.existsSync(HISTORY_DIR)) fsSync.mkdirSync(HISTORY_DIR, { recursive: true });
  const ts = new Date();
  const dateStr = ts.toISOString().slice(0, 10);
  const timeStr = ts.toISOString().slice(11, 19).replace(/:/g, '');
  const rand = Math.random().toString(36).slice(2, 6);
  const id = `${dateStr}_${timeStr}_${type}_${rand}`;
  const dir = path.join(HISTORY_DIR, id);
  fsSync.mkdirSync(dir, { recursive: true });
  const ext = type === 'video' ? '.mp4' : '.png';
  const fileName = `media${ext}`;
  await fsp.writeFile(path.join(dir, fileName), buffer);
  const meta = {
    id, type, createdAt: ts.toISOString(),
    prompt: (prompt || '').slice(0, 8000),
    sourceUrl: sourceUrl || null,
    refImageName: refImageName || null,
    size: buffer.length,
    mime: mime || (type === 'video' ? 'video/mp4' : 'image/png'),
    file: fileName,
  };
  await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}

app.get('/api/history', async (req, res) => {
  try {
    if (!fsSync.existsSync(HISTORY_DIR)) return res.json({ items: [] });
    const limit = Math.min(parseInt(req.query.limit) || 100, 500);
    const dirs = (await fsp.readdir(HISTORY_DIR, { withFileTypes: true }))
      .filter(d => d.isDirectory())
      .map(d => d.name)
      .sort()
      .reverse()
      .slice(0, limit);
    const items = [];
    for (const d of dirs) {
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(HISTORY_DIR, d, 'meta.json'), 'utf8'));
        items.push(meta);
      } catch (_e) {}
    }
    res.json({ items });
  } catch (e) {
    res.status(500).json({ error: e.message || String(e) });
  }
});

app.get('/api/history/:id/file', (req, res) => {
  const id = req.params.id;
  if (!/^[\w.-]+$/.test(id)) return res.status(400).json({ error: 'invalid id' });
  const dir = path.join(HISTORY_DIR, id);
  if (!fsSync.existsSync(dir)) return res.status(404).json({ error: 'not found' });
  try {
    const meta = JSON.parse(fsSync.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    const filePath = path.join(dir, meta.file);
    res.setHeader('Content-Type', meta.mime || 'application/octet-stream');
    res.sendFile(filePath);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.delete('/api/history/:id', async (req, res) => {
  const id = req.params.id;
  if (!/^[\w.-]+$/.test(id)) return res.status(400).json({ error: 'invalid id' });
  const dir = path.join(HISTORY_DIR, id);
  if (!fsSync.existsSync(dir)) return res.status(404).json({ error: 'not found' });
  try {
    await fsp.rm(dir, { recursive: true, force: true });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   📤 Instagram 自動投稿（骨組み・次セッションで実装完成）
   ===================================================== */
app.post('/api/instagram-setup', async (_req, res) => {
  if (!instagram.isAvailable()) return res.status(500).json({ error: 'Playwright 未インストール' });
  try { res.json(await instagram.setup()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.get('/api/instagram-status', async (_req, res) => {
  try { res.json(await instagram.status()); } catch (e) { res.status(500).json({ error: e.message }); }
});
app.post('/api/instagram-post', async (req, res) => {
  const { historyId, caption } = req.body || {};
  if (!historyId) return res.status(400).json({ error: 'historyId が必要です' });
  const dir = path.join(HISTORY_DIR, historyId);
  if (!fsSync.existsSync(dir)) return res.status(404).json({ error: 'history not found' });
  try {
    const meta = JSON.parse(fsSync.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    if (meta.type !== 'video') return res.status(400).json({ error: 'video のみ対応' });
    const videoBuffer = fsSync.readFileSync(path.join(dir, meta.file));
    const r = await instagram.postReel({ videoBuffer, caption: (caption || '').slice(0, 2200), log: m => console.log('[ig-post]', m) });
    res.json(r);
  } catch (e) {
    res.status(501).json({ error: e.message, note: '骨組み実装のため未完成（instagram_automation.js postReel TODO）' });
  }
});

/* =====================================================
   ⏰ 投稿スケジューラー（骨組み）
   ===================================================== */
app.get('/api/schedule', (_req, res) => res.json({ items: scheduler.listAll() }));
app.post('/api/schedule', (req, res) => {
  const { historyId, postAt, caption, hashtags, account } = req.body || {};
  if (!historyId || !postAt) return res.status(400).json({ error: 'historyId と postAt が必要です' });
  const item = scheduler.add({ historyId, postAt, caption: caption || '', hashtags: hashtags || [], account: account || 'default' });
  res.json({ ok: true, item });
});
app.delete('/api/schedule/:id', (req, res) => {
  const ok = scheduler.remove(req.params.id);
  res.status(ok ? 200 : 404).json({ ok });
});

/* =====================================================
   🚧 骨組み：複数アカウント・品質チェック・トレンド分析・パフォーマンス分析
   （次セッションで実装）
   ===================================================== */
app.get('/api/multi-accounts', (_req, res) => res.json({
  status: 'stub', note: '次セッションで accounts.json + ローテーションロジック実装',
  todo: ['accounts.json schema', 'profile dir per account', 'round-robin logic', 'BAN ware'],
}));

app.post('/api/quality-check', (_req, res) => res.json({
  status: 'stub', note: '次セッションで face-api.js + 顔検出 + 手の指本数チェック実装',
}));

app.get('/api/trends', (_req, res) => res.json({
  status: 'stub', note: '次セッションで Instagram/TikTok 公開ページのスクレイピング実装',
}));

app.get('/api/post-stats', (_req, res) => res.json({
  status: 'stub', note: '次セッションで自分の投稿（IG/TikTok）の閲覧数等を Playwright で巡回取得',
}));

app.get('/api/calendar', (_req, res) => res.json({
  status: 'stub', note: 'スケジューラーと連動。月単位 view を実装予定',
}));

/* =====================================================
   🔗 リール URL → メタ取得 → 抽象化 → 新規プロンプト生成
   POST /api/analyze-reel-url { url }
   → instagram_automation でログイン済セッションから公開メタのみ取得
   → ChatGPT で雰囲気を「抽象化」（原文の言い回しは出力しない）
   → 完全新規の画像/動画プロンプトを返却
   ===================================================== */
app.post('/api/analyze-reel-url', async (req, res) => {
  try {
    const url = (req.body && req.body.url || '').trim();
    if (!url || !/instagram\.com/i.test(url)) {
      return res.status(400).json({ error: 'Instagram の URL を入れてください' });
    }
    if (!instagram.isAvailable()) {
      return res.status(500).json({ error: 'Playwright 未インストール' });
    }

    let meta;
    try {
      meta = await instagram.fetchReelMetadata({ url, log: m => console.log('[reel-analyze]', m) });
    } catch (e) {
      return res.status(500).json({ error: e.message });
    }
    if (!meta || !meta.ok) {
      return res.status(500).json({ error: 'メタデータが取得できませんでした' });
    }

    const sys = `あなたは投稿の雰囲気を「抽象化」する分析官です。次のキャプション・ハッシュタグ・音源表示・サムネURLから、視覚的な雰囲気・シーン・スタイルを推論してください。
重要: 原文の言い回し・固有名詞・キャプションの文章は**絶対に出力しないでください**。著作権を尊重するため、抽象化したスタイル記述のみを返します。

【画像/動画プロンプト作成ルール（重要）】
短文ではなく**構造化された長文プロンプト**で書く。【】見出しのセクションで構成。
画像プロンプト (400-700文字) 必須セクション:
「アップロード画像の人物を参考にして、顔立ち・髪型・体型・全体の雰囲気をできるだけ自然に保ちながら再現してください。」の前置き / 【シチュエーション】【ポーズ】【動き】【表情】【服装】【カメラアングル】【カメラ距離】【ライティング】【仕上がり】【重要条件】【追加条件】【ネガティブ要素】
動画プロンプト (400-700文字) 必須セクション:
「この画像を元に、人物が自然に少し動くリアルな短い動画を作成してください。」の前置き / 【生成イメージ】【動画の長さ】【人物の動き】【表情変化】【髪の動き】【服の動き】【カメラ動き】【雰囲気】【動きの強さ】【リアルさ】【視線】【ブレ感】【重要条件】【ネガティブ要素】

出力 JSON 形式:
{
  "scene": "シチュエーションの抽象化（例: 夜の都会の屋外、室内のベッドサイド 等）",
  "subjectMood": "被写体の雰囲気（例: クール、可愛い系、官能的、エモい）",
  "outfitGenre": "服装ジャンル（カジュアル/きれいめ/ランジェリー/水着/制服/ドレス等）",
  "lightingStyle": "ライティング推論（暖色間接照明/ネオン/朝の自然光/夕焼け 等）",
  "cameraStyle": "カメラスタイル（セルフィー/他撮り/俯瞰/ローアングル等）",
  "movementHint": "想定される動き（軽く揺れる/振り返る/髪をかき上げる 等）",
  "audioVibe": "音源から推測される BGM の雰囲気（slow/upbeat/sad/etc.）",
  "spiceLevel": "色気度 0-10（0=完全カジュアル, 10=過激）",
  "tagThemes": ["タグから読み取れる抽象テーマ（例: 夜遊び・カフェ・大人女子・エモい）"],
  "imagePromptDraft": "画像生成プロンプト（日本語・上記ルール準拠の構造化長文・400-700文字）",
  "videoPromptDraft": "動画化プロンプト（日本語・上記ルール準拠の構造化長文・400-700文字）"
}`;

    const internalPayload = {
      caption_length: meta.captionLength || 0,
      hashtags: meta.hashtags || [],
      audio_label: meta.audioText || '',
      caption_for_analysis_only: (meta.caption || '').slice(0, 1500),
    };

    const content = await runTextTask({
      system: sys,
      user: '次のメタ情報からスタイルを抽象化してください（原文は出力に含めない）:\n' + JSON.stringify(internalPayload),
      jsonMode: true,
      temperature: 0.6,
      log: m => console.log('[analyze-reel-url]', m),
    });
    let parsed = {};
    try { parsed = JSON.parse(content || '{}'); } catch (_e) {}

    res.json({
      sourceUrl: meta.url,
      author: meta.author || null,
      hashtagCount: meta.hashtagCount || 0,
      audioLabel: meta.audioText || null,
      thumbnailUrl: meta.thumbnailUrl || null,
      abstracted: parsed,
      legalNotice: '取得した原文（キャプション本文）は分析にのみ使用し、出力には含めていません。生成プロンプトは ChatGPT が抽象化した完全新規のものです。',
    });
  } catch (e) {
    console.error('[analyze-reel-url]', e);
    if (e.code === 'GUARDRAIL') return res.status(422).json({ error: e.message, code: 'GUARDRAIL' });
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   📊 キャプション構造解析（ChatGPT API）
   POST /api/analyze-caption  body: { caption }
   → 文字数・改行・絵文字・ハッシュタグ構成・フック型・骨格をJSONで返却
   ※ 中身ではなく「構造」のみを抽出する。コピーしないために設計。
   ===================================================== */
app.post('/api/analyze-caption', async (req, res) => {
  try {
    const caption = (req.body && req.body.caption || '').toString();
    if (!caption.trim()) return res.status(400).json({ error: 'caption が空です' });

    const lines = caption.split(/\r?\n/);
    const emojis = caption.match(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}]/gu) || [];
    const tagMatches = caption.match(/#[^\s#　]+/g) || [];
    const charCount = [...caption].length;
    const mechanical = {
      charCount,
      lineCount: lines.length,
      emojiCount: emojis.length,
      emojiDensity: charCount > 0 ? +(emojis.length / charCount * 100).toFixed(1) : 0,
      hashtagCount: tagMatches.length,
      hashtags: tagMatches,
    };

    const sys = `あなたは Instagram リールのキャプション構造を分析する専門家です。与えられたキャプションの**構造のみ**を抽出します。中身（具体的な単語・固有名詞・テーマ）は**抽象化**して返してください。著作権を尊重するため、原文の言い回しを引用しないでください。次のJSON形式で返してください:
{
  "hookType": "question | stat | list | story | claim | curiosity | other",
  "hookPattern": "フックの抽象パターン（例: 'X人のうち1人だけが知る〇〇' のような型）",
  "bodyStructure": "本文の展開タイプ（例: '問題提起→共感→解決策3個→締め'）",
  "ctaType": "保存依頼 | フォロー依頼 | コメント誘導 | DM誘導 | リンク誘導 | なし",
  "tone": "親しみ系 | 専門家系 | 自虐系 | 啓発系 | 官能系 | エモい系 | コミカル",
  "lineBreakStyle": "短い改行多め | 段落型 | 1行詰め込み",
  "hashtagComposition": { "big": 数, "niche": 数, "brand": 数, "language": "ja|en|mix" },
  "characteristicElements": ["特徴的な要素を抽象的に箇条書き"]
}`;

    const content = await runTextTask({
      system: sys,
      user: 'キャプション:\n' + caption.slice(0, 2500),
      jsonMode: true,
      temperature: 0.3,
      log: m => console.log('[analyze-caption]', m),
    });
    let parsed = {};
    try { parsed = JSON.parse(content || '{}'); } catch (_e) {}
    res.json({ mechanical, structural: parsed });
  } catch (e) {
    if (e.code === 'GUARDRAIL') return res.status(422).json({ error: e.message, code: 'GUARDRAIL' });
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   🪄 構造ベース キャプション生成
   POST /api/generate-caption-from-structure
   body: { structure: {...}, contentPrompt: "..." }
   ===================================================== */
app.post('/api/generate-caption-from-structure', async (req, res) => {
  try {
    const { structure, contentPrompt } = req.body || {};
    if (!structure || typeof structure !== 'object') return res.status(400).json({ error: 'structure が必要です' });
    if (!contentPrompt) return res.status(400).json({ error: 'contentPrompt が必要です' });

    const sys = `Instagram リール用キャプションを「指定された構造」に従って新規作成します。中身は完全にオリジナルで、参照されたキャプションの言い回しは使いません。出力は次のJSON形式:
{ "caption": "本文のみ（ハッシュタグ抜き）", "hashtags": ["#xxx", ...] }
構造仕様: ${JSON.stringify(structure)}
ハッシュタグは構造仕様の hashtagComposition に従って数を配分（big/niche/brand）。`;

    const content = await runTextTask({
      system: sys,
      user: 'コンテンツの内容:\n' + contentPrompt.slice(0, 2000),
      jsonMode: true,
      log: m => console.log('[gen-caption-from-struct]', m),
    });
    let parsed = { caption: '', hashtags: [] };
    try { parsed = JSON.parse(content || '{}'); } catch (_e) {}
    res.json(parsed);
  } catch (e) {
    if (e.code === 'GUARDRAIL') return res.status(422).json({ error: e.message, code: 'GUARDRAIL' });
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   🎵 音源リファレンスノート（合法・メモのみ）
   Instagram の audio_id と曲情報を「投稿時に Instagram 内で同じ音源を選ぶための参照」として保存。
   実際の音源ファイルは取得しない。Instagram 公式ライセンス内での再利用を前提。
   ===================================================== */
const AUDIO_REFS_PATH = path.join(__dirname, 'audio_refs.json');

function loadAudioRefs() {
  if (!fsSync.existsSync(AUDIO_REFS_PATH)) return [];
  try { return JSON.parse(fsSync.readFileSync(AUDIO_REFS_PATH, 'utf8')); } catch (_e) { return []; }
}
function saveAudioRefs(arr) { fsSync.writeFileSync(AUDIO_REFS_PATH, JSON.stringify(arr, null, 2)); }

app.get('/api/audio-refs', (_req, res) => res.json({ items: loadAudioRefs() }));

app.post('/api/audio-refs', (req, res) => {
  const { audioId, title, artist, instagramUrl, vibe, note } = req.body || {};
  if (!title) return res.status(400).json({ error: 'title が必要です' });
  const list = loadAudioRefs();
  const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const item = {
    id,
    audioId: (audioId || '').toString().slice(0, 100),
    title: title.toString().slice(0, 200),
    artist: (artist || '').toString().slice(0, 200),
    instagramUrl: (instagramUrl || '').toString().slice(0, 500),
    vibe: Array.isArray(vibe) ? vibe.slice(0, 10) : [],
    note: (note || '').toString().slice(0, 500),
    savedAt: new Date().toISOString(),
  };
  list.unshift(item);
  saveAudioRefs(list);
  res.json({ ok: true, item });
});

app.delete('/api/audio-refs/:id', (req, res) => {
  const list = loadAudioRefs();
  const filtered = list.filter(x => x.id !== req.params.id);
  if (list.length === filtered.length) return res.status(404).json({ error: 'not found' });
  saveAudioRefs(filtered);
  res.json({ ok: true });
});

/* =====================================================
   🧬 キャプション構造プリセット保存
   ===================================================== */
const CAPTION_STRUCTURES_PATH = path.join(__dirname, 'caption_structures.json');

function loadCapStructs() {
  if (!fsSync.existsSync(CAPTION_STRUCTURES_PATH)) return {};
  try { return JSON.parse(fsSync.readFileSync(CAPTION_STRUCTURES_PATH, 'utf8')); } catch (_e) { return {}; }
}
function saveCapStructs(obj) { fsSync.writeFileSync(CAPTION_STRUCTURES_PATH, JSON.stringify(obj, null, 2)); }

app.get('/api/caption-structures', (_req, res) => res.json({ items: loadCapStructs() }));

app.post('/api/caption-structures', (req, res) => {
  const { name, structure } = req.body || {};
  if (!name || !structure) return res.status(400).json({ error: 'name / structure が必要' });
  const all = loadCapStructs();
  all[name] = { ...structure, savedAt: new Date().toISOString() };
  saveCapStructs(all);
  res.json({ ok: true, name });
});

app.delete('/api/caption-structures/:name', (req, res) => {
  const all = loadCapStructs();
  if (!all[req.params.name]) return res.status(404).json({ error: 'not found' });
  delete all[req.params.name];
  saveCapStructs(all);
  res.json({ ok: true });
});

/* =====================================================
   🔄 ワークフローテンプレート (画像/動画プリセット + キャラ + 連続実行設定)
   GET /api/workflows  POST /api/workflows  DELETE /api/workflows/:name
   ===================================================== */
const WORKFLOWS_PATH = path.join(__dirname, 'workflows.json');

function loadWorkflows() {
  if (!fsSync.existsSync(WORKFLOWS_PATH)) return {};
  try { return JSON.parse(fsSync.readFileSync(WORKFLOWS_PATH, 'utf8')); } catch (_e) { return {}; }
}
function saveWorkflows(obj) {
  fsSync.writeFileSync(WORKFLOWS_PATH, JSON.stringify(obj, null, 2));
}

app.get('/api/workflows', (_req, res) => res.json({ items: loadWorkflows() }));

app.post('/api/workflows', (req, res) => {
  const { name, workflow } = req.body || {};
  if (!name || typeof name !== 'string' || name.length > 60) return res.status(400).json({ error: 'name 不正' });
  if (!workflow || typeof workflow !== 'object') return res.status(400).json({ error: 'workflow 不正' });
  const all = loadWorkflows();
  all[name] = { ...workflow, savedAt: new Date().toISOString() };
  saveWorkflows(all);
  res.json({ ok: true, name });
});

app.delete('/api/workflows/:name', (req, res) => {
  const all = loadWorkflows();
  if (!all[req.params.name]) return res.status(404).json({ error: 'not found' });
  delete all[req.params.name];
  saveWorkflows(all);
  res.json({ ok: true });
});

/* =====================================================
   📝 キャプション・ハッシュタグ自動生成 (OpenAI API)
   POST /api/generate-caption { historyId } または { prompt }
   → { caption, hashtags: [] }
   ===================================================== */
app.post('/api/generate-caption', async (req, res) => {
  try {
    let basePrompt = req.body && req.body.prompt;
    const historyId = req.body && req.body.historyId;
    if (!basePrompt && historyId) {
      const dir = path.join(HISTORY_DIR, historyId);
      if (fsSync.existsSync(dir)) {
        try { basePrompt = JSON.parse(fsSync.readFileSync(path.join(dir, 'meta.json'), 'utf8')).prompt; } catch (_e) {}
      }
    }
    if (!basePrompt) return res.status(400).json({ error: 'prompt または historyId が必要です' });
    const sys = '与えられた画像/動画生成プロンプトをもとに、Instagram リール用の魅力的な日本語キャプション（80-150 文字）と、関連ハッシュタグ（15個、日本語と英語混在）を JSON で返してください。フォーマット: {"caption": "...", "hashtags": ["#xxx", "#yyy", ...]}。タグは # 付きで、トレンド系・ニッチ系を混ぜてリーチ最適化。';
    const content = await runTextTask({
      system: sys,
      user: 'プロンプト:\n' + basePrompt.slice(0, 2000),
      jsonMode: true,
      log: m => console.log('[generate-caption]', m),
    });
    let parsed;
    try { parsed = JSON.parse(content || '{}'); } catch (_e) { parsed = { caption: content, hashtags: [] }; }
    res.json({
      caption: parsed.caption || '',
      hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags : [],
      raw: content,
    });
  } catch (e) {
    if (e.code === 'GUARDRAIL') return res.status(422).json({ error: e.message, code: 'GUARDRAIL' });
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   🎭 キャラクター登録（同一人物でシリーズ展開）
   POST /api/characters    multipart  { name, image, note? } → 登録
   GET  /api/characters                                    → 一覧
   DELETE /api/characters/:name                            → 削除
   GET  /api/characters/:name/file                         → seed画像
   ===================================================== */
const CHARACTERS_DIR = path.join(__dirname, 'characters');

app.post('/api/characters', upload.single('image'), async (req, res) => {
  try {
    const name = (req.body.name || '').toString().trim();
    if (!name || !/^[\wぁ-んァ-ヶー一-龯 -]+$/.test(name) || name.length > 40) {
      return res.status(400).json({ error: 'name は40文字以内、記号控えめに' });
    }
    if (!req.file) return res.status(400).json({ error: '画像が必要です' });
    if (!fsSync.existsSync(CHARACTERS_DIR)) fsSync.mkdirSync(CHARACTERS_DIR, { recursive: true });
    const safe = name.replace(/[\\/]/g, '_');
    const dir = path.join(CHARACTERS_DIR, safe);
    fsSync.mkdirSync(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'seed.png'), req.file.buffer);
    const meta = {
      name, createdAt: new Date().toISOString(),
      note: (req.body.note || '').toString().slice(0, 500),
      seedSize: req.file.buffer.length,
    };
    await fsp.writeFile(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
    res.json({ ok: true, name, meta });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/characters', async (_req, res) => {
  try {
    if (!fsSync.existsSync(CHARACTERS_DIR)) return res.json({ items: [] });
    const dirs = await fsp.readdir(CHARACTERS_DIR, { withFileTypes: true });
    const items = [];
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(CHARACTERS_DIR, d.name, 'meta.json'), 'utf8'));
        items.push({ ...meta, dirName: d.name });
      } catch (_e) {}
    }
    items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    res.json({ items });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/characters/:name/file', (req, res) => {
  const safe = req.params.name;
  if (!/^[\wぁ-んァ-ヶー一-龯 _-]+$/.test(safe)) return res.status(400).json({ error: 'invalid name' });
  const filePath = path.join(CHARACTERS_DIR, safe, 'seed.png');
  if (!fsSync.existsSync(filePath)) return res.status(404).json({ error: 'not found' });
  res.setHeader('Content-Type', 'image/png');
  res.sendFile(filePath);
});

app.delete('/api/characters/:name', async (req, res) => {
  const safe = req.params.name;
  if (!/^[\wぁ-んァ-ヶー一-龯 _-]+$/.test(safe)) return res.status(400).json({ error: 'invalid name' });
  const dir = path.join(CHARACTERS_DIR, safe);
  if (!fsSync.existsSync(dir)) return res.status(404).json({ error: 'not found' });
  try { await fsp.rm(dir, { recursive: true, force: true }); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

/* =====================================================
   🔍 重複検出 — プロンプト + ref画像 hash で過去30日と比較
   POST /api/check-duplicate { type, prompt, refImageBase64 }
   → { duplicate: bool, matched?: {id, createdAt} }
   ===================================================== */
const crypto = require('crypto');
function shortHash(s) { return crypto.createHash('sha1').update(s || '').digest('hex').slice(0, 16); }

app.post('/api/check-duplicate', async (req, res) => {
  try {
    const { type, prompt, refImageBase64 } = req.body || {};
    if (!type || !prompt) return res.status(400).json({ error: 'type と prompt が必要です' });
    if (!fsSync.existsSync(HISTORY_DIR)) return res.json({ duplicate: false });
    const sig = shortHash([type, prompt.trim(), shortHash(refImageBase64 || '')].join('|'));
    const cutoff = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
    const dirs = await fsp.readdir(HISTORY_DIR, { withFileTypes: true });
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      try {
        const meta = JSON.parse(await fsp.readFile(path.join(HISTORY_DIR, d.name, 'meta.json'), 'utf8'));
        if (!meta.createdAt || meta.createdAt < cutoff) continue;
        if (meta.type !== type) continue;
        // type + prompt 完全一致 + ref画像名一致を「重複」とみなす
        const histSig = shortHash([meta.type, (meta.prompt || '').trim(), meta.refImageName || ''].join('|'));
        const userSig = shortHash([type, prompt.trim(), '' /* unknown ref name */].join('|'));
        if (histSig === sig || (histSig === userSig && (meta.prompt || '').trim() === prompt.trim())) {
          return res.json({ duplicate: true, matched: { id: meta.id, createdAt: meta.createdAt } });
        }
      } catch (_e) {}
    }
    res.json({ duplicate: false });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   📊 統計（サブスクコスト効率）
   GET /api/stats — 今月の生成数 / コスト/本
   ===================================================== */
app.get('/api/stats', async (req, res) => {
  try {
    if (!fsSync.existsSync(HISTORY_DIR)) return res.json({ items: 0, image: 0, video: 0 });
    const dirs = await fsp.readdir(HISTORY_DIR, { withFileTypes: true });
    const now = new Date();
    const ym = now.toISOString().slice(0, 7);
    let total = 0, image = 0, video = 0, monthTotal = 0, monthImage = 0, monthVideo = 0;
    let totalSize = 0, monthSize = 0;
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      let meta;
      try { meta = JSON.parse(await fsp.readFile(path.join(HISTORY_DIR, d.name, 'meta.json'), 'utf8')); }
      catch (_e) { continue; }
      total++;
      totalSize += meta.size || 0;
      if (meta.type === 'image') image++; else if (meta.type === 'video') video++;
      if ((meta.createdAt || '').startsWith(ym)) {
        monthTotal++;
        monthSize += meta.size || 0;
        if (meta.type === 'image') monthImage++; else if (meta.type === 'video') monthVideo++;
      }
    }
    // サブスクコスト想定 (USD)
    const COST_CHATGPT = 20;
    const COST_GROK = 30;
    const monthlyCost = COST_CHATGPT + COST_GROK;
    const apiEqv = monthVideo * 1.5 + monthImage * 0.05; // 概算 (Grok video ~$1-2, ChatGPT image ~$0.04)
    res.json({
      total, image, video,
      monthTotal, monthImage, monthVideo,
      totalSizeMB: +(totalSize / 1048576).toFixed(1),
      monthSizeMB: +(monthSize / 1048576).toFixed(1),
      cost: {
        monthlySubscriptionUSD: monthlyCost,
        perItemUSD: monthTotal > 0 ? +(monthlyCost / monthTotal).toFixed(2) : null,
        savedVsAPI: +(apiEqv - monthlyCost).toFixed(1),
        apiEquivalentUSD: +apiEqv.toFixed(1),
      },
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* =====================================================
   動画後処理（ffmpeg）
   POST /api/postprocess  body: { id, action }
   action: "crop9-16" — 9:16 縦動画にクロップ＆スケール (720x1280)
   元動画から新しい history エントリを作る（processedFrom に元 id を保持）
   ffmpeg 未インストール時は 501 でインストール案内を返す
   ===================================================== */
function findFfmpegPath() {
  const candidates = [
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
  ];
  for (const p of candidates) { if (fsSync.existsSync(p)) return p; }
  return null;
}

const BGM_DIR = path.join(__dirname, 'bgm');

app.post('/api/postprocess', async (req, res) => {
  const id = (req.body && req.body.id) || '';
  const action = (req.body && req.body.action) || '';
  const params = req.body || {};
  if (!/^[\w.-]+$/.test(id)) return res.status(400).json({ error: 'invalid id' });
  if (!['crop9-16', 'add-bgm', 'add-caption', 'add-voiceover'].includes(action)) {
    return res.status(400).json({ error: 'unsupported action: ' + action });
  }
  const dir = path.join(HISTORY_DIR, id);
  if (!fsSync.existsSync(dir)) return res.status(404).json({ error: 'history not found' });
  let meta;
  try {
    meta = JSON.parse(fsSync.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  } catch (e) {
    return res.status(500).json({ error: 'meta 読込失敗' });
  }
  if (meta.type !== 'video') {
    return res.status(400).json({ error: '動画のみ対応（type !== video）' });
  }
  const ffmpegPath = findFfmpegPath();
  if (!ffmpegPath) {
    return res.status(501).json({
      error: 'ffmpeg が見つかりません。Homebrew でインストール: `brew install ffmpeg`'
        + '（curl|sh 系インストーラは使わない）',
    });
  }
  const inputPath = path.join(dir, meta.file);
  if (!fsSync.existsSync(inputPath)) return res.status(404).json({ error: 'input file not found' });

  const ts = new Date();
  const dateStr = ts.toISOString().slice(0, 10);
  const timeStr = ts.toISOString().slice(11, 19).replace(/:/g, '');
  const rand = Math.random().toString(36).slice(2, 6);
  const newId = `${dateStr}_${timeStr}_video_${rand}_pp`;
  const newDir = path.join(HISTORY_DIR, newId);
  fsSync.mkdirSync(newDir, { recursive: true });
  const outFile = 'media.mp4';
  const outPath = path.join(newDir, outFile);

  let args, processNote = '', tempFiles = [];
  try {
    if (action === 'crop9-16') {
      const vf = "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280";
      args = ['-y', '-i', inputPath, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-b:a', '128k', outPath];
      processNote = '9:16 縦動画化 (720x1280)';
    } else if (action === 'add-bgm') {
      // params.bgmFile はサーバ側 bgm/ 内のファイル名 (e.g. "uplift.mp3")
      const bgmName = (params.bgmFile || '').replace(/[\\/]/g, '');
      if (!bgmName) throw new Error('bgmFile が必要です');
      const bgmPath = path.join(BGM_DIR, bgmName);
      if (!fsSync.existsSync(bgmPath)) throw new Error(`BGM が見つかりません: ${bgmName}`);
      const vol = Math.max(0, Math.min(1, parseFloat(params.bgmVolume) || 0.4));
      args = [
        '-y', '-i', inputPath, '-i', bgmPath,
        '-filter_complex',
        `[1:a]volume=${vol}[bgm];[0:a][bgm]amix=inputs=2:duration=shortest:dropout_transition=2[a]`,
        '-map', '0:v', '-map', '[a]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest',
        outPath,
      ];
      processNote = `BGM付与 (${bgmName} vol=${vol})`;
    } else if (action === 'add-caption') {
      const text = (params.text || '').toString().slice(0, 200);
      if (!text) throw new Error('text が必要です');
      const fontSize = parseInt(params.fontSize) || 56;
      const yPos = (params.position === 'top') ? 'h*0.08' : (params.position === 'middle') ? '(h-text_h)/2' : 'h-text_h-h*0.12';
      // テキストはエスケープ（: は \: 、' は \\\' 、% は \%）
      const safe = text.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\\\'").replace(/%/g, '\\%');
      const fontPath = '/System/Library/Fonts/ヒラギノ角ゴシック W6.ttc';
      const fontFilter = fsSync.existsSync(fontPath) ? `:fontfile='${fontPath}'` : '';
      const vf = `drawtext=text='${safe}':fontsize=${fontSize}:fontcolor=white:bordercolor=black:borderw=4:x=(w-text_w)/2:y=${yPos}${fontFilter}`;
      args = ['-y', '-i', inputPath, '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'copy', outPath];
      processNote = `テロップ "${text.slice(0, 30)}"`;
    } else if (action === 'add-voiceover') {
      // macOS の say コマンドで TTS 生成 → 動画に合成
      const text = (params.text || '').toString().slice(0, 500);
      if (!text) throw new Error('text が必要です');
      const voice = (params.voice || 'Kyoko').replace(/[^\w]/g, ''); // macOS 音声名
      const vol = Math.max(0, Math.min(1, parseFloat(params.voiceVolume) || 0.9));
      const aiffPath = path.join(os.tmpdir(), `tts-${Date.now()}.aiff`);
      tempFiles.push(aiffPath);
      // say -v Kyoko -o file.aiff "text"
      await new Promise((resolve, reject) => {
        const p = require('child_process').spawn('say', ['-v', voice, '-o', aiffPath, text]);
        let stderr = '';
        p.stderr.on('data', d => { stderr += d.toString(); });
        p.on('error', reject);
        p.on('close', code => code === 0 ? resolve() : reject(new Error(`say exit ${code}: ${stderr}`)));
      });
      args = [
        '-y', '-i', inputPath, '-i', aiffPath,
        '-filter_complex',
        `[1:a]volume=${vol}[v];[0:a][v]amix=inputs=2:duration=shortest:dropout_transition=2[a]`,
        '-map', '0:v', '-map', '[a]',
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest',
        outPath,
      ];
      processNote = `ボイスオーバー (${voice}: "${text.slice(0, 30)}")`;
    }

    await new Promise((resolve, reject) => {
      const p = require('child_process').spawn(ffmpegPath, args);
      let stderr = '';
      p.stderr.on('data', d => { stderr += d.toString(); });
      p.on('error', reject);
      p.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exit ${code}\n${stderr.slice(-2000)}`));
      });
    });
  } catch (e) {
    try { fsSync.rmSync(newDir, { recursive: true, force: true }); } catch (_e) {}
    for (const tf of tempFiles) { try { fsSync.unlinkSync(tf); } catch (_e) {} }
    return res.status(500).json({ error: e.message });
  } finally {
    for (const tf of tempFiles) { try { fsSync.unlinkSync(tf); } catch (_e) {} }
  }

  const stat = fsSync.statSync(outPath);
  const newMeta = {
    id: newId,
    type: 'video',
    createdAt: ts.toISOString(),
    prompt: (meta.prompt || '') + `\n[後処理: ${processNote}]`,
    sourceUrl: null,
    refImageName: meta.refImageName || null,
    size: stat.size,
    mime: 'video/mp4',
    file: outFile,
    processedFrom: meta.id,
    processAction: action,
    processNote,
  };
  fsSync.writeFileSync(path.join(newDir, 'meta.json'), JSON.stringify(newMeta, null, 2));
  res.json({ ok: true, newId, meta: newMeta });
});

app.get('/api/bgm-list', async (_req, res) => {
  try {
    if (!fsSync.existsSync(BGM_DIR)) fsSync.mkdirSync(BGM_DIR, { recursive: true });
    const files = await fsp.readdir(BGM_DIR);
    res.json({ items: files.filter(f => /\.(mp3|m4a|aac|wav|ogg)$/i.test(f)) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/tts-voices', async (_req, res) => {
  // macOS の say -v ? を実行して日本語声優を返す
  try {
    const out = await new Promise((resolve, reject) => {
      const p = require('child_process').spawn('say', ['-v', '?']);
      let so = '', se = '';
      p.stdout.on('data', d => so += d.toString());
      p.stderr.on('data', d => se += d.toString());
      p.on('error', reject);
      p.on('close', code => code === 0 ? resolve(so) : reject(new Error(se || `say exit ${code}`)));
    });
    const lines = out.split('\n').map(l => l.trim()).filter(Boolean);
    const voices = [];
    for (const line of lines) {
      const m = line.match(/^(\S+)\s+(\S+)\s+#\s+(.+)$/);
      if (m) voices.push({ name: m[1], lang: m[2], sample: m[3] });
    }
    // 日本語と英語のメジャーなものを優先
    const ja = voices.filter(v => v.lang.startsWith('ja'));
    const en = voices.filter(v => /^en[_-]US/.test(v.lang)).slice(0, 5);
    res.json({ japanese: ja, english: en, all: voices.length });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

/* =====================================================
   写真.app に画像/動画をインポート (macOS only)
   AppleScript で Photos.app に取り込む。初回はオートメーション許可ダイアログが出る。
   システム設定 → プライバシーとセキュリティ → オートメーション → node に Photos のチェックを許可。
   ===================================================== */
const { spawn } = require('child_process');
const os = require('os');
const fsp = require('fs/promises');

const AUTO_SAVE_VIDEOS_TO_PHOTOS = (process.env.AUTO_SAVE_VIDEOS_TO_PHOTOS || 'true').toLowerCase() !== 'false';
const AUTO_SAVE_IMAGES_TO_PHOTOS = (process.env.AUTO_SAVE_IMAGES_TO_PHOTOS || 'false').toLowerCase() === 'true';

/**
 * 写真.app に取り込むコア関数。osascript 経由。
 * @param {Buffer|string} input - Buffer なら一時ファイル化、string なら既存ファイルパス
 * @param {string} ext - 拡張子（先頭ドット付き）
 * @returns {Promise<void>}
 */
async function importToPhotosApp(input, ext = '.mp4') {
  if (process.platform !== 'darwin') throw new Error('macOS 専用');
  let tmpPath;
  let cleanupTmp = false;
  if (Buffer.isBuffer(input)) {
    tmpPath = path.join(os.tmpdir(), `photos-import-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    await fsp.writeFile(tmpPath, input);
    cleanupTmp = true;
  } else if (typeof input === 'string') {
    tmpPath = input;
  } else {
    throw new Error('input は Buffer か string パス');
  }
  try {
    const script = `tell application "Photos"
  activate
  import POSIX file "${tmpPath}" skip check duplicates yes
end tell`;
    await new Promise((resolve, reject) => {
      const p = spawn('osascript', ['-e', script]);
      let stderr = '';
      p.stderr.on('data', d => { stderr += d.toString(); });
      p.on('error', reject);
      p.on('close', code => {
        if (code === 0) resolve();
        else reject(new Error(`osascript exit ${code}: ${stderr.trim()}`));
      });
      setTimeout(() => { try { p.kill(); } catch (_e) {} }, 30000);
    });
  } finally {
    if (cleanupTmp) {
      // Photos.app の取り込みは即時のはずだが念のため遅延削除
      setTimeout(() => { fsp.unlink(tmpPath).catch(() => {}); }, 60000);
    }
  }
}

app.post(
  '/api/save-to-photos',
  upload.single('media'),
  async (req, res) => {
    if (process.platform !== 'darwin') {
      return res.status(400).json({ error: '写真アプリへの保存は macOS 専用です。' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'media が必要です。' });
    }
    const mime = (req.file.mimetype || '').toLowerCase();
    const isVideo = mime.startsWith('video/');
    const ext = isVideo ? '.mp4' : (mime.includes('jpeg') ? '.jpg' : '.png');
    try {
      await importToPhotosApp(req.file.buffer, ext);
      res.json({ ok: true, kind: isVideo ? 'video' : 'image' });
    } catch (err) {
      console.error('[save-to-photos]', err);
      const msg = err && err.message ? err.message : '写真アプリへの保存に失敗しました。';
      const hint = /not authorized|オートメーション|automation|-1743/i.test(msg)
        ? ' / システム設定 → プライバシーとセキュリティ → オートメーション → node に Photos のチェックを許可してください'
        : '';
      res.status(500).json({ error: msg + hint });
    }
  },
);

app.use((err, _req, res, _next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: '画像が大きすぎます（最大15MB）。' });
  }
  console.error('[unhandled]', err);
  return res.status(500).json({ error: err && err.message ? err.message : 'サーバ内部エラー。' });
});

const server = app.listen(PORT, () => {
  console.log(`\nai_prompt_generator_site が起動しました。`);
  console.log(`  http://localhost:${PORT}`);
  console.log(`  画像モデル: ${OPENAI_IMAGE_MODEL} / 動画モデル: ${XAI_VIDEO_MODEL}`);
  console.log(`  ChatGPT自動化: ${chatgpt.isAvailable() ? '有効（lazy起動）' : '無効（playwright未インストール）'}`);
  console.log(`  Grok自動化:    ${grok.isAvailable() ? '有効（lazy起動）' : '無効（playwright未インストール）'}`);
  if (!OPENAI_API_KEY) console.log('  ⚠ OPENAI_API_KEY 未設定（API直叩きを使う場合のみ必要）');
  if (!XAI_API_KEY) console.log('  ⚠ XAI_API_KEY 未設定（動画化に必要）');
});

async function gracefulShutdown(signal) {
  console.log(`\n${signal} 受信。終了処理中...`);
  try { await chatgpt.shutdown(); } catch (_e) {}
  try { await grok.shutdown(); } catch (_e) {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
