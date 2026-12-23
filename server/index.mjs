import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
loadEnv(path.join(here, ".env"));
const dataDir = path.resolve(here, process.env.DATA_DIR || "./data");
const productsFile = path.join(dataDir, "products.json");
const ordersFile = path.join(dataDir, "orders.json");
const sessionsFile = path.join(dataDir, "sessions.json");
const sessions = new Map(Object.entries(readJson(sessionsFile, {})));
const maxBody = 7 * 1024 * 1024;
fs.mkdirSync(dataDir, { recursive: true });

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && !Object.hasOwn(process.env, match[1])) {
      process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

const seedProducts = [
  { id: "snack-box", name: "每日零食分享盒", description: "精选小食，分享快乐。", image: "/assets/snack-box.svg", active: true, specs: [{ id: "small", name: "轻享装", price: 29.9 }, { id: "large", name: "分享装", price: 49.9 }] },
  { id: "tea-set", name: "花果茶礼盒", description: "果香清新，冷热皆宜。", image: "/assets/tea-set.svg", active: true, specs: [{ id: "classic", name: "经典口味", price: 39 }, { id: "gift", name: "礼盒装", price: 69 }] }
];
let products = readJson(productsFile, seedProducts);
let orders = readJson(ordersFile, []);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBody) {
        reject(Object.assign(new Error("请求内容过大"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function jsonBody(req) {
  const raw = await readBody(req);
  try { return JSON.parse(raw.toString("utf8")); }
  catch { throw Object.assign(new Error("请求 JSON 格式无效"), { status: 400 }); }
}

function requireEnv(names) {
  const missing = names.filter((name) => !process.env[name]);
  if (missing.length) {
    throw Object.assign(new Error(`支付尚未配置：${missing.join(", ")}`), { status: 503 });
  }
}

function requireHttpsUrl(name) {
  requireEnv([name]);
  let url;
  try { url = new URL(process.env[name]); }
  catch { throw Object.assign(new Error(`${name} 必须是有效的 HTTPS 地址`), { status: 503 }); }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw Object.assign(new Error(`${name} 必须是有效的 HTTPS 地址`), { status: 503 });
  }
  return url.toString();
}

function bearer(req) {
  const value = req.headers.authorization || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

function sessionFor(req) {
  const token = bearer(req);
  const session = sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (session) {
      sessions.delete(token);
      writeJson(sessionsFile, Object.fromEntries(sessions));
    }
    throw Object.assign(new Error("登录已过期，请重新登录"), { status: 401 });
  }
  return session;
}

function requireAdmin(req) {
  const token = process.env.MERCHANT_ADMIN_TOKEN;
  if (!token || token.length < 24) throw Object.assign(new Error("商家管理尚未配置安全令牌"), { status: 503 });
  const provided = Buffer.from(bearer(req));
  const expected = Buffer.from(token);
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    throw Object.assign(new Error("商家令牌无效"), { status: 403 });
  }
}

function cleanProduct(input, previous = {}) {
  if (!input || typeof input.name !== "string" || !input.name.trim() || input.name.length > 80) throw Object.assign(new Error("商品名称必填且不能超过 80 字"), { status: 400 });
  if (typeof input.description !== "string" || input.description.length > 500) throw Object.assign(new Error("商品描述最多 500 字"), { status: 400 });
  if (typeof input.image !== "string" || !/^\/(assets|uploads)\/[A-Za-z0-9._-]+$/.test(input.image)) throw Object.assign(new Error("请选择有效的商品图片"), { status: 400 });
  if (!Array.isArray(input.specs) || input.specs.length < 1 || input.specs.length > 30) throw Object.assign(new Error("至少添加一个规格，最多 30 个"), { status: 400 });
  const ids = new Set();
  const specs = input.specs.map((spec) => {
    const id = typeof spec.id === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(spec.id) ? spec.id : crypto.randomUUID();
    if (ids.has(id)) throw Object.assign(new Error("规格编号不能重复"), { status: 400 });
    ids.add(id);
    const price = Number(spec.price);
    if (!Number.isFinite(price) || price <= 0 || price > 1000000) throw Object.assign(new Error("规格价格必须大于 0 且不超过 1000000 元"), { status: 400 });
    return { id, name: String(spec.name || "").trim().slice(0, 60), price: Math.round(price * 100) / 100 };
  });
  if (specs.some((spec) => !spec.name)) throw Object.assign(new Error("每个规格都需要名称"), { status: 400 });
  return {
    id: previous.id || crypto.randomUUID(),
    name: input.name.trim(),
    description: input.description.trim(),
    image: input.image,
    active: input.active !== false,
    specs
  };
}

function createSession(platform, identity) {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, { platform, identity, createdAt: Date.now(), expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000 });
  writeJson(sessionsFile, Object.fromEntries(sessions));
  return token;
}

function cents(value) { return Math.round(Number(value) * 100); }

function publicOrder(order) {
  const { identity, ...safe } = order;
  return safe;
}

function findOrder(id) {
  const order = orders.find((item) => item.id === id);
  if (!order) throw Object.assign(new Error("订单不存在"), { status: 404 });
  return order;
}

function createOrder(session, input) {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > 50) throw Object.assign(new Error("订单商品数量无效"), { status: 400 });
  const lines = input.items.map((row) => {
    const product = products.find((item) => item.id === row.productId && item.active);
    const spec = product?.specs.find((item) => item.id === row.specId);
    const quantity = Number(row.quantity);
    if (!product || !spec || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw Object.assign(new Error("商品、规格或数量无效"), { status: 400 });
    return { productId: product.id, productName: product.name, image: product.image, specId: spec.id, specName: spec.name, unitPrice: spec.price, quantity, subtotal: Math.round(spec.price * quantity * 100) / 100 };
  });
  const total = Math.round(lines.reduce((sum, item) => sum + cents(item.subtotal), 0)) / 100;
  const order = {
    id: `SM${Date.now()}${crypto.randomInt(1000, 9999)}`,
    status: "PENDING_PAYMENT",
    paymentMethod: input.paymentMethod,
    items: lines,
    total,
    createdAt: new Date().toISOString(),
    paidAt: null,
    address: null,
    identity: `${session.platform}:${session.identity}`
  };
  if (!["wechat", "alipay"].includes(order.paymentMethod)) throw Object.assign(new Error("请选择微信支付或支付宝"), { status: 400 });
  if ((order.paymentMethod === "wechat" && session.platform !== "wechat") || (order.paymentMethod === "alipay" && session.platform !== "alipay")) {
    throw Object.assign(new Error("请使用对应支付入口创建订单"), { status: 400 });
  }
  orders.unshift(order);
  writeJson(ordersFile, orders);
  return order;
}

function getPrivateKey(envName) {
  requireEnv([envName]);
  return fs.readFileSync(path.resolve(process.env[envName]), "utf8");
}

function wechatAuthorization(method, urlPath, body) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString("hex");
  const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`;
  const signature = crypto.sign("RSA-SHA256", Buffer.from(message), getPrivateKey("WECHAT_PRIVATE_KEY_PATH")).toString("base64");
  return `WECHATPAY2-SHA256-RSA2048 mchid="${process.env.WECHAT_MCH_ID}",nonce_str="${nonce}",timestamp="${timestamp}",serial_no="${process.env.WECHAT_MCH_SERIAL_NO}",signature="${signature}"`;
}

async function startWechatPayment(order, session) {
  requireEnv(["WECHAT_APP_ID", "WECHAT_MCH_ID", "WECHAT_MCH_SERIAL_NO", "WECHAT_PRIVATE_KEY_PATH"]);
  const notifyUrl = requireHttpsUrl("WECHAT_NOTIFY_URL");
  if (session.platform !== "wechat") throw Object.assign(new Error("请在微信小程序内使用微信支付"), { status: 400 });
  const bodyObject = {
    appid: process.env.WECHAT_APP_ID,
    mchid: process.env.WECHAT_MCH_ID,
    description: order.items.map((item) => item.productName).join("、").slice(0, 120),
    out_trade_no: order.id,
    notify_url: notifyUrl,
    amount: { total: cents(order.total), currency: "CNY" },
    payer: { openid: session.identity }
  };
  const body = JSON.stringify(bodyObject);
  const apiPath = "/v3/pay/transactions/jsapi";
  let response;
  let result;
  try {
    response = await fetch(`https://api.mch.weixin.qq.com${apiPath}`, {
      method: "POST",
      headers: { authorization: wechatAuthorization("POST", apiPath, body), "content-type": "application/json", accept: "application/json" },
      body,
      signal: AbortSignal.timeout(10000)
    });
    result = await response.json();
  } catch {
    throw Object.assign(new Error("微信支付服务暂时不可用，请稍后重试"), { status: 502 });
  }
  if (!response.ok || !result.prepay_id) throw Object.assign(new Error(result.message || "微信支付下单失败"), { status: 502 });
  const timeStamp = Math.floor(Date.now() / 1000).toString();
  const nonceStr = crypto.randomBytes(16).toString("hex");
  const packageValue = `prepay_id=${result.prepay_id}`;
  const payMessage = `${process.env.WECHAT_APP_ID}\n${timeStamp}\n${nonceStr}\n${packageValue}\n`;
  return {
    timeStamp, nonceStr, package: packageValue, signType: "RSA",
    paySign: crypto.sign("RSA-SHA256", Buffer.from(payMessage), getPrivateKey("WECHAT_PRIVATE_KEY_PATH")).toString("base64")
  };
}

function alipayCanonical(params) {
  return Object.keys(params).filter((key) => key !== "sign" && key !== "sign_type" && params[key] !== "" && params[key] != null)
    .sort().map((key) => `${key}=${params[key]}`).join("&");
}

function signAlipay(params) {
  return crypto.sign("RSA-SHA256", Buffer.from(alipayCanonical(params)), getPrivateKey("ALIPAY_PRIVATE_KEY_PATH")).toString("base64");
}

function alipayParams(method, bizContent) {
  requireEnv(["ALIPAY_APP_ID", "ALIPAY_PRIVATE_KEY_PATH"]);
  const params = {
    app_id: process.env.ALIPAY_APP_ID,
    method,
    format: "JSON",
    charset: "utf-8",
    sign_type: "RSA2",
    timestamp: new Date().toISOString().replace("T", " ").slice(0, 19),
    version: "1.0",
    biz_content: JSON.stringify(bizContent)
  };
  params.sign = signAlipay(params);
  return params;
}

async function alipayOAuth(code) {
  const params = alipayParams("alipay.system.oauth.token", { grant_type: "authorization_code", code });
  const form = new URLSearchParams(params);
  const gateway = process.env.ALIPAY_GATEWAY || "https://openapi.alipay.com/gateway.do";
  const response = await fetch(gateway, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded;charset=utf-8" }, body: form });
  const data = await response.json();
  const result = data.alipay_system_oauth_token_response;
  if (!response.ok || !result?.user_id) throw Object.assign(new Error("支付宝登录授权失败"), { status: 502 });
  return result.user_id;
}

function alipayAuthorizationUrl() {
  requireEnv(["ALIPAY_APP_ID", "PUBLIC_BASE_URL"]);
  const redirect = new URL("/alipay/", process.env.PUBLIC_BASE_URL);
  const auth = new URL("https://openauth.alipay.com/oauth2/publicAppAuthorize.htm");
  auth.search = new URLSearchParams({
    app_id: process.env.ALIPAY_APP_ID,
    scope: "auth_user",
    redirect_uri: redirect.toString()
  }).toString();
  return auth.toString();
}

function createAlipayForm(order) {
  requireEnv(["PUBLIC_BASE_URL", "ALIPAY_NOTIFY_URL"]);
  const returnUrl = new URL("/alipay/", process.env.PUBLIC_BASE_URL || "http://localhost:8787");
  returnUrl.searchParams.set("order", order.id);
  const params = alipayParams("alipay.trade.wap.pay", {
    out_trade_no: order.id,
    total_amount: order.total.toFixed(2),
    subject: order.items.map((item) => item.productName).join("、").slice(0, 128),
    product_code: "QUICK_WAP_WAY",
    quit_url: returnUrl.toString()
  });
  params.notify_url = process.env.ALIPAY_NOTIFY_URL;
  params.return_url = returnUrl.toString();
  params.sign = signAlipay(params);
  const action = process.env.ALIPAY_GATEWAY || "https://openapi.alipay.com/gateway.do";
  const fields = Object.entries(params).map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`).join("");
  return `<!doctype html><meta charset="utf-8"><title>前往支付宝收银台</title><p>正在跳转至支付宝…</p><form id="pay" method="post" action="${escapeHtml(action)}">${fields}<button>继续支付</button></form><script>document.getElementById("pay").submit()</script>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function verifyAlipay(params) {
  const publicKey = fs.readFileSync(path.resolve(process.env.ALIPAY_PUBLIC_KEY_PATH), "utf8");
  return crypto.verify("RSA-SHA256", Buffer.from(alipayCanonical(params)), publicKey, Buffer.from(params.sign || "", "base64"));
}

function verifyWechatNotification(req, rawBody) {
  requireEnv(["WECHAT_PLATFORM_PUBLIC_KEY_PATH", "WECHAT_PLATFORM_SERIAL_NO", "WECHAT_API_V3_KEY", "WECHAT_MCH_ID"]);
  const timestamp = req.headers["wechatpay-timestamp"];
  const nonce = req.headers["wechatpay-nonce"];
  const signature = req.headers["wechatpay-signature"];
  const serial = req.headers["wechatpay-serial"];
  if (!timestamp || !nonce || !signature || serial !== process.env.WECHAT_PLATFORM_SERIAL_NO || !Number.isFinite(Number(timestamp)) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return null;
  const publicKey = fs.readFileSync(path.resolve(process.env.WECHAT_PLATFORM_PUBLIC_KEY_PATH), "utf8");
  const message = `${timestamp}\n${nonce}\n${rawBody.toString("utf8")}\n`;
  if (!crypto.verify("RSA-SHA256", Buffer.from(message), publicKey, Buffer.from(signature, "base64"))) return null;
  const payload = JSON.parse(rawBody.toString("utf8"));
  const resource = payload.resource;
  if (resource?.algorithm !== "AEAD_AES_256_GCM" || typeof resource.ciphertext !== "string" || typeof resource.nonce !== "string") return null;
  const key = Buffer.from(process.env.WECHAT_API_V3_KEY, "utf8");
  if (key.length !== 32) throw new Error("WECHAT_API_V3_KEY 必须是 32 字节");
  const encrypted = Buffer.from(resource.ciphertext, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(resource.nonce));
  decipher.setAuthTag(encrypted.subarray(encrypted.length - 16));
  if (resource.associated_data) decipher.setAAD(Buffer.from(resource.associated_data));
  const plain = Buffer.concat([decipher.update(encrypted.subarray(0, encrypted.length - 16)), decipher.final()]);
  return JSON.parse(plain.toString("utf8"));
}

function markPaid(order, method, amount) {
  if (cents(order.total) !== Number(amount)) throw new Error("支付金额与订单金额不一致");
  if (order.paymentMethod !== method) throw new Error("支付方式与订单不一致");
  if (order.status === "PAID" || order.status === "SHIPPED") return;
  if (order.status !== "PENDING_PAYMENT") throw new Error("订单状态不允许确认支付");
  order.status = "PAID";
  order.paymentMethod = method;
  order.paidAt = new Date().toISOString();
  writeJson(ordersFile, orders);
}

function parseForm(raw) {
  return Object.fromEntries(new URLSearchParams(raw.toString("utf8")));
}

function safeAddress(input) {
  const fields = ["recipient", "phone", "province", "city", "district", "detail"];
  if (!input || fields.some((key) => typeof input[key] !== "string" || !input[key].trim())) throw Object.assign(new Error("请完整填写收货人、手机号和收货地址"), { status: 400 });
  const address = Object.fromEntries(fields.map((key) => [key, input[key].trim().slice(0, 120)]));
  if (!/^1\d{10}$/.test(address.phone)) throw Object.assign(new Error("请输入有效的手机号"), { status: 400 });
  return address;
}

async function route(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = decodeURIComponent(url.pathname);
  if (req.method === "GET" && pathname === "/api/health") return send(res, 200, { ok: true });
  if (req.method === "GET" && pathname === "/favicon.ico") {
    res.writeHead(302, { location: "/assets/favicon.svg" });
    return res.end();
  }
  if (req.method === "GET" && pathname === "/api/products") return send(res, 200, products.filter((p) => p.active));

  if (req.method === "POST" && pathname === "/api/auth/demo") {
    if (process.env.NODE_ENV === "production" || process.env.ALLOW_DEMO_LOGIN !== "true") return send(res, 403, { error: "演示登录已关闭" });
    const platform = url.searchParams.get("platform") === "alipay" ? "alipay" : "wechat";
    return send(res, 200, { token: createSession(platform, `demo-${crypto.randomUUID()}`), demo: true });
  }

  if (req.method === "POST" && pathname === "/api/auth/wechat") {
    requireEnv(["WECHAT_APP_ID", "WECHAT_APP_SECRET"]);
    const { code } = await jsonBody(req);
    if (typeof code !== "string" || !code) return send(res, 400, { error: "缺少微信登录 code" });
    const authUrl = new URL("https://api.weixin.qq.com/sns/jscode2session");
    authUrl.search = new URLSearchParams({ appid: process.env.WECHAT_APP_ID, secret: process.env.WECHAT_APP_SECRET, js_code: code, grant_type: "authorization_code" }).toString();
    const response = await fetch(authUrl);
    const result = await response.json();
    if (!response.ok || !result.openid || result.errcode) return send(res, 502, { error: "微信登录失败" });
    return send(res, 200, { token: createSession("wechat", result.openid) });
  }

  if (req.method === "POST" && pathname === "/api/auth/alipay") {
    const { authCode } = await jsonBody(req);
    if (typeof authCode !== "string" || !authCode) return send(res, 400, { error: "缺少支付宝授权码" });
    const userId = await alipayOAuth(authCode);
    return send(res, 200, { token: createSession("alipay", userId) });
  }
  if (req.method === "GET" && pathname === "/api/auth/alipay-url") {
    return send(res, 200, { url: alipayAuthorizationUrl() });
  }

  if (req.method === "GET" && pathname.startsWith("/api/admin/")) {
    requireAdmin(req);
    if (pathname === "/api/admin/orders") return send(res, 200, orders.map(publicOrder));
    return send(res, 200, products);
  }
  if (req.method === "POST" && pathname === "/api/admin/products") {
    requireAdmin(req);
    const product = cleanProduct(await jsonBody(req));
    products.unshift(product);
    writeJson(productsFile, products);
    return send(res, 201, product);
  }
  const edit = pathname.match(/^\/api\/admin\/products\/([a-zA-Z0-9_-]+)$/);
  if (edit && req.method === "PUT") {
    requireAdmin(req);
    const index = products.findIndex((p) => p.id === edit[1]);
    if (index < 0) return send(res, 404, { error: "商品不存在" });
    products[index] = cleanProduct(await jsonBody(req), products[index]);
    writeJson(productsFile, products);
    return send(res, 200, products[index]);
  }
  if (edit && req.method === "DELETE") {
    requireAdmin(req);
    const product = products.find((p) => p.id === edit[1]);
    if (!product) return send(res, 404, { error: "商品不存在" });
    product.active = false;
    writeJson(productsFile, products);
    return send(res, 200, { ok: true });
  }
  const shipMatch = pathname.match(/^\/api\/admin\/orders\/(SM\d+)\/ship$/);
  if (shipMatch && req.method === "POST") {
    requireAdmin(req);
    const order = findOrder(shipMatch[1]);
    if (order.status !== "PAID" || !order.address) return send(res, 409, { error: "订单需已付款并填写地址后才能标记发货" });
    order.status = "SHIPPED";
    order.shippedAt = new Date().toISOString();
    writeJson(ordersFile, orders);
    return send(res, 200, publicOrder(order));
  }
  if (req.method === "POST" && pathname === "/api/admin/upload") {
    requireAdmin(req);
    const { name, data } = await jsonBody(req);
    if (typeof data !== "string" || !/^data:image\/(jpeg|png|webp);base64,/.test(data)) return send(res, 400, { error: "仅支持 JPEG、PNG、WebP 图片" });
    const [meta, base64] = data.split(",");
    const buffer = Buffer.from(base64, "base64");
    if (buffer.length > 5 * 1024 * 1024) return send(res, 413, { error: "图片不能超过 5 MB" });
    const ext = { "data:image/jpeg;base64": "jpg", "data:image/png;base64": "png", "data:image/webp;base64": "webp" }[meta];
    const signatureOk = ext === "jpg" ? buffer[0] === 0xff && buffer[1] === 0xd8
      : ext === "png" ? buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : buffer.subarray(0, 4).toString() === "RIFF" && buffer.subarray(8, 12).toString() === "WEBP";
    if (!signatureOk) return send(res, 400, { error: "图片文件内容无效" });
    const filename = `${crypto.randomUUID()}.${ext}`;
    const uploadsDir = path.join(dataDir, "uploads");
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(uploadsDir, filename), buffer, { flag: "wx" });
    void name;
    return send(res, 201, { url: `/uploads/${filename}` });
  }

  if (req.method === "POST" && pathname === "/api/orders") {
    const session = sessionFor(req);
    const order = createOrder(session, await jsonBody(req));
    return send(res, 201, publicOrder(order));
  }
  const addressMatch = pathname.match(/^\/api\/orders\/(SM\d+)\/address$/);
  if (addressMatch && req.method === "POST") {
    const session = sessionFor(req);
    const order = findOrder(addressMatch[1]);
    if (order.identity !== `${session.platform}:${session.identity}`) return send(res, 404, { error: "订单不存在" });
    if (order.status !== "PAID") return send(res, 409, { error: "支付确认后才能填写收货地址" });
    if (order.address) return send(res, 409, { error: "订单收货地址已提交，如需修改请联系商家" });
    order.address = safeAddress(await jsonBody(req));
    writeJson(ordersFile, orders);
    return send(res, 200, publicOrder(order));
  }
  const orderMatch = pathname.match(/^\/api\/orders\/(SM\d+)$/);
  if (orderMatch && req.method === "GET") {
    const session = sessionFor(req);
    const order = findOrder(orderMatch[1]);
    if (order.identity !== `${session.platform}:${session.identity}`) return send(res, 404, { error: "订单不存在" });
    return send(res, 200, publicOrder(order));
  }
  const payMatch = pathname.match(/^\/api\/orders\/(SM\d+)\/pay\/(wechat|alipay)$/);
  if (payMatch && req.method === "POST") {
    const session = sessionFor(req);
    const order = findOrder(payMatch[1]);
    if (order.identity !== `${session.platform}:${session.identity}`) return send(res, 404, { error: "订单不存在" });
    if (order.status !== "PENDING_PAYMENT") return send(res, 409, { error: "订单当前状态不可支付" });
    if (payMatch[2] !== order.paymentMethod) return send(res, 400, { error: "支付方式与订单不匹配" });
    if (payMatch[2] === "wechat") return send(res, 200, await startWechatPayment(order, session));
    requireEnv(["ALIPAY_APP_ID", "ALIPAY_PRIVATE_KEY_PATH", "ALIPAY_PUBLIC_KEY_PATH", "ALIPAY_NOTIFY_URL"]);
    return sendHtml(res, 200, createAlipayForm(order));
  }

  if (req.method === "POST" && pathname === "/api/payments/wechat/notify") {
    const raw = await readBody(req);
    const transaction = verifyWechatNotification(req, raw);
    if (!transaction || transaction.trade_state !== "SUCCESS" || transaction.trade_type !== "JSAPI" || transaction.mchid !== process.env.WECHAT_MCH_ID || transaction.appid !== process.env.WECHAT_APP_ID || transaction.amount?.currency !== "CNY") {
      return send(res, 401, { code: "FAIL", message: "签名或支付状态验证失败" });
    }
    const order = findOrder(transaction.out_trade_no);
    markPaid(order, "wechat", transaction.amount?.total);
    return send(res, 200, { code: "SUCCESS", message: "成功" });
  }

  if (req.method === "POST" && pathname === "/api/payments/alipay/notify") {
    const raw = await readBody(req);
    const params = parseForm(raw);
    requireEnv(["ALIPAY_APP_ID", "ALIPAY_PUBLIC_KEY_PATH"]);
    if (params.app_id !== process.env.ALIPAY_APP_ID || !verifyAlipay(params) || !["TRADE_SUCCESS", "TRADE_FINISHED"].includes(params.trade_status)) {
      res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
      return res.end("fail");
    }
    const order = findOrder(params.out_trade_no);
    markPaid(order, "alipay", Math.round(Number(params.total_amount) * 100));
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    return res.end("success");
  }

  if (req.method === "GET" && (pathname === "/" || pathname === "/admin/" || pathname === "/alipay/")) {
    const file = pathname === "/admin/" ? "web/admin.html" : pathname === "/alipay/" ? "web/alipay.html" : "web/index.html";
    return serveFile(res, path.join(root, file));
  }
  if (req.method === "GET" && pathname.startsWith("/assets/")) return serveFile(res, path.join(root, "assets", path.basename(pathname)));
  if (req.method === "GET" && ["/web/shop.css", "/web/admin.js", "/web/alipay.js", "/web/storefront.js"].includes(pathname)) {
    return serveFile(res, path.join(root, pathname));
  }
  if (req.method === "GET" && pathname.startsWith("/uploads/")) return serveFile(res, path.join(dataDir, "uploads", path.basename(pathname)));
  if (req.method === "GET" && pathname.startsWith("/miniprogram/")) return send(res, 404, { error: "小程序页面由微信开发者工具加载" });

  return send(res, 404, { error: "未找到" });
}

function serveFile(res, file) {
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
  try {
    const body = fs.readFileSync(file);
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "x-content-type-options": "nosniff" });
    res.end(body);
  } catch (error) {
    if (error.code === "ENOENT") return send(res, 404, { error: "文件不存在" });
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  try { await route(req, res); }
  catch (error) {
    if (!res.headersSent) send(res, error.status || 500, { error: error.status ? error.message : "服务器内部错误" });
    if (!error.status) console.error(error);
  }
});

server.listen(Number(process.env.PORT || 8787), "0.0.0.0", () => {
  console.log(`Order API listening on http://0.0.0.0:${process.env.PORT || 8787}`);
});
