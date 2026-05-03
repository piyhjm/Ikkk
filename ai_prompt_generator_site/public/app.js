/* ===== 選択肢データ（引き継ぎ書 §9-13 を反映） ===== */

const SITUATIONS = [
  '生活感のある日本の女性の部屋',
  '汚い生活感のある女性の部屋',
  '日本の小さな室内廊下または浴室前',
  '洗面台の前',
  '車の運転席',
  '大型トラックの運転席、汗ばむ午後',
  'ピンク色のラパンの前',
  '昼間のコンビニ前',
  '夜のコンビニ前',
  'ファミリーマートの前',
  'ローソンの前',
  'ドン・キホーテの前',
  'AEONの前',
  '快活CLUBの前',
  'ゲームセンター',
  '工事現場',
  '病院内のベンチ',
  '競馬場',
  'カラオケルーム',
  '駅のホーム',
  '駐車場',
  '飲食店の店内',
  'サウナ施設の休憩スペース',
  '夜の街中',
  'パチンコ屋の事務所',
  'メイド喫茶',
  '競馬場の観客席',
  'ファミリーマート駐車場',
  'ローソン店舗前',
  'ドン・キホーテ駐車場',
  '快活CLUB店舗前',
  'AEON店舗前',
  '病院の待合スペース',
  '生活感のある女部屋',
  '昼間の工事現場',
  '昼間の洗面台',
  '小さな室内廊下',
  '浴室前の鏡',
  '大型車両が見える工事現場',
  'パチンコ屋のバックヤード',
  '事務作業をしている人がいる事務所',
  '駅前の歩道',
  '夜のコンビニ駐車場',
  '日本の住宅街',
  '車内の助手席',
  '軽自動車の前',
  'ゲームセンターの筐体前',
  'カラオケのソファ席',
];

const POSES = [
  '自然に立っている',
  '中腰',
  '椅子に座っている',
  'ベンチに座っている',
  '足を組んで座っている',
  'あぐらをかいて座っている',
  '片手を上げている',
  '両手でピース',
  '片手でピース',
  'スマホを持って自撮り',
  '鏡越しに自撮り',
  'ハンドル越しに自撮り',
  '馬券を持っている',
  'ファスナーを持っている',
  '片手に商品を持っている',
  '横を向いている',
  'カメラ目線で立っている',
  '少し前かがみ',
  '振り向き',
  'しゃがみ気味',
  'ソファに座っている',
  '事務椅子に座っている',
];

const MOTIONS_FOR_IMAGE = [
  '動きなし（静止）',
  '少し体重を片足にかける',
  '髪を軽くかき上げる',
  '振り向きかけ',
  '一歩踏み出す瞬間',
  '商品を見つめる動作',
  'スマホ画面を見ている動作',
  'カバンを持ち直す動作',
];

const EXPRESSIONS = [
  '自然な笑顔',
  '無表情気味',
  '少し照れている',
  '楽しそうな笑顔',
  'カメラ目線',
  'ベロを少し出す',
  'ベロを出す',
  'ベロを横に出す',
  '軽く笑う',
  '何気ない表情',
  '自然体',
  '少しふざけた表情',
];

const CLOTHES = [
  '元画像の服装を維持',
  '黒のタイトなニット',
  '白のTシャツ',
  '白のタイトなTシャツ',
  'グレーのスウェット',
  'ヨレヨレのグレーのスウェット',
  '黒のタンクトップ',
  'ピンクのタイトなTシャツ',
  'カジュアルな私服',
  'ラフな部屋着',
  'デニムの短パン',
  'デニムの短いスカート',
  '白のミニスカート',
  '室内着',
  '仕事中っぽい服装',
  '元画像に近い自然な服装',
];

const CAMERA_ANGLES = [
  '近距離セルフィー',
  '10cmくらいの超近距離',
  '15cmくらいの近距離',
  '他撮り風',
  '鏡越し自撮り',
  'ハンドル越し',
  '目線の高さ',
  '少しローアングル',
  '少し手ブレあり',
  'スマホ写真風',
  '縦向きスマホ写真',
  '何気ない一瞬を撮影した構図',
];

const CAMERA_DISTANCES = [
  'バストアップ',
  '上半身',
  '全身',
  '顔のアップ',
  '腰から上',
  '膝から上',
];

const LIGHTINGS = [
  '自然光',
  '室内の蛍光灯',
  '夕方のオレンジ光',
  '夜のコンビニ照明',
  '車内の薄暗さ',
  '朝の柔らかい光',
  '雨の日の曇天',
  '蛍光灯と自然光の混在',
];

const FINISHES = [
  'スマホで撮ったような自然な質感',
  '少し手ブレ感のある未加工写真',
  '何気ない一瞬の写真',
  '古いiPhoneで撮ったような色味',
  'やや粗めのスマホ画質',
];

const FOCUS_POINTS = [
  '実写感最優先',
  '元画像の人物の印象維持',
  'リアルな肌感',
  '自然な背景',
  '不自然なAI感を避ける',
];

/* ===== 動画タブ用 ===== */

const VIDEO_MOTIONS = [
  '少し首を傾げる',
  '軽くまばたき',
  '小さく微笑む',
  '少し視線を動かす',
  '髪を軽くかき上げる',
  'カメラに向かって笑う',
  '振り向く',
  'スマホを持ち直す',
  '一歩踏み出す',
  '頷く',
  '軽く手を振る',
];

const FACE_CHANGES = [
  '無表情→微笑み',
  '微笑み→自然な笑顔',
  '視線を逸らしてから戻す',
  '軽くまばたきだけ',
  '少し口を開ける',
  '舌を軽く出す',
  '変化なし（自然体）',
];

const HAIR_MOTIONS = [
  '揺れなし',
  'ほんの少し揺れる',
  '風で軽く流れる',
  '前髪が少し動く',
];

const CLOTH_MOTIONS = [
  '揺れなし',
  '袖が少し揺れる',
  '裾が軽く揺れる',
  '体の動きに合わせて自然に',
];

const CAMERA_MOTIONS = [
  'カメラ静止',
  '微細な手ブレのみ',
  'ゆっくりズームイン',
  'ゆっくりズームアウト',
  '少しパン',
  '近づきながら手ブレ',
];

const SHAKE_LEVELS = [
  'ほぼなし',
  '微細な手ブレ（推奨）',
  '少し強めの手ブレ',
];

const MOTION_INTENSITY = [
  '弱め（ほぼ静止）',
  '中（自然な微動）',
  '強め（はっきり動く）',
];

const VIBES = [
  '何気ない日常の一瞬',
  '生活感のあるリアル',
  '少しけだるい雰囲気',
  '楽しそうな雰囲気',
  '静かな夜の雰囲気',
  '昼下がりの空気感',
];

const REALISM = [
  '実写と見分けがつかないレベル',
  'スマホ動画レベル',
  '少しレトロなホームビデオ風',
];

const GAZES = [
  'カメラ目線',
  '視線を外す',
  '一度逸らしてから戻す',
  '正面遠くを見る',
  '横を見る',
];

const VIDEO_DURATIONS = [
  '6秒',
  '8秒',
  '12秒',
];

/* ===== 画像タブの選択項目定義 ===== */

const IMAGE_FIELDS = [
  { key: 'situation',     label: 'シチュエーション', options: SITUATIONS },
  { key: 'pose',          label: 'ポーズ',           options: POSES },
  { key: 'motion',        label: '動き',             options: MOTIONS_FOR_IMAGE },
  { key: 'expression',    label: '表情',             options: EXPRESSIONS },
  { key: 'clothes',       label: '服装',             options: CLOTHES },
  { key: 'cameraAngle',   label: 'カメラアングル',   options: CAMERA_ANGLES },
  { key: 'cameraDistance', label: 'カメラ距離',      options: CAMERA_DISTANCES },
  { key: 'lighting',      label: 'ライティング',     options: LIGHTINGS },
  { key: 'finish',        label: '仕上がり',         options: FINISHES },
  { key: 'focus',         label: '重視したい点',     options: FOCUS_POINTS },
];

/* ===== 動画タブの選択項目定義 ===== */

const VIDEO_FIELDS = [
  { key: 'motion',       label: '動き',         options: VIDEO_MOTIONS },
  { key: 'faceChange',   label: '表情変化',     options: FACE_CHANGES },
  { key: 'hairMotion',   label: '髪の動き',     options: HAIR_MOTIONS },
  { key: 'clothMotion',  label: '服の動き',     options: CLOTH_MOTIONS },
  { key: 'cameraMotion', label: 'カメラ動き',   options: CAMERA_MOTIONS },
  { key: 'shake',        label: 'ブレ感',       options: SHAKE_LEVELS },
  { key: 'intensity',    label: '動きの強さ',   options: MOTION_INTENSITY },
  { key: 'vibe',         label: '雰囲気',       options: VIBES },
  { key: 'realism',      label: 'リアルさ',     options: REALISM },
  { key: 'gaze',         label: '視線',         options: GAZES },
  { key: 'duration',     label: '動画の長さ（プロンプト記述用）', options: VIDEO_DURATIONS },
];

/* ===== ユーティリティ ===== */

function $(id) { return document.getElementById(id); }

function buildSelectors(rootId, fields) {
  const root = $(rootId);
  root.innerHTML = '';
  for (const field of fields) {
    const wrap = document.createElement('label');
    const span = document.createElement('span');
    span.textContent = field.label;
    const sel = document.createElement('select');
    sel.id = `${rootId}-${field.key}`;
    sel.dataset.key = field.key;
    const blank = document.createElement('option');
    blank.value = '';
    blank.textContent = '（指定なし）';
    sel.appendChild(blank);
    for (const opt of field.options) {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = opt;
      sel.appendChild(o);
    }
    wrap.appendChild(span);
    wrap.appendChild(sel);
    root.appendChild(wrap);
  }
}

function readSelectors(rootId, fields) {
  const out = {};
  for (const field of fields) {
    const el = document.getElementById(`${rootId}-${field.key}`);
    out[field.key] = el ? el.value : '';
  }
  return out;
}

function setStatus(elId, text, kind) {
  const el = $(elId);
  el.textContent = text || '';
  el.className = 'status' + (kind ? ` ${kind}` : '');
}

/* ===== プロンプト生成 ===== */

function buildImagePrompt(values, extra, sizeLabel) {
  const v = (k) => values[k] || '指定なし';
  return `アップロード画像の人物を参考にして、人物の顔立ち・髪型・体型・全体の雰囲気をできるだけ自然に保ちながら再生成してください。

【シチュエーション】
${v('situation')}

【ポーズ】
${v('pose')}

【動き】
${v('motion')}

【表情】
${v('expression')}

【服装】
${v('clothes')}

【カメラアングル】
${v('cameraAngle')}

【カメラ距離】
${v('cameraDistance')}

【ライティング】
${v('lighting')}

【画像サイズ】
${sizeLabel}

【仕上がり】
${v('finish')}。実写と見分けがつかないほどフォトリアルで、スマホで撮ったような自然な質感。過度な美化やAIっぽさを避け、手ブレや未加工感を少し残す。

【重視したい点】
${v('focus')}

【重要条件】
・アップロード画像の人物の印象を自然に維持する
・顔、髪型、体型、雰囲気を大きく変えすぎない
・背景は選択したシチュエーションに自然に合うようにする
・光の当たり方と影を自然に合わせる
・スマホで撮ったような自然なリアル感を出す
・作り込みすぎず、何気ない一瞬のような写真にする
・手や指や顔の崩れを避ける
・不自然なAI感、過剰な美肌、プラスチックのような肌感を避ける

【追加条件】
${extra || '（特になし）'}

【ネガティブ要素】
アニメ風、イラスト風、3DCG感、過度な加工、顔の崩れ、手の破綻、指の本数ミス、不自然な歯、不自然な目、不自然な影、背景の違和感、極端なポーズ、過剰な美肌、人工的すぎる質感、低画質、ぼやけすぎ`;
}

function buildVideoPrompt(values, extra) {
  const v = (k) => values[k] || '指定なし';
  return `この画像を元に、人物が自然に少し動くリアルな短い動画を作成してください。

【動画の長さ】
${v('duration')}

【人物の動き】
${v('motion')}

【表情変化】
${v('faceChange')}

【視線】
${v('gaze')}

【髪の動き】
${v('hairMotion')}

【服の動き】
${v('clothMotion')}

【カメラ動き】
${v('cameraMotion')}

【ブレ感】
${v('shake')}

【動きの強さ】
${v('intensity')}

【雰囲気】
${v('vibe')}

【リアルさ】
${v('realism')}

【重要条件】
・元画像の人物の顔立ち、髪型、体型、服装、雰囲気を自然に維持する
・動きは短く自然にし、不自然に大きく動かしすぎない
・スマホで撮影したようなリアルな短尺動画の質感にする
・顔の崩れ、手の破綻、背景の不自然な変形を避ける
・まばたき、表情変化、髪や服の揺れは控えめで自然にする
・背景は大きく変形させず、元画像の雰囲気を保つ
・作り込みすぎず、何気ない一瞬の動画のように見せる
・実写感を最優先する

【追加条件】
${extra || '（特になし）'}

【避けたいこと】
顔の崩れ、不自然な手の動き、不自然な口の動き、過剰な揺れ、背景の歪み、アニメ風、CG風、強すぎる表情変化、不自然なカメラワーク`;
}

/* ===== 共通：画像プレビュー ===== */

function bindImagePreview(inputId, imgId) {
  $(inputId).addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    const img = $(imgId);
    if (!file) { img.removeAttribute('src'); return; }
    const reader = new FileReader();
    reader.onload = (ev) => { img.src = ev.target.result; };
    reader.readAsDataURL(file);
  });
}

/* ===== 画像タブ：生成 ===== */

let lastGeneratedImageBlob = null;
let lastGeneratedImageDataUrl = null;

async function generateImage() {
  const fileInput = $('image-file');
  const file = fileInput.files && fileInput.files[0];
  const prompt = $('image-prompt').value.trim();
  if (!prompt) {
    setStatus('image-status', 'プロンプトを生成してください。', 'ng');
    return;
  }
  const size = $('image-size').value;
  const quality = $('image-quality').value;

  setStatus('image-status', '画像を生成中...（数十秒〜2分程度）', 'busy');
  $('image-generate').disabled = true;
  $('image-download').disabled = true;
  $('image-send-to-video').disabled = true;

  try {
    const form = new FormData();
    if (file) form.append('image', file);
    form.append('prompt', prompt);
    form.append('size', size);
    form.append('quality', quality);

    const res = await fetch('/api/generate-image', { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus('image-status', `エラー：${data.error || res.statusText}`, 'ng');
      return;
    }

    const dataUrl = data.dataUrl || data.url;
    if (!dataUrl) {
      setStatus('image-status', '画像データが返りませんでした。', 'ng');
      return;
    }
    $('image-result').src = dataUrl;
    lastGeneratedImageDataUrl = dataUrl;

    if (data.dataUrl) {
      const bytes = atob(data.dataUrl.split(',')[1]);
      const arr = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
      lastGeneratedImageBlob = new Blob([arr], { type: 'image/png' });
    } else {
      const r = await fetch(dataUrl);
      lastGeneratedImageBlob = await r.blob();
    }

    setStatus('image-status', '生成完了。', 'ok');
    $('image-download').disabled = false;
    $('image-send-to-video').disabled = false;
  } catch (err) {
    setStatus('image-status', `通信エラー：${err.message || err}`, 'ng');
  } finally {
    $('image-generate').disabled = false;
  }
}

function downloadImage() {
  if (!lastGeneratedImageBlob) return;
  const url = URL.createObjectURL(lastGeneratedImageBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `generated-${Date.now()}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sendImageToVideoTab() {
  if (!lastGeneratedImageBlob) return;
  const file = new File([lastGeneratedImageBlob], `from-image-tab-${Date.now()}.png`, { type: 'image/png' });
  const dt = new DataTransfer();
  dt.items.add(file);
  $('video-file').files = dt.files;
  $('video-file').dispatchEvent(new Event('change'));
  switchTab('video');
}

/* ===== 動画タブ：生成 + polling ===== */

let lastVideoUrl = null;
let videoPollTimer = null;

async function generateVideo() {
  const file = $('video-file').files && $('video-file').files[0];
  if (!file) {
    setStatus('video-status', '元になる画像をアップロードしてください。', 'ng');
    return;
  }
  const prompt = $('video-prompt').value.trim();
  if (!prompt) {
    setStatus('video-status', 'プロンプトを生成してください。', 'ng');
    return;
  }
  const duration = $('video-duration').value;
  const aspect = $('video-aspect').value;
  const resolution = $('video-resolution').value;

  setStatus('video-status', '動画ジョブを送信中...', 'busy');
  $('video-generate').disabled = true;
  $('video-download').classList.add('disabled');
  $('video-result').removeAttribute('src');
  lastVideoUrl = null;

  try {
    const form = new FormData();
    form.append('image', file);
    form.append('prompt', prompt);
    form.append('duration', duration);
    form.append('aspect_ratio', aspect);
    form.append('resolution', resolution);

    const res = await fetch('/api/generate-video', { method: 'POST', body: form });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setStatus('video-status', `エラー：${data.error || res.statusText}`, 'ng');
      $('video-generate').disabled = false;
      return;
    }
    const requestId = data.requestId;
    setStatus('video-status', `生成中... (request_id: ${requestId})`, 'busy');
    pollVideoStatus(requestId);
  } catch (err) {
    setStatus('video-status', `通信エラー：${err.message || err}`, 'ng');
    $('video-generate').disabled = false;
  }
}

function pollVideoStatus(requestId) {
  if (videoPollTimer) clearInterval(videoPollTimer);
  let count = 0;
  const maxCount = 120; // 5sec * 120 = 10分
  videoPollTimer = setInterval(async () => {
    count++;
    try {
      const res = await fetch(`/api/video-status/${encodeURIComponent(requestId)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus('video-status', `ステータス取得失敗：${data.error || res.statusText}`, 'ng');
        clearInterval(videoPollTimer);
        $('video-generate').disabled = false;
        return;
      }
      const status = data.status;
      const progress = typeof data.progress === 'number' ? ` (${data.progress}%)` : '';
      setStatus('video-status', `生成中: ${status}${progress}`, 'busy');

      if (status === 'done' && data.videoUrl) {
        clearInterval(videoPollTimer);
        $('video-result').src = data.videoUrl;
        lastVideoUrl = data.videoUrl;
        const dl = $('video-download');
        dl.href = data.videoUrl;
        dl.classList.remove('disabled');
        setStatus('video-status', '動画生成完了。', 'ok');
        $('video-generate').disabled = false;
      } else if (status === 'failed' || status === 'expired') {
        clearInterval(videoPollTimer);
        setStatus('video-status', `生成失敗: ${status}`, 'ng');
        $('video-generate').disabled = false;
      }
    } catch (err) {
      setStatus('video-status', `通信エラー：${err.message || err}`, 'ng');
    }
    if (count >= maxCount) {
      clearInterval(videoPollTimer);
      setStatus('video-status', 'タイムアウト。xAI Console で確認してください。', 'ng');
      $('video-generate').disabled = false;
    }
  }, 5000);
}

/* ===== タブ切替 ===== */

function switchTab(name) {
  for (const t of document.querySelectorAll('.tab')) {
    t.classList.toggle('active', t.dataset.tab === name);
  }
  for (const p of document.querySelectorAll('.tab-panel')) {
    p.classList.toggle('active', p.id === `tab-${name}`);
  }
}

/* ===== 初期化 ===== */

async function checkHealth() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    const parts = [];
    parts.push(data.openaiKey ? '✅ OpenAIキーOK' : '⚠️ OpenAIキー未設定');
    parts.push(data.xaiKey ? '✅ xAIキーOK' : '⚠️ xAIキー未設定');
    parts.push(`画像:${data.imageModel}`);
    parts.push(`動画:${data.videoModel}`);
    const el = $('health-status');
    el.textContent = parts.join(' / ');
    el.className = 'health-status ' + (data.openaiKey ? 'ok' : 'ng');
  } catch (err) {
    const el = $('health-status');
    el.textContent = `サーバ確認失敗：${err.message}`;
    el.className = 'health-status ng';
  }
}

function init() {
  buildSelectors('image-selectors', IMAGE_FIELDS);
  buildSelectors('video-selectors', VIDEO_FIELDS);

  bindImagePreview('image-file', 'image-preview');
  bindImagePreview('video-file', 'video-preview');

  for (const t of document.querySelectorAll('.tab')) {
    t.addEventListener('click', () => switchTab(t.dataset.tab));
  }

  $('image-build').addEventListener('click', () => {
    const values = readSelectors('image-selectors', IMAGE_FIELDS);
    const sizeLabel = $('image-size').value;
    $('image-prompt').value = buildImagePrompt(values, $('image-extra').value.trim(), sizeLabel);
    setStatus('image-status', 'プロンプトを生成しました。', 'ok');
  });
  $('image-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('image-prompt').value);
      setStatus('image-status', 'コピーしました。', 'ok');
    } catch { setStatus('image-status', 'コピー失敗。', 'ng'); }
  });
  $('image-reset').addEventListener('click', () => {
    buildSelectors('image-selectors', IMAGE_FIELDS);
    $('image-extra').value = '';
    $('image-prompt').value = '';
    $('image-file').value = '';
    $('image-preview').removeAttribute('src');
    $('image-result').removeAttribute('src');
    lastGeneratedImageBlob = null;
    lastGeneratedImageDataUrl = null;
    $('image-download').disabled = true;
    $('image-send-to-video').disabled = true;
    setStatus('image-status', '');
  });
  $('image-generate').addEventListener('click', generateImage);
  $('image-download').addEventListener('click', downloadImage);
  $('image-send-to-video').addEventListener('click', sendImageToVideoTab);

  $('video-build').addEventListener('click', () => {
    const values = readSelectors('video-selectors', VIDEO_FIELDS);
    $('video-prompt').value = buildVideoPrompt(values, $('video-extra').value.trim());
    setStatus('video-status', 'プロンプトを生成しました。', 'ok');
  });
  $('video-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('video-prompt').value);
      setStatus('video-status', 'コピーしました。', 'ok');
    } catch { setStatus('video-status', 'コピー失敗。', 'ng'); }
  });
  $('video-reset').addEventListener('click', () => {
    buildSelectors('video-selectors', VIDEO_FIELDS);
    $('video-extra').value = '';
    $('video-prompt').value = '';
    $('video-file').value = '';
    $('video-preview').removeAttribute('src');
    $('video-result').removeAttribute('src');
    lastVideoUrl = null;
    $('video-download').classList.add('disabled');
    $('video-download').removeAttribute('href');
    if (videoPollTimer) clearInterval(videoPollTimer);
    setStatus('video-status', '');
  });
  $('video-generate').addEventListener('click', generateVideo);

  checkHealth();
}

document.addEventListener('DOMContentLoaded', init);
