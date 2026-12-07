// LINE Messaging API Webhook 受け口（Phase 1）
// 役割：署名検証＋イベント記録のみ。返信はしない（公式の応答メッセージ／あいさつメッセージが並走する）。
// 環境変数：LINE_CHANNEL_SECRET（チャネルシークレット）
// Webhook URL（マージ後にLINE Developersコンソールへ設定）：
//   https://soulcode-omega.vercel.app/api/line-webhook
import crypto from "node:crypto";

export const config = {
  api: { bodyParser: false },
};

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
  // 記録はイベントの種類と件数のみ。メッセージ本文・ユーザーIDは記録しない。
  console.log(JSON.stringify({
    webhook: "line",
    receivedAt: new Date().toISOString(),
    eventCount: events.length,
    events: events.map((ev) => ({ type: ev.type, mode: ev.mode, hasReplyToken: Boolean(ev.replyToken) })),
  }));

  return res.status(200).json({ ok: true });
}
