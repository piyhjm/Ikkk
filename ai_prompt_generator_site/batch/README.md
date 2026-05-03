# バッチ実行ガイド

## 概要

`batch/jobs.csv` に複数ジョブを書き、`run_batch.js` がサーバ API (`http://localhost:3001`) を順次叩いて画像/動画を量産する。

## 前提

サーバが起動していること。

```bash
cd /Users/ib/リール自動作成/ai_prompt_generator_site
npm start
```

ChatGPT/Grok 専用ブラウザにログイン済みであること（HTML 上のセットアップボタンから一度実行済み）。

## 手動実行

```bash
cd /Users/ib/リール自動作成/ai_prompt_generator_site
node batch/run_batch.js batch/jobs.csv
```

CSV パスを省略すると `batch/jobs.csv` がデフォルト。

## CSV フォーマット

```csv
type,prompt,image_prompt,video_prompt,ref_image
both,,夜のコンビニ前のリアル写真,自然に少し動かす,/Users/ib/Desktop/sample.png
image,くつろぐ部屋の写真,,,/Users/ib/Desktop/ref.png
video,,,自然に立って少し揺れる,/Users/ib/Desktop/done.png
```

| カラム | 説明 |
|---|---|
| `type` | `image` / `video` / `both` |
| `prompt` | `image_prompt`/`video_prompt` が空のときに使われる共通プロンプト |
| `image_prompt` | ChatGPT 用画像プロンプト |
| `video_prompt` | Grok 用動画プロンプト |
| `ref_image` | 元画像の絶対パス。`type=video` は必須。`type=both` は省略可（画像生成結果が動画の元画像になる） |

`#` で始まる行はコメント。

## ログ

実行ごとに `batch/log/run-YYYY-MM-DDTHH-mm-ss.json` に集計ログ（成功/失敗、historyId 等）。

## 深夜自動実行（launchd）

`com.user.reel-batch.plist` をユーザー LaunchAgent に配置すると、毎晩 02:00 に自動実行される。

### セットアップ手順

```bash
# 1. plist を ~/Library/LaunchAgents/ にコピー
cp /Users/ib/リール自動作成/ai_prompt_generator_site/batch/com.user.reel-batch.plist ~/Library/LaunchAgents/

# 2. 読み込み
launchctl load ~/Library/LaunchAgents/com.user.reel-batch.plist

# 3. 確認
launchctl list | grep reel
```

### 注意

- **サーバが起動していないと API が叩けない**。launchd で動かすなら、サーバも常駐させる必要がある。
  - 別の plist でサーバ自体を起動させるか、PM2 等を使うのが本格的。
  - 簡易対応: 寝る前に手動で `npm start` してから寝る運用でも可。
- 専用ブラウザ（ChatGPT/Grok）も起動済みのままにしておく必要がある。
- 02:00 に消化したい数だけ `batch/jobs.csv` に行を入れておく。

### アンロード（やめるとき）

```bash
launchctl unload ~/Library/LaunchAgents/com.user.reel-batch.plist
rm ~/Library/LaunchAgents/com.user.reel-batch.plist
```

### スケジュール変更

`com.user.reel-batch.plist` の `<key>Hour</key>` `<key>Minute</key>` を編集後、unload → load。

## 動作テスト（dry run 風）

`jobs.csv` に 1 行だけ書いて実行、ログを確認。

```bash
echo 'type,prompt,ref_image
image,テスト用シンプルプロンプト,/Users/ib/Desktop/test.png' > batch/jobs.csv
node batch/run_batch.js
cat batch/log/run-*.json | tail -1
```
