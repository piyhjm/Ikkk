#!/usr/bin/env node
'use strict';

/**
 * バッチランナー
 * 使い方:
 *   node batch/run_batch.js [csv_path]
 *   省略時は batch/jobs.csv を読む
 *
 * CSV カラム:
 *   type        : image | video | both
 *   image_prompt: ChatGPT 用プロンプト（typeが image/both のとき）
 *   video_prompt: Grok 用プロンプト（typeが video/both のとき）
 *   prompt      : image_prompt/video_prompt が空のとき両方に使う共通プロンプト
 *   ref_image   : 元画像の絶対パス（type=video は必須、both のときは省略可：画像生成結果が使われる）
 *
 * 例:
 *   type,prompt,ref_image
 *   both,夜のコンビニ前で自然な笑顔のリアル写真,/Users/ib/Desktop/sample.png
 *   image,部屋でくつろぐ,/Users/ib/Desktop/ref.png
 *   video,自然に少し動かす,/Users/ib/Desktop/done.png
 */

const fs = require('fs');
const path = require('path');

const SERVER_BASE = process.env.SERVER_BASE || 'http://localhost:3001';
const csvPath = process.argv[2] || path.join(__dirname, 'jobs.csv');
const HISTORY_DIR = path.join(__dirname, '..', 'history');

if (!fs.existsSync(csvPath)) {
  console.error(`❌ jobs.csv が見つかりません: ${csvPath}`);
  console.error(`   batch/jobs.example.csv を参考に batch/jobs.csv を作成してください。`);
  process.exit(1);
}

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) return [];
  const headers = parseLine(lines[0]);
  return lines.slice(1).map(line => {
    const vals = parseLine(line);
    const obj = {};
    headers.forEach((h, i) => { obj[h] = (vals[i] || '').trim(); });
    return obj;
  });
}
function parseLine(line) {
  const result = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuote) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') inQuote = false;
      else cur += c;
    } else {
      if (c === ',') { result.push(cur); cur = ''; }
      else if (c === '"') inQuote = true;
      else cur += c;
    }
  }
  result.push(cur);
  return result.map(s => s.trim());
}

function makeFormData({ prompt, imagePath }) {
  const fd = new FormData();
  fd.append('prompt', prompt);
  if (imagePath) {
    if (!fs.existsSync(imagePath)) throw new Error(`画像ファイルが見つかりません: ${imagePath}`);
    const buf = fs.readFileSync(imagePath);
    fd.append('image', new Blob([buf]), path.basename(imagePath));
  }
  return fd;
}

async function generateImage({ prompt, imagePath }) {
  const fd = makeFormData({ prompt, imagePath });
  const res = await fetch(`${SERVER_BASE}/api/chatgpt-generate`, { method: 'POST', body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(`画像生成失敗 (${res.status}): ${data.error || res.statusText}`);
    e.code = data.code;
    throw e;
  }
  return data; // { dataUrl, sourceUrl, historyId }
}

async function generateVideo({ prompt, imagePath }) {
  if (!imagePath) throw new Error('動画生成には ref_image が必要です');
  const fd = makeFormData({ prompt, imagePath });
  const res = await fetch(`${SERVER_BASE}/api/grok-generate-video`, { method: 'POST', body: fd });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(`動画生成失敗 (${res.status}): ${data.error || res.statusText}`);
  }
  return { historyId: res.headers.get('x-history-id') };
}

async function checkServer() {
  try {
    const res = await fetch(`${SERVER_BASE}/api/health`);
    if (!res.ok) return false;
    const j = await res.json();
    return j && j.ok;
  } catch (_e) { return false; }
}

(async () => {
  console.log(`🚀 バッチ実行: ${csvPath}`);
  console.log(`   サーバ: ${SERVER_BASE}`);

  if (!(await checkServer())) {
    console.error(`❌ サーバが応答しません (${SERVER_BASE})`);
    console.error(`   先に "cd /Users/ib/リール自動作成/ai_prompt_generator_site && npm start" を実行してください。`);
    process.exit(2);
  }

  const text = fs.readFileSync(csvPath, 'utf8');
  const jobs = parseCSV(text);
  console.log(`   ${jobs.length} ジョブを順次実行\n`);

  // ヒューマンライクな待機（環境変数で調整可）
  const MIN_WAIT = parseInt(process.env.BATCH_MIN_WAIT_SEC || '30', 10);  // 各ジョブ後の最小待機
  const MAX_WAIT = parseInt(process.env.BATCH_MAX_WAIT_SEC || '180', 10); // 同 最大
  const QUIET_HOURS = (process.env.BATCH_QUIET_HOURS || '').split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
  // QUIET_HOURS に該当する時刻は待機を 1.5 倍に
  function randWait() {
    const base = MIN_WAIT + Math.random() * (MAX_WAIT - MIN_WAIT);
    const h = new Date().getHours();
    return Math.round((QUIET_HOURS.includes(h) ? base * 1.5 : base) * 1000);
  }

  const results = [];
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const id = `job-${String(i + 1).padStart(3, '0')}`;
    const t0 = Date.now();
    const startedAt = new Date().toISOString();
    console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
    console.log(`[${id}] type=${job.type}`);
    try {
      let imageOut = null, videoOut = null;

      if (job.type === 'image' || job.type === 'both') {
        const ip = job.image_prompt || job.prompt;
        if (!ip) throw new Error('image_prompt または prompt が必要です');
        console.log(`[${id}] 🎨 画像生成中…`);
        imageOut = await generateImage({ prompt: ip, imagePath: job.ref_image || null });
        console.log(`[${id}]    historyId=${imageOut.historyId}`);
      }

      if (job.type === 'video' || job.type === 'both') {
        const vp = job.video_prompt || job.prompt;
        if (!vp) throw new Error('video_prompt または prompt が必要です');
        let refForVideo = job.ref_image || null;
        if (job.type === 'both' && imageOut && imageOut.historyId) {
          // 画像生成結果をそのまま動画の元画像に
          refForVideo = path.join(HISTORY_DIR, imageOut.historyId, 'media.png');
        }
        console.log(`[${id}] 🎬 動画生成中… ref=${refForVideo}`);
        videoOut = await generateVideo({ prompt: vp, imagePath: refForVideo });
        console.log(`[${id}]    historyId=${videoOut.historyId}`);
      }

      const dur = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`[${id}] ✅ OK (${dur}s)`);
      results.push({ id, status: 'ok', startedAt, finishedAt: new Date().toISOString(), durationSec: +dur, imageOut, videoOut, job });
    } catch (e) {
      const dur = ((Date.now() - t0) / 1000).toFixed(1);
      console.error(`[${id}] ❌ ${e.message} (${dur}s)`);
      results.push({ id, status: 'error', error: e.message, code: e.code, startedAt, finishedAt: new Date().toISOString(), durationSec: +dur, job });
    }
    // 最後のジョブ以外、ランダム待機（検知回避）
    if (i < jobs.length - 1) {
      const waitMs = randWait();
      console.log(`[${id}] 💤 次のジョブまで ${(waitMs/1000).toFixed(0)} 秒待機（ヒューマンライク）`);
      await new Promise(r => setTimeout(r, waitMs));
    }
  }

  const logDir = path.join(__dirname, 'log');
  fs.mkdirSync(logDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const logPath = path.join(logDir, `run-${ts}.json`);
  const okCount = results.filter(r => r.status === 'ok').length;
  const errCount = results.filter(r => r.status === 'error').length;
  fs.writeFileSync(logPath, JSON.stringify({
    csvPath, startedAt: results[0] && results[0].startedAt, finishedAt: new Date().toISOString(),
    summary: { total: results.length, ok: okCount, error: errCount },
    jobs: results,
  }, null, 2));
  console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
  console.log(`📊 完了: ✅ ${okCount} / ❌ ${errCount}`);
  console.log(`📝 ログ: ${logPath}`);
  process.exit(errCount > 0 ? 1 : 0);
})();
