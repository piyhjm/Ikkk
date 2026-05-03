# リール自動作成プロジェクト — Claude Code ガイド

`/Users/ib/リール自動作成` は **Node.js + Playwright + Express** で ChatGPT Plus と SuperGrok のサブスク内ブラウザを自動操作してリール動画を量産するローカルツール。API 課金回避が目的（月 $112+ 節約想定）。

## 即起動コマンド

```bash
# サーバ起動（既に起動中なら lsof で確認）
lsof -ti:3001 || (cd /Users/ib/リール自動作成/ai_prompt_generator_site && npm start)
# UI を開く
open http://localhost:3001
# ログ監視
tail -f /tmp/reel_server.log
```

## ファイル構成

| パス | 役割 |
|---|---|
| `ai_prompt_generator_site/server.js` | Express サーバ port 3001。`/api/chatgpt-generate`、`/api/grok-generate-video`、`/api/save-to-photos` 等 |
| `ai_prompt_generator_site/chatgpt_automation.js` | ChatGPT Plus を Playwright 自動操作（画像生成）。ガードレール検出 18 パターン搭載 |
| `ai_prompt_generator_site/grok_automation.js` | SuperGrok grok.com/imagine を自動操作（動画生成）。テンプレカード罠回避ロジック搭載 |
| `ai_prompt_generator_site/public/index.html` | リッチ UI（プルダウン 461 オプション、写真.app 保存ボタン、ガードレール alert）。`http://localhost:3001` で配信 |
| `ai_prompt_generator_site/public/index.old.html` | 旧 UI バックアップ |
| `ai_prompt_generator_site/.chatgpt_profile/` `.grok_profile/` | 永続ブラウザプロファイル（初回ログイン後保持） |
| `ai_prompt_generator_site/.env` | OPENAI_API_KEY / XAI_API_KEY / PORT=3001 |
| `chatgpt_grok_prompt_maker.html` | UI のオリジナル（public/index.html に複製済み、編集はそちらで） |
| `claude_handover_ai_site.md` | 引き継ぎ書原本 |

## 絶対やるなリスト

1. **広テキストフィルタ + `.first()`** — `hasText: /add/` で `.first()` すると Grok の "Add Girlfriend" テンプレカードを踏む。`add` キーワードは絶対に使わない
2. **テンプレカード y=57 帯のクリック** — Grok /imagine の y≈57、サイズ 200×300 のカード（"Scribbli" 〜 "Go Skiing" 等 30+）には絶対に触らない
3. **広範囲スキャンで「+ New chat」探索** — Grok /imagine に + New chat は無い。href "/" のホームリンクを誤クリックする害だけ
4. **ChatGPT body 全体に "girlfriend" 文字検出 → 残存判定** — テンプレ一覧で常時 hit するので誤検知のみ。検証は入力欄上方 ±150px に限定
5. **外部 curl-sh インストーラ** — uv 等の `curl | sh` は事前確認なしで実行しない
6. **API キーの平文出力** — 過去にチャット履歴露出事故あり。`.env` は `cat` しない、grep でも `API_KEY` 行は除外

## 完成済み機能（2026-05-03）

- ✅ ChatGPT 画像生成自動化（Plus アカウントのブラウザ自動操作）
- ✅ Grok 動画生成自動化（SuperGrok grok.com/imagine、テンプレ罠完全回避）
- ✅ 写真.app 連携（`/api/save-to-photos` → osascript で Photos.app にインポート、初回オートメーション許可必須）
- ✅ ChatGPT ガードレール検出 18 パターン → HTTP 422 + alert 前面通知
- ✅ プルダウン拡充: 画像 313 / 動画 148 オプション + 女性服装専用 `imgWomanOutfit` 54
- ✅ **生成履歴ライブラリ**: 全画像/動画を `history/` に自動保存。`/api/history`、履歴タブで grid 表示、プロンプト復元・写真.app 保存・削除
- ✅ **🎲 おまかせ**: 全プルダウンをランダム選択（女性服装は 50% で連動）
- ✅ **💾 プリセット保存**: localStorage に名前付き保存・呼出・削除（画像/動画別）
- ✅ **🔗 連携モード**: 画像生成成功時に自動で動画タブへ送って動画化まで実行
- ✅ **バッチランナー**: `batch/run_batch.js`（CSV → サーバ API 順次叩き、type=image/video/both 対応、`type=both` は画像生成結果を動画の元画像に自動使用、ログ集計）
- ✅ **launchd 自動実行 plist**: `batch/com.user.reel-batch.plist`（手動 `launchctl load` でセットアップ、毎晩 02:00 実行、詳細は `batch/README.md`）
- ✅ **写真.app 自動保存**: 動画生成成功時に自動取込（デフォルト ON、UI チェックボックスで切替）。画像も任意で ON 可。クライアントの `autoSavePhotos` が env より優先。バッチ生成も `AUTO_SAVE_VIDEOS_TO_PHOTOS` 環境変数で自動取込
- ✅ **ダウンロードボタンと写真.app 保存ボタンを明確に分離**: 「💾 ダウンロード」(file download) と「📸 写真アプリに保存」(osascript) はアイコンで判別容易に
- ✅ **9:16 縦動画化**: `/api/postprocess` で ffmpeg 経由（`brew install ffmpeg` 必要）。履歴カードの「📐 9:16」ボタンから実行
- ✅ **BGM 自動付与**: `/api/postprocess?action=add-bgm` (ffmpeg amix)。`bgm/` に mp3 配置 → 履歴カード「🎵 BGM」
- ✅ **テロップ焼込**: `/api/postprocess?action=add-caption` (ffmpeg drawtext、ヒラギノ角ゴ自動使用)
- ✅ **ボイスオーバー (TTS)**: `/api/postprocess?action=add-voiceover` (macOS `say` + ffmpeg amix、Kyoko 等の日本語音声利用)
- ✅ **キャプション・ハッシュタグ自動生成**: `/api/generate-caption` (OpenAI API gpt-4o-mini、JSON 形式で返却、クリップボード自動コピー)
- ✅ **5連続バリエーション**: 画像タブ「🎰 5連続」ボタン。おまかせ × 5 で参考画像同じで条件違いを一括生成
- ✅ **キャラクター登録**: `/api/characters` POST/GET/DELETE。`characters/{name}/seed.png` で同一人物シリーズ展開
- ✅ **重複検出**: `/api/check-duplicate` (type+prompt+ref画像名 hash で 30日内一致判定)
- ✅ **レート制限**: バッチランナーで `BATCH_MIN_WAIT_SEC` / `BATCH_MAX_WAIT_SEC` / `BATCH_QUIET_HOURS` 環境変数でランダム待機
- ✅ **ワークフローテンプレート**: `/api/workflows` (GET/POST/DELETE、`workflows.json`)
- ✅ **統計ダッシュボード**: `/api/stats` (今月生成数 / 1本コスト / API 比節約額)。履歴タブ最上部にカラフルなカードで表示
- 🚧 **骨組みのみ（次セッション完成）**:
  - **Instagram 自動投稿** `instagram_automation.js`: setup/status は動作、`postReel` は TODO
  - **投稿スケジューラー** `scheduler.js`: add/list/remove + dry-run polling のみ。Instagram 完成後に有効化
  - 複数アカウント、品質チェック、トレンド分析、パフォーマンス分析、コンテンツカレンダー: stub エンドポイントのみ

## Grok 自動化の堅牢パターン

詳細は `~/.claude/projects/-Users-ib--------/memory/feedback_grok_imagine_automation.md`。要点:
- アップロードは `input[type=file]` 直叩き優先
- 送信ボタンは構造ベース検出（入力欄親コンテナ内、20-80px square、upload/mic/menu 除外）
- 送信前に enabled 化を polling、アップロード thumbnail 表示も polling
- `addInitScript` で全ページロード前に template/character/girlfriend/boyfriend/preset 系の localStorage/sessionStorage キー削除
- 動画 DL はネットワーク応答キャプチャ最優先（CDN 直 GET は 403、blob: は base64 化）
- 検出失敗時は構造ダンプを log に出す（推測でなく観測ベースで直す）

## codex 連携

タブフォーカス問題 / 送信ボタン検出 / テンプレ誤適用のような UI 自動化バグは、**観測ログを取ってから** `mcp__codex__codex` に相談すると的確に切り分けてくれる。観測ログ無しは推測の応酬になる。

## 既知のリスク

- TOS 違反リスク承知で運用。OpenAI Plus / SuperGrok アカウント BAN の可能性あり
- 200本/月（1日約7本）を超えると検知リスク上昇
- 認証・予算上限・ログ等の本番セキュリティは未実装（個人ローカル運用前提）

## バッチ実行 (`batch/run_batch.js`)

```bash
# 手動実行（caffeinate でスリープ防止しながら）
cd /Users/ib/リール自動作成/ai_prompt_generator_site
caffeinate -dimsu node batch/run_batch.js batch/jobs.csv

# 深夜自動実行 (launchd 一度だけセットアップ)
cp batch/com.user.reel-batch.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.user.reel-batch.plist
# 注意: launchd で動かすにはサーバ常駐 + ChatGPT/Grok 専用ブラウザ起動済みが必須
```

CSV カラム: `type` (image/video/both), `prompt`, `image_prompt`, `video_prompt`, `ref_image`。詳細は `batch/README.md`。
ヒューマンライク待機: `BATCH_MIN_WAIT_SEC=30` `BATCH_MAX_WAIT_SEC=180` `BATCH_QUIET_HOURS=2,3,4` 環境変数で調整。

## ブラウザバックエンド (local / Browserbase)

`browser_backend.js` で抽象化。環境変数 `BROWSER_BACKEND` で切替:
- `local` (デフォルト): Mac の Chrome を `launchPersistentContext` で起動
- `browserbase`: クラウドブラウザ。Mac スリープ可・並列実行・residential IP・24/7 運転

Browserbase 利用手順:
```bash
# 1. https://browserbase.com で無料プラン契約 → API キー + Project ID 取得
# 2. .env に追加:
echo 'BROWSER_BACKEND=browserbase' >> ai_prompt_generator_site/.env
echo 'BROWSERBASE_API_KEY=bb_xxxxx' >> ai_prompt_generator_site/.env
echo 'BROWSERBASE_PROJECT_ID=prj_xxxxx' >> ai_prompt_generator_site/.env
# 3. サーバ再起動
# 4. /api/chatgpt-setup や /api/grok-setup を呼ぶ → レスポンスの liveView URL を Mac のブラウザで開く
# 5. クラウドブラウザ上で ChatGPT/Grok/Instagram にログイン
# 6. Browserbase Persistent Context が自動でログイン状態を保存（.browserbase_state.json に context id 永続化）
# 7. 以降のセッションは context を再利用してログイン不要
```

無料プランは月60分・1並列が目安。動画1本 5-8分なので個人テスト用途には十分。本格運用は Hobby プラン $39/月推奨。

## ベストプラクティス参照

`/Users/ib/自動化設定/claude-code-best-practice/` に GitHub Trending #1 の Claude Code Best Practice 集を clone 済（独立配置）。subagents / skills / hooks / MCP / settings 等のパターン参照に使う。

## 次の検討事項（未実装）

- 動画後処理の BGM 付与・テロップ焼込（`/api/postprocess` の追加 action）
- ガードレール検出時の自動リトライ（プロンプト soften → 再送）
- Instagram/TikTok 自動投稿（Playwright ブラウザ自動操作で API 不要）
- 複数アカウント切替（BAN リスク分散）
- トレンド分析（公開ページのスクレイピング）
