# AI画像 + Grok動画 ジェネレーター

参考画像をアップロード → 日本語プルダウンで条件指定 → **ChatGPT(Web/Plus)をブラウザ自動操作で画像生成** → **xAI / Grok API で動画化** までを行うローカルWebアプリです。

> ⚠️ **重要 — OpenAI 利用規約上、ChatGPT の自動操作は禁止行為**にあたります。BAN リスクを承知のうえで使ってください。回避保証はありません。
> 課金リスクを取れる場合は、`OPENAI_API_KEY` を入れて従来の `/api/generate-image`（OpenAI Images API 直接呼び出し）に切り替えるほうが安全です。

---

## 1. セットアップ（Mac前提）

### 1-1. Node.js を準備（18 以上）

```bash
node -v   # v18 以上であればOK
```

不足していれば [https://nodejs.org/](https://nodejs.org/) からインストールしてください。

### 1-2. 依存をインストール

```bash
cd "/Users/ib/リール自動作成/ai_prompt_generator_site"
npm install
```

> 初回は Playwright が **Chromium（約170MB）を自動ダウンロード** します（postinstall）。3〜5分かかります。

### 1-3. `.env` を作成して APIキーを入れる

```bash
cp .env.example .env
open .env
```

開いたら、以下を **正しいキー** に置き換えてください。

```env
# OpenAI APIキー（任意）— 「ChatGPT自動化フロー」では使いません。
# OpenAI Images API直叩き(/api/generate-image)を使う場合のみ必要。
OPENAI_API_KEY=sk-...

# xAI APIキー（必須）— 動画生成に使います。https://console.x.ai/ で発行
XAI_API_KEY=xai-...

PORT=3000
OPENAI_IMAGE_MODEL=gpt-image-1
XAI_VIDEO_MODEL=grok-imagine-video
```

> ⚠️ **以前にチャットへ貼ったAPIキーは必ず Revoke して新しいキーを作り直してください。**
> 新しいキーは Claude にも他人にも貼らず、`.env` だけに保存します。

### 1-4. 起動

```bash
npm start
```

ブラウザで `http://localhost:3000` を開く（このサーバ自身の UI）。  
または、上位ディレクトリの `chatgpt_grok_prompt_maker.html` をブラウザで直接開いても、サーバURL `http://localhost:3000` を入力すれば連携します。

### 1-5. ChatGPT 自動化の初回ログイン

1. `chatgpt_grok_prompt_maker.html` を開く
2. 上部「⚙️ バックエンド設定」カードの **「ChatGPT初回ログイン用ブラウザを開く」** をクリック
3. Mac 上に **専用 Chromium ウィンドウ** が起動 → chatgpt.com が開く
4. **そこで通常通り ChatGPT にログイン**（Google ログイン等可）
5. ログイン完了したらウィンドウは閉じずそのまま放置（最小化はOK）
6. HTML 上部「ChatGPT自動化ステータス」が `✅ 起動中・ログイン済み` になればOK

セッションは `ai_prompt_generator_site/.chatgpt_profile/` に保存されるので、サーバを再起動しても**ログインは保持**されます。

開発中は変更検知付きで起動できます:

```bash
npm run dev
```

---

## 2. APIキーの取得

### 2-1. OpenAI

1. [https://platform.openai.com/](https://platform.openai.com/) にログイン
2. 左メニュー → **API keys** → **Create new secret key**
3. 表示された `sk-...` を **その場で `.env` に貼る**（再表示できません）
4. **Billing** → クレジット購入（最低 $5 程度）
5. 自動チャージはオフ推奨

参考料金（1枚あたり、`gpt-image-1`）:

| Quality | 料金目安 |
| --- | --- |
| low | 約 $0.011 |
| medium | 約 $0.042 |
| high | 約 $0.167 |

### 2-2. xAI (Grok)

1. [https://console.x.ai/](https://console.x.ai/) にログイン
2. **API Keys** → **Create API Key**
3. 表示された `xai-...` を `.env` に貼る
4. **Billing** で支払いを設定

> モデル名 `grok-imagine-video` とエンドポイント `https://api.x.ai/v1/videos/generations` は 2026-05 時点の公式仕様（image-to-video, JSON入力, 非同期 polling, `Authorization: Bearer`）に合わせています。
> 公式ドキュメントが更新された場合は `.env` の `XAI_VIDEO_MODEL` を変更し、必要に応じて `server.js` 内のリクエストフィールドを調整してください。

参考料金（公式値は xAI Console で必ず確認）:

- 約 $0.07 / 秒 → 8秒 約 $0.56 / 本

---

## 3. 使い方

### タブ1：画像生成（ChatGPT用）

1. 参考画像をアップロード
2. シチュエーション・ポーズ・表情・服装などを日本語プルダウンで選択
3. **「プロンプト生成」** ボタンでテンプレ整形
4. （必要なら）プロンプトを手動で微調整
5. **「画像を生成する」** ボタンで OpenAI Images API に送信
6. 生成画像が表示されたら **「画像を保存」** または **「動画タブへ送る」**

### タブ2：動画化（Grok用）

1. 完成画像をアップロード（画像タブから自動転送も可）
2. 動き・表情変化・カメラ動きなどを日本語プルダウンで選択
3. **「プロンプト生成」**
4. **「動画を生成する」** で Grok 動画 API にジョブ送信
5. 自動 polling でステータスを監視（数分〜10分）
6. 完了すると動画プレビュー＋ **「動画を保存」** リンクが有効化

---

## 4. APIエンドポイント

| Method | Path | 概要 |
| --- | --- | --- |
| GET | `/api/health` | サーバ・キー・モデル設定・Playwright可否確認 |
| POST | `/api/chatgpt-setup` | 自動化用ブラウザを起動（初回ログイン用） |
| GET | `/api/chatgpt-status` | 起動状態・ログイン状態を返す |
| POST | `/api/chatgpt-generate` | **ChatGPT自動操作で画像生成**（推奨フロー） |
| POST | `/api/generate-image` | OpenAI Images API 直叩き（要 OPENAI_API_KEY） |
| POST | `/api/generate-video` | Grok 動画ジョブ送信（multipart） |
| GET | `/api/video-status/:requestId` | Grok 動画ジョブ状態取得 |

---

## 5. セキュリティと安全運用

- APIキーは **必ず `.env` のみ** に保存（コードに直書き禁止）
- `.env` は `.gitignore` 済み
- ファイルサイズ上限 15MB（`server.js` の `multer` 設定）
- `express-rate-limit` で 1IP あたりの 1分・1日上限
- 公開運用するなら必ず追加で:
  - ベーシック認証 / OAuth ログイン
  - HTTPS 化
  - 1日あたり生成費用の上限ロジック

> 公開サーバ（VPS / Render / Railway / Cloud Run / Xserver VPS など）に上げる場合は、`/api/generate-*` エンドポイントを必ず認証で保護してください。  
> 共有レンタルサーバ（Node.js が動かない通常Xserver等）はこのアプリには非対応です。

---

## 6. トラブルシュート

### `OPENAI_API_KEY が設定されていません`

`.env` が無い、または `npm start` 前に作っていません。`cp .env.example .env` してキーを入れて再起動してください。

### 動画が `failed` / `expired`

- xAI 側の単価上限・残高に達した可能性
- プロンプトがコンテンツポリシーに抵触した可能性
- xAI Console (`https://console.x.ai/`) で詳細確認

### モデル名が古い / 404 が返る

xAI の公式ドキュメントを確認し、`.env` の `XAI_VIDEO_MODEL` を最新モデル名に変更してください。

---

## 7. ファイル構成

```
ai_prompt_generator_site/
├── package.json
├── server.js
├── .env.example
├── .gitignore
├── README.md
└── public/
    ├── index.html
    ├── style.css
    └── app.js
```
