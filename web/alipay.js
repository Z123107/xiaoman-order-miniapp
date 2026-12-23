const tokenKey = "xiaomanAlipayToken";
const state = { token: localStorage.getItem(tokenKey) || "", cart: [], products: [], orderId: new URLSearchParams(location.search).get("order") || "" };
const notice = document.querySelector("#notice");
const authCode = new URLSearchParams(location.search).get("auth_code");

function api(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: { ...(state.token ? { authorization: `Bearer ${state.token}` } : {}), ...(options.headers || {}) }
  }).then(async (response) => {
    if (response.status === 204) return null;
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `请求失败 (${response.status})`);
    return result;
  });
}

function showNotice(text, error = false) {
  notice.textContent = text;
  notice.classList.toggle("error", error);
}

async function start() {
  try {
    if (authCode) {
      const result = await api("/api/auth/alipay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ authCode }) });
      state.token = result.token;
      localStorage.setItem(tokenKey, result.token);
      history.replaceState({}, "", "/alipay/");
    }
    if (!state.token) {
      document.querySelector("#loginPanel").classList.remove("hidden");
      return;
    }
    if (state.orderId) {
      document.querySelector("#addressPanel").classList.remove("hidden");
      await checkOrder();
      return;
    }
    await loadShop();
  } catch (error) {
    showNotice(error.message, true);
  }
}

document.querySelector("#alipayLogin").addEventListener("click", async () => {
  try {
    const result = await api("/api/auth/alipay-url");
    location.href = result.url;
  } catch (error) { showNotice(error.message, true); }
});

async function loadShop() {
  const response = await api("/api/products");
  state.products = response;
  document.querySelector("#shopPanel").classList.remove("hidden");
  const catalog = document.querySelector("#products");
  catalog.replaceChildren();
  for (const product of state.products) {
    const card = document.createElement("article");
    card.className = "catalog-card";
    const img = document.createElement("img");
    img.src = product.image;
    img.alt = product.name;
    const title = document.createElement("strong");
    title.textContent = product.name;
    const description = document.createElement("p");
    description.textContent = product.description;
    const select = document.createElement("select");
    for (const spec of product.specs) {
      const option = document.createElement("option");
      option.value = spec.id;
      option.textContent = `${spec.name} · ¥${Number(spec.price).toFixed(2)}`;
      select.append(option);
    }
    const add = document.createElement("button");
    add.className = "button secondary";
    add.textContent = "加入购物车";
    add.addEventListener("click", () => addItem(product, select.value));
    card.append(img, title, description, select, add);
    catalog.append(card);
  }
}

function addItem(product, specId) {
  const spec = product.specs.find((row) => row.id === specId);
  const existing = state.cart.find((row) => row.productId === product.id && row.specId === spec.id);
  if (existing) existing.quantity = Math.min(99, existing.quantity + 1);
  else state.cart.push({ productId: product.id, specId: spec.id, productName: product.name, specName: spec.name, unitPrice: spec.price, quantity: 1 });
  renderCart();
}

function renderCart() {
  const panel = document.querySelector("#cartPanel");
  panel.classList.toggle("hidden", !state.cart.length);
  const target = document.querySelector("#cart");
  target.replaceChildren();
  for (const item of state.cart) {
    const row = document.createElement("p");
    row.textContent = `${item.productName} · ${item.specName} × ${item.quantity} · ¥${(item.unitPrice * item.quantity).toFixed(2)}`;
    target.append(row);
  }
}

document.querySelector("#payButton").addEventListener("click", async () => {
  try {
    const order = await api("/api/orders", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentMethod: "alipay", items: state.cart.map(({ productId, specId, quantity }) => ({ productId, specId, quantity })) })
    });
    const response = await fetch(`/api/orders/${order.id}/pay/alipay`, { method: "POST", headers: { authorization: `Bearer ${state.token}` } });
    const html = await response.text();
    if (!response.ok) {
      let result = {};
      try { result = JSON.parse(html); } catch {}
      throw new Error(result.error || "创建支付宝支付失败");
    }
    document.open();
    document.write(html);
    document.close();
  } catch (error) { showNotice(error.message, true); }
});

async function checkOrder() {
  try {
    const order = await api(`/api/orders/${state.orderId}`);
    if (order.status === "PAID") {
      document.querySelector("#addressPanel").classList.remove("hidden");
      showNotice("支付已确认，请填写收货地址。");
      return;
    }
    document.querySelector("#addressPanel").classList.add("hidden");
    showNotice("正在等待支付平台确认；如已付款，请稍后刷新此页。");
    window.setTimeout(checkOrder, 3000);
  } catch (error) { showNotice(error.message, true); }
}

document.querySelector("#addressForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = Object.fromEntries(new FormData(event.currentTarget).entries());
  try {
    await api(`/api/orders/${state.orderId}/address`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form)
    });
    document.querySelector("#addressPanel").classList.add("hidden");
    showNotice("地址提交成功，商家将按此信息发货。");
  } catch (error) { showNotice(error.message, true); }
});

start();
