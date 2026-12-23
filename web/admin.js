const tokenField = document.querySelector("#adminToken");
const productSelect = document.querySelector("#productSelect");
const form = document.querySelector("#productForm");
const specsEl = document.querySelector("#specs");
const preview = document.querySelector("#imagePreview");
const message = document.querySelector("#message");
let products = [];
let currentImage = "";
let editingId = "";

tokenField.value = sessionStorage.getItem("merchantToken") || "";

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${tokenField.value.trim()}`, ...(options.headers || {}) }
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `请求失败 (${response.status})`);
  return data;
}

function showMessage(text, error = false) {
  message.textContent = text;
  message.classList.toggle("error", error);
}

function addSpec(spec = { name: "", price: "" }) {
  const row = document.createElement("div");
  row.className = "spec-row";
  row.dataset.specId = spec.id || "";
  row.innerHTML = `<input class="spec-name" maxlength="60" placeholder="规格名称" required><input class="spec-price" type="number" min="0.01" step="0.01" placeholder="价格（元）" required><button type="button" aria-label="删除规格">×</button>`;
  row.querySelector(".spec-name").value = spec.name;
  row.querySelector(".spec-price").value = spec.price;
  row.querySelector("button").addEventListener("click", () => row.remove());
  specsEl.append(row);
}

function resetForm() {
  form.reset();
  editingId = "";
  currentImage = "";
  preview.hidden = true;
  productSelect.value = "";
  specsEl.replaceChildren();
  addSpec();
  document.querySelector("#archiveProduct").hidden = true;
}

function drawCatalog() {
  const catalog = document.querySelector("#catalog");
  catalog.replaceChildren();
  for (const product of products) {
    const card = document.createElement("article");
    card.className = "catalog-card";
    const image = document.createElement("img");
    image.src = product.image;
    image.alt = product.name;
    const title = document.createElement("strong");
    title.textContent = product.name + (product.active ? "" : "（已下架）");
    const prices = document.createElement("p");
    prices.textContent = product.specs.map((spec) => `${spec.name} ¥${Number(spec.price).toFixed(2)}`).join(" · ");
    card.append(image, title, prices);
    catalog.append(card);
  }
}

function drawOrders(orders) {
  const list = document.querySelector("#orders");
  list.replaceChildren();
  for (const order of orders) {
    const card = document.createElement("article");
    card.className = "order-card";
    const heading = document.createElement("strong");
    heading.textContent = `${order.id} · ${order.status}`;
    const lines = document.createElement("p");
    lines.textContent = order.items.map((item) => `${item.productName} / ${item.specName} × ${item.quantity}`).join("；");
    const total = document.createElement("p");
    total.textContent = `合计 ¥${Number(order.total).toFixed(2)} · ${order.paymentMethod}`;
    const address = document.createElement("p");
    address.textContent = order.address
      ? `${order.address.recipient} ${order.address.phone} · ${order.address.province}${order.address.city}${order.address.district}${order.address.detail}`
      : order.status === "PENDING_PAYMENT" ? "等待支付平台确认" : "等待买家填写地址";
    card.append(heading, lines, total, address);
    if (order.status === "PAID" && order.address) {
      const ship = document.createElement("button");
      ship.className = "button";
      ship.textContent = "标记已发货";
      ship.addEventListener("click", async () => {
        try {
          await api(`/api/admin/orders/${order.id}/ship`, { method: "POST" });
          await loadOrders();
        } catch (error) { showMessage(error.message, true); }
      });
      card.append(ship);
    }
    list.append(card);
  }
}

async function loadProducts() {
  try {
    products = await api("/api/admin/");
    sessionStorage.setItem("merchantToken", tokenField.value.trim());
    productSelect.innerHTML = `<option value="">新建商品</option>${products.map((p) => `<option value="${p.id}"></option>`).join("")}`;
    [...productSelect.options].slice(1).forEach((option, index) => { option.textContent = products[index].name; });
    drawCatalog();
    showMessage("商品列表已更新");
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function loadOrders() {
  try {
    const orders = await api("/api/admin/orders");
    drawOrders(orders);
    showMessage("订单列表已更新");
  } catch (error) {
    showMessage(error.message, true);
  }
}

productSelect.addEventListener("change", () => {
  const product = products.find((item) => item.id === productSelect.value);
  if (!product) return resetForm();
  editingId = product.id;
  currentImage = product.image;
  document.querySelector("#name").value = product.name;
  document.querySelector("#description").value = product.description;
  document.querySelector("#active").checked = product.active;
  preview.src = product.image;
  preview.hidden = false;
  specsEl.replaceChildren();
  product.specs.forEach(addSpec);
  document.querySelector("#archiveProduct").hidden = false;
});

document.querySelector("#loadProducts").addEventListener("click", loadProducts);
document.querySelector("#loadOrders").addEventListener("click", loadOrders);
document.querySelector("#addSpec").addEventListener("click", () => addSpec());
document.querySelector("#imageFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return showMessage("图片不能超过 5 MB", true);
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  try {
    const uploaded = await api("/api/admin/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: file.name, data }) });
    currentImage = uploaded.url;
    preview.src = currentImage;
    preview.hidden = false;
    showMessage("图片上传成功");
  } catch (error) {
    showMessage(error.message, true);
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const specs = [...specsEl.querySelectorAll(".spec-row")].map((row) => ({
      ...(row.dataset.specId ? { id: row.dataset.specId } : {}),
      name: row.querySelector(".spec-name").value,
      price: Number(row.querySelector(".spec-price").value)
    }));
    const product = {
      name: document.querySelector("#name").value,
      description: document.querySelector("#description").value,
      image: currentImage,
      active: document.querySelector("#active").checked,
      specs
    };
    const saved = await api(editingId ? `/api/admin/products/${editingId}` : "/api/admin/products", {
      method: editingId ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(product)
    });
    showMessage(`已保存：${saved.name}`);
    await loadProducts();
    resetForm();
  } catch (error) {
    showMessage(error.message, true);
  }
});

document.querySelector("#archiveProduct").addEventListener("click", async () => {
  if (!editingId || !confirm("确定将商品下架吗？")) return;
  try {
    await api(`/api/admin/products/${editingId}`, { method: "DELETE" });
    await loadProducts();
    resetForm();
    showMessage("商品已下架");
  } catch (error) {
    showMessage(error.message, true);
  }
});

addSpec();
if (tokenField.value) loadProducts();
