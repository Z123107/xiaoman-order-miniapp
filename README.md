# 小满商店：微信小程序订单系统

包含原生微信小程序买家端、商家商品管理网页、支付宝 H5 入口和 Node.js API 服务。商品价格由服务端核算；订单须收到并验证支付平台回调后才会变为已支付，买家只能在支付确认后提交收货地址。

## 本地运行

1. 安装 Node.js 20 或更高版本。
2. 复制 `server/.env.example` 为 `server/.env`，设置高强度随机 `MERCHANT_ADMIN_TOKEN`；生产环境保持 `ALLOW_DEMO_LOGIN=false`。
3. 运行 `node server/index.mjs`，打开 `http://localhost:8787/admin/` 管理商品。小程序开发者工具中导入 `miniprogram/`，把 `miniprogram/app.js` 的 `apiBase` 改成部署好的 HTTPS API 根地址，并在微信公众平台配置相同的 request 合法域名。
4. 开发期可以在微信开发者工具中关闭域名校验；正式小程序必须使用 HTTPS，并配置微信公众平台认可的 request 域名。

## 商家配置与正式支付

商品、规格、价格、上下架和图片由商家管理页配置；商家也可以查看订单地址并标记发货。管理 API 需要 `MERCHANT_ADMIN_TOKEN`。图片上传限制为 JPEG、PNG、WebP，最大 5 MB。

- 微信支付下单使用微信支付 API v3 JSAPI。需要已认证的小程序和已开通 JSAPI 的微信支付商户号，并在服务端环境变量中配置 `WECHAT_APP_ID`（小程序 AppID）、`WECHAT_APP_SECRET`、`WECHAT_MCH_ID`、`WECHAT_MCH_SERIAL_NO`、`WECHAT_PRIVATE_KEY_PATH`、`WECHAT_API_V3_KEY`、`WECHAT_PLATFORM_SERIAL_NO`、`WECHAT_PLATFORM_PUBLIC_KEY_PATH` 和 `WECHAT_NOTIFY_URL`。通知 URL 必须是外网可访问的 HTTPS 地址，平台公钥序列号必须与微信通知头 `Wechatpay-Serial` 一致。
- 小程序 `app.json` 的 `appid` 必须换成真实 AppID；`app.js` 的 `apiBase` 必须换成后端 HTTPS 根地址，并将该主机名添加到小程序 request 合法域名。不要在聊天、前端代码、Git 仓库或小程序包内放置商户私钥、API v3 密钥或 AppSecret。
- 代码不会因 `wx.requestPayment` 客户端回调而标记订单已支付，只会在校验微信平台签名、时间戳、平台序列号、API v3 AEAD 解密、商户号、AppID、币种、交易类型和订单金额后接受支付通知；收货地址只允许已验证支付的订单提交。
- 支付宝是独立 H5 入口，不是在微信小程序内唤起支付宝。需配置支付宝应用、应用私钥、公钥、授权回调和异步通知 URL。
- 若未提供支付配置，支付创建接口会返回明确错误，不会伪造付款成功。支付通知需可被支付平台从公网 HTTPS 访问。
- 本示例的 JSON 文件存储和进程内登录会话适合开发/单实例试用。正式商用前需替换为数据库和共享会话存储，部署 HTTPS、备份、日志、限流及商户管理登录，并在微信/支付宝沙箱完整验证支付通知。

## 项目结构

- `miniprogram/`：原生微信小程序买家端。
- `server/`：Node.js API、订单校验、微信支付/支付宝签名接入。
- `web/`：商家商品控制台和支付宝 H5 商城入口。

不要把商户私钥、API v3 密钥或管理令牌放进小程序或网页代码。
