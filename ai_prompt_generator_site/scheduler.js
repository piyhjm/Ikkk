'use strict';

/**
 * 投稿スケジューラー（骨組み）
 *
 * 設計:
 * - schedule.json に予約キューを保持: [{id, postAt: ISO, historyId, caption, hashtags, account, status}]
 * - 1分間隔で polling (setInterval) し、postAt <= now のジョブを順次実行
 * - 実行: instagram_automation.postReel({videoBuffer, caption})
 * - 完了: status を 'posted' に変更、結果保存
 *
 * 状態: 構造のみ。次セッションで instagram_automation 完成後に有効化。
 */

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const SCHEDULE_PATH = path.join(__dirname, 'schedule.json');

function load() {
  if (!fs.existsSync(SCHEDULE_PATH)) return [];
  try { return JSON.parse(fs.readFileSync(SCHEDULE_PATH, 'utf8')); } catch (_e) { return []; }
}
function save(arr) { fs.writeFileSync(SCHEDULE_PATH, JSON.stringify(arr, null, 2)); }

function add(entry) {
  const list = load();
  const id = `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const item = { id, ...entry, createdAt: new Date().toISOString(), status: 'pending' };
  list.push(item);
  save(list);
  return item;
}
function remove(id) {
  const list = load();
  const filtered = list.filter(x => x.id !== id);
  save(filtered);
  return list.length !== filtered.length;
}
function listAll() { return load(); }

/**
 * Polling loop. server.js の SIGINT で stop されるよう interval ID を管理。
 *
 * TODO（次セッション）:
 * - postAt <= now のエントリを順次処理
 * - history から動画 buffer 読み込み → instagram.postReel()
 * - 完了後 status='posted'、失敗時 status='error', error: msg
 * - 1日上限(N本)超過時はスキップ
 */
let timer = null;
function start({ intervalMs = 60_000, dryRun = true } = {}) {
  if (timer) return;
  timer = setInterval(async () => {
    const list = load();
    const now = new Date();
    for (const item of list) {
      if (item.status !== 'pending') continue;
      if (new Date(item.postAt) > now) continue;
      if (dryRun) {
        item.status = 'dry-run';
        item.note = '骨組み実装のため実行スキップ';
        item.processedAt = new Date().toISOString();
      } else {
        // TODO: 実投稿
        item.status = 'pending'; // skip until impl
      }
    }
    save(list);
  }, intervalMs);
  return timer;
}
function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}

module.exports = { add, remove, listAll, start, stop };
