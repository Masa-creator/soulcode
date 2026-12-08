// LINE Messaging API Webhook 受け口（Phase 2）
// 役割：署名検証＋イベント記録に加え、公式の応答メッセージの再現返信を行う。
//   - キーワード応答（完全一致）：無料診断／疲れの正体／診断、九星、算命学
//   - 一律応答：キーワードに一致しないテキストメッセージへの定型返信
//   - あいさつ：follow イベントへの返信（環境変数 LINE_BOT_GREETING=on の時だけ有効。
//     公式あいさつを切る直前まで有効化しない＝Phase 2の最終段で切り替える）
// 文面は 2026-12-08 に LINE Official Account Manager の実物から読み取った現行文の再現。
// ただし無料診断の文面は、読み取り文と実際に発火する文面が異なっていたため、
// 2026-12-09 の実機テストで実際に届いた文面を正として差し替えた。
// [友だちの表示名] はプロフィールAPIで取得した表示名に差し替える（公式の差し込みと同じ挙動）。
// 環境変数：LINE_CHANNEL_SECRET（署名検証）、LINE_CHANNEL_ACCESS_TOKEN（返信API用）
// 2026-12-09：表示中の長期トークンが401で通らなかったため再発行したものを使用。
// Webhook URL：https://soulcode-omega.vercel.app/api/line-webhook
import crypto from "node:crypto";

export const config = {
  api: { bodyParser: false },
};

const REPLY_API_URL = "https://api.line.me/v2/bot/message/reply";
const PROFILE_API_URL = "https://api.line.me/v2/bot/profile/";

// ---- 現行文の再現（2026-12-08 実物読み取り） ----

function greetingText(displayName) {
  const head = displayName ? `${displayName}さん、はじめまして！` : "はじめまして！";
  return `${head}
宿命の調律師・まさです。友だち追加ありがとうございます。

まず受け取ってほしいのが、無料診断「疲れの正体」です。
名前と生年月日を入れるだけで、あなたの「疲れ方のクセ」と、頑張り方がズレているポイントが見えてきます。

受け取り方は、下のメニューの「無料診断」をタップ。
このトークに「無料診断」と送ってもらっても大丈夫です。

診断のあとで使える特典「人生の現在地チェックリスト」も、メニューに用意しています。`;
}

function diagnosisText(displayName) {
  const name = displayName || "あなた";
  return `無料診断「疲れの正体」はこちらから受け取れます。
▼ SOUL CODE｜宿命の調律
魂の設計図を読み解く精密鑑定
https://soulcode-omega.vercel.app/?openExternalBrowser=1
名前・生年月日・お悩みを入力するだけで、${name}さん専用の設計図が届きます。
結果を見て「もっと深く知りたい」と思ったら、メニューの「精密鑑定」も見てみてください。`;
}

const KYUSEI_TEXT = `九星気学の鑑定を受けてくださり、ありがとうございます。
お届けした結果は、購入されたページでいつでも見返せます。

このLINEでは、あなたの数字から読み解く無料診断「疲れの正体」も受けられます。気になる方は「無料診断」と送ってください。

もっと深く知りたい方へ。人間関係の消耗の原因と整え方を、書面で詳しく読み解く精密鑑定もご用意しています。
精密鑑定①（単発・簡易 ¥9,800）: https://mosh.jp/services/346293`;

const SANMEI_TEXT = `算命学の鑑定を受けてくださり、ありがとうございます。
お届けした結果は、購入されたページでいつでも見返せます。

このLINEでは、あなたの数字から読み解く無料診断「疲れの正体」も受けられます。気になる方は「無料診断」と送ってください。

もっと深く知りたい方へ。人間関係の消耗の原因と整え方を、書面で詳しく読み解く精密鑑定もご用意しています。
精密鑑定①（単発・簡易 ¥9,800）: https://mosh.jp/services/346293`;

const DEFAULT_TEXT = `ご連絡ありがとうございます。担当者が確認いたしますので、少々お待ちください。
ご用件を具体的に送っていただけると、助かります。

なお、無料診断「疲れの正体」をご希望の方は、恐れ入りますが「無料診断」と送ってください。`;

// キーワード（完全一致）→ 返信の種類
const KEYWORD_KIND = new Map([
  ["無料診断", "diagnosis"],
  ["疲れの正体", "diagnosis"],
  ["診断", "diagnosis"],
  ["九星", "kyusei"],
  ["算命学", "sanmei"],
]);

// ---- 署名検証（Phase 1から不変） ----

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function verifySignature(secret, rawBody, signature) {
  if (!signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "base64");
  if (received.length !== expected.length) return false;
  return crypto.timingSafeEqual(received, expected);
}

// ---- LINE API ----

async function fetchDisplayName(accessToken, userId) {
  if (!userId) return { name: null, status: null };
  try {
    const resp = await fetch(PROFILE_API_URL + encodeURIComponent(userId), {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return { name: null, status: resp.status };
    const profile = await resp.json();
    const name = typeof profile.displayName === "string" && profile.displayName ? profile.displayName : null;
    return { name, status: resp.status };
  } catch (e) {
    return { name: null, status: 0 };
  }
}

async function sendReply(accessToken, replyToken, text) {
  try {
    const resp = await fetch(REPLY_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        replyToken,
        messages: [{ type: "text", text }],
      }),
    });
    return { ok: resp.ok, status: resp.status };
  } catch (e) {
    return { ok: false, status: 0 };
  }
}

// 1イベント分の返信を決める。返信しない場合は null。
async function planReply(event, accessToken, greetingEnabled) {
  if (!accessToken || !event.replyToken) return null;

  if (event.type === "follow") {
    if (!greetingEnabled) return null;
    const prof = await fetchDisplayName(accessToken, event.source?.userId);
    return { kind: "greeting", text: greetingText(prof.name), profileStatus: prof.status };
  }

  if (event.type === "message" && event.message?.type === "text") {
    const text = String(event.message.text ?? "").trim();
    const kind = KEYWORD_KIND.get(text);
    if (kind === "diagnosis") {
      const prof = await fetchDisplayName(accessToken, event.source?.userId);
      return { kind, text: diagnosisText(prof.name), profileStatus: prof.status };
    }
    if (kind === "kyusei") return { kind, text: KYUSEI_TEXT };
    if (kind === "sanmei") return { kind, text: SANMEI_TEXT };
    return { kind: "default", text: DEFAULT_TEXT };
  }

  return null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) {
    console.error("LINE_CHANNEL_SECRET is not set");
    return res.status(500).json({ error: "Server configuration error" });
  }

  let rawBody;
  try {
    rawBody = await readRawBody(req);
  } catch (e) {
    console.error("line-webhook read body error:", e);
    return res.status(400).json({ error: "Invalid request" });
  }

  if (!verifySignature(secret, rawBody, req.headers["x-line-signature"])) {
    console.error("line-webhook signature mismatch");
    return res.status(401).json({ error: "Invalid signature" });
  }

  let body;
  try {
    body = JSON.parse(rawBody.toString("utf8"));
  } catch (e) {
    console.error("line-webhook JSON parse error");
    return res.status(400).json({ error: "Invalid JSON" });
  }

  const events = Array.isArray(body.events) ? body.events : [];
  // 貼り付け時に混入しうる前後の空白・改行・引用符を取り除く（401対策）
  const rawToken = process.env.LINE_CHANNEL_ACCESS_TOKEN || "";
  const accessToken = rawToken.trim().replace(/^["']+|["']+$/g, "").trim() || null;
  const tokenInfo = {
    tokenLength: accessToken ? accessToken.length : 0,
    tokenTrimmed: accessToken !== (rawToken || null) && rawToken !== "",
  };
  const greetingEnabled = process.env.LINE_BOT_GREETING === "on";

  const logEvents = [];
  for (const ev of events) {
    const entry = { type: ev.type, mode: ev.mode, hasReplyToken: Boolean(ev.replyToken) };
    const plan = await planReply(ev, accessToken, greetingEnabled);
    if (plan) {
      entry.reply = plan.kind;
      if (plan.profileStatus !== undefined) entry.profileStatus = plan.profileStatus;
      const result = await sendReply(accessToken, ev.replyToken, plan.text);
      entry.replyOk = result.ok;
      entry.replyStatus = result.status;
    }
    logEvents.push(entry);
  }

  // 記録はイベントの種類・返信の種別のみ。メッセージ本文・ユーザーIDは記録しない。
  console.log(JSON.stringify({
    webhook: "line",
    receivedAt: new Date().toISOString(),
    eventCount: events.length,
    tokenLength: tokenInfo.tokenLength,
    tokenTrimmed: tokenInfo.tokenTrimmed,
    events: logEvents,
  }));

  return res.status(200).json({ ok: true });
}
