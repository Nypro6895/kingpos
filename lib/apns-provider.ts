import "server-only";
import { connect, type ClientHttp2Session } from "node:http2";
import { createPrivateKey, sign } from "node:crypto";

export type ApnsConfiguration = { keyId: string; teamId: string; privateKey: string; topic: string; environment: "development" | "production" };
export type ApnsMessage = { id: string; token: string; environment: "development" | "production"; expiresAt: string; title: string; body: string; badge: number; thread: string; notificationId?: string; summaryId?: string };
export type ApnsOutcome = { state: "accepted" | "retry" | "failed" | "unknown"; reason: string; revoke?: boolean };
export function apnsConfiguration(env: NodeJS.ProcessEnv = process.env): ApnsConfiguration | null {
  if (env.REYLUMI_APNS_ENABLED !== "true") return null;
  const keyId = env.APNS_KEY_ID?.trim(), teamId = env.APNS_TEAM_ID?.trim(), privateKey = env.APNS_PRIVATE_KEY?.replace(/\\n/g, "\n");
  const topic = env.APNS_BUNDLE_ID?.trim(), environment = env.APNS_ENVIRONMENT;
  if (!keyId || !teamId || !privateKey || topic !== "com.reylumi.ios" || !["development", "production"].includes(environment ?? "")) return null;
  try { const parsed = createPrivateKey(privateKey); if (parsed.asymmetricKeyType !== "ec" || parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1") return null; } catch { return null; }
  return { keyId, teamId, privateKey, topic, environment: environment as ApnsConfiguration["environment"] };
}
export function apnsAuthorization(config: ApnsConfiguration, now = Date.now()): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const unsigned = `${encode({ alg: "ES256", kid: config.keyId })}.${encode({ iss: config.teamId, iat: Math.floor(now / 1000) })}`;
  return `${unsigned}.${sign("sha256", Buffer.from(unsigned), { key: config.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
export function apnsPayload(message: ApnsMessage) {
  if (!/^[0-9a-f-]{36}$/i.test(message.id) || !/^[0-9a-f]{32,512}$/i.test(message.token) || !Number.isFinite(Date.parse(message.expiresAt))) throw Error("Invalid notification delivery.");
  if (Boolean(message.notificationId) === Boolean(message.summaryId)) throw Error("A notification has exactly one destination.");
  const destination = message.notificationId ?? message.summaryId!;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(destination)) throw Error("Invalid notification destination.");
  return { aps: { alert: { title: message.title.slice(0, 160), body: message.body.slice(0, 500) }, sound: "default", badge: Math.max(0, Math.trunc(message.badge)), "thread-id": message.thread.slice(0, 64) }, ...(message.notificationId ? { notificationId: destination } : { summaryId: destination }) };
}
// A concrete provider response can be retried. A lost response remains unknown;
// automatically replaying an ambiguous alert could notify the person twice.
export function apnsOutcome(status: number, reason = ""): ApnsOutcome {
  if (status === 200) return { state: "accepted", reason: "provider-accepted" };
  if (status === 410 || ["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"].includes(reason)) return { state: "failed", reason: "device-unregistered", revoke: true };
  if (status === 429 || status >= 500) return { state: "retry", reason: `provider-${status}` };
  return { state: "failed", reason: `provider-${status}` };
}
export async function sendApns(message: ApnsMessage, config: ApnsConfiguration, dial: (url: string) => ClientHttp2Session = connect): Promise<ApnsOutcome> {
  if (message.environment !== config.environment) return { state: "failed", reason: "environment-mismatch" };
  if (Date.parse(message.expiresAt) <= Date.now()) return { state: "failed", reason: "expired" };
  const payload = JSON.stringify(apnsPayload(message));
  if (Buffer.byteLength(payload) > 4096) return { state: "failed", reason: "payload-too-large" };
  const authorization = apnsAuthorization(config);
  return new Promise(resolve => {
    let session: ClientHttp2Session | undefined, completed = false;
    const finish = (result: ApnsOutcome) => { if (completed) return; completed = true; clearTimeout(timer); session?.destroy(); resolve(result); };
    const timer = setTimeout(() => finish({ state: "unknown", reason: "provider-response-unavailable" }), 12000);
    try {
      session = dial(config.environment === "production" ? "https://api.push.apple.com" : "https://api.sandbox.push.apple.com");
      session.on("error", () => finish({ state: "unknown", reason: "provider-response-unavailable" }));
      const stream = session.request({ ":method": "POST", ":path": `/3/device/${message.token}`, authorization: `bearer ${authorization}`, "apns-topic": config.topic, "apns-push-type": "alert", "apns-priority": "10", "apns-id": message.id, "apns-collapse-id": message.summaryId ?? message.id, "apns-expiration": String(Math.floor(Date.parse(message.expiresAt) / 1000)), "content-type": "application/json" });
      let status = 0, body = "";
      stream.on("response", headers => { status = Number(headers[":status"]); });
      stream.on("data", bytes => { if (body.length < 4096) body += bytes.toString(); });
      stream.on("error", () => finish({ state: "unknown", reason: "provider-response-unavailable" }));
      stream.on("end", () => { let reason = ""; try { reason = JSON.parse(body).reason ?? ""; } catch { /* No provider text enters logs. */ } finish(apnsOutcome(status, reason)); });
      stream.end(payload);
    } catch { finish({ state: "unknown", reason: "provider-response-unavailable" }); }
  });
}
