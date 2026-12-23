import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const port = 19000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xiaoman-order-test-"));
const platformKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const platformPublicKeyPath = path.join(dataDir, "wechat-platform-public.pem");
const apiV3Key = "0123456789abcdef0123456789abcdef";
fs.writeFileSync(platformPublicKeyPath, platformKey.publicKey.export({ type: "spki", format: "pem" }));
const server = spawn(process.execPath, [path.join(here, "index.mjs")], {
  cwd: path.resolve(here, ".."),
  env: {
    ...process.env,
    PORT: String(port),
    DATA_DIR: dataDir,
    ALLOW_DEMO_LOGIN: "true",
    NODE_ENV: "test",
    WECHAT_APP_ID: "test-wechat-app",
    WECHAT_MCH_ID: "test-wechat-merchant",
    WECHAT_PLATFORM_SERIAL_NO: "test-platform-serial",
    WECHAT_PLATFORM_PUBLIC_KEY_PATH: platformPublicKeyPath,
    WECHAT_API_V3_KEY: apiV3Key
  },
  stdio: "ignore"
});

function signedNotification(transaction, invalidSignature = false) {
  const nonce = crypto.randomBytes(12).toString("hex");
  const associatedData = "test-payment";
  const cipher = crypto.createCipheriv("aes-256-gcm", Buffer.from(apiV3Key), Buffer.from(nonce));
  cipher.setAAD(Buffer.from(associatedData));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(transaction)),
    cipher.final(),
    cipher.getAuthTag()
  ]).toString("base64");
  const body = JSON.stringify({
    resource: {
      algorithm: "AEAD_AES_256_GCM",
      ciphertext: encrypted,
      nonce,
      associated_data: associatedData
    }
  });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const headerNonce = crypto.randomBytes(12).toString("hex");
  const signature = crypto.sign(
    "RSA-SHA256",
    Buffer.from(`${timestamp}\n${headerNonce}\n${body}\n`),
    platformKey.privateKey
  ).toString("base64");
  return {
    body,
    headers: {
      "content-type": "application/json",
      "wechatpay-timestamp": timestamp,
      "wechatpay-nonce": headerNonce,
      "wechatpay-serial": "test-platform-serial",
      "wechatpay-signature": invalidSignature ? "invalid" : signature
    }
  };
}

test("validates WeChat payment notifications before accepting payment and address", async (t) => {
  t.after(async () => {
    const exited = once(server, "exit").catch(() => {});
    server.kill();
    await exited;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (server.exitCode !== null) throw new Error(`server exited with ${server.exitCode}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(ready, true, "API server should start");

  const productsResponse = await fetch(`${base}/api/products`);
  const products = await productsResponse.json();
  const sessionResponse = await fetch(`${base}/api/auth/demo?platform=wechat`, { method: "POST" });
  const session = await sessionResponse.json();
  const headers = { authorization: `Bearer ${session.token}`, "content-type": "application/json" };
  const product = products[0];
  const wrongPlatformOrder = await fetch(`${base}/api/orders`, {
    method: "POST",
    headers,
    body: JSON.stringify({ paymentMethod: "alipay", items: [{ productId: product.id, specId: product.specs[0].id, quantity: 1 }] })
  });
  assert.equal(wrongPlatformOrder.status, 400);
  const orderResponse = await fetch(`${base}/api/orders`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      paymentMethod: "wechat",
      items: [{ productId: product.id, specId: product.specs[0].id, quantity: 2, price: 0.01 }]
    })
  });
  const order = await orderResponse.json();

  assert.equal(orderResponse.status, 201);
  assert.equal(order.total, product.specs[0].price * 2);
  assert.equal(order.status, "PENDING_PAYMENT");

  const addressResponse = await fetch(`${base}/api/orders/${order.id}/address`, {
    method: "POST",
    headers,
    body: JSON.stringify({ recipient: "测试", phone: "13800138000", province: "浙江", city: "杭州", district: "西湖", detail: "测试路 1 号" })
  });
  assert.equal(addressResponse.status, 409);

  const paymentResponse = await fetch(`${base}/api/orders/${order.id}/pay/wechat`, {
    method: "POST",
    headers,
    body: "{}"
  });
  assert.equal(paymentResponse.status, 503);

  const transaction = {
    out_trade_no: order.id,
    trade_state: "SUCCESS",
    trade_type: "JSAPI",
    appid: "test-wechat-app",
    mchid: "test-wechat-merchant",
    amount: { total: Math.round(order.total * 100), currency: "CNY" }
  };
  const forged = signedNotification(transaction, true);
  const rejectedNotification = await fetch(`${base}/api/payments/wechat/notify`, {
    method: "POST",
    headers: forged.headers,
    body: forged.body
  });
  assert.equal(rejectedNotification.status, 401);

  const legitimate = signedNotification(transaction);
  const acceptedNotification = await fetch(`${base}/api/payments/wechat/notify`, {
    method: "POST",
    headers: legitimate.headers,
    body: legitimate.body
  });
  assert.equal(acceptedNotification.status, 200);

  const paidOrderResponse = await fetch(`${base}/api/orders/${order.id}`, { headers });
  const paidOrder = await paidOrderResponse.json();
  assert.equal(paidOrder.status, "PAID");

  const paidAddressResponse = await fetch(`${base}/api/orders/${order.id}/address`, {
    method: "POST",
    headers,
    body: JSON.stringify({ recipient: "测试", phone: "13800138000", province: "浙江", city: "杭州", district: "西湖", detail: "测试路 1 号" })
  });
  assert.equal(paidAddressResponse.status, 200);

  const duplicate = signedNotification(transaction);
  const duplicateNotification = await fetch(`${base}/api/payments/wechat/notify`, {
    method: "POST",
    headers: duplicate.headers,
    body: duplicate.body
  });
  assert.equal(duplicateNotification.status, 200);

  const adminResponse = await fetch(`${base}/api/admin/`);
  assert.equal(adminResponse.status, 503);
});
