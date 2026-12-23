const state = { products: [], cart: [] };
const productGrid = document.querySelector("#productGrid");
const cartItems = document.querySelector("#cartItems");
const mobileCartItems = document.querySelector("#mobileCartItems");
const storeMessage = document.querySelector("#storeMessage");

function money(value) {
  return (Math.round(Number(value) * 100) / 100).toFixed(2);
}

function totalQuantity() {
  return state.cart.reduce((sum, item) => sum + item.quantity, 0);
}

function totalPrice() {
  return state.cart.reduce((sum, item) => sum + Math.round(item.price * 100) * item.quantity, 0) / 100;
}

function announce(message) {
  storeMessage.textContent = message;
  window.setTimeout(() => {
    if (storeMessage.textContent === message) storeMessage.textContent = "";
  }, 2500);
}

function renderProducts() {
  productGrid.replaceChildren();
  for (const product of state.products) {
    const card = document.createElement("article");
    card.className = "store-product";

    const imageWrap = document.createElement("div");
    imageWrap.className = "store-product-image";
    const image = document.createElement("img");
    image.src = product.image;
    image.alt = product.name;
    image.loading = "lazy";
    imageWrap.append(image);

    const details = document.createElement("div");
    details.className = "store-product-details";
    const category = document.createElement("span");
    category.className = "product-category";
    category.textContent = product.id === "tea-set" ? "茶饮 · 礼盒" : "零食 · 分享";
    const title = document.createElement("h3");
    title.textContent = product.name;
    const description = document.createElement("p");
    description.textContent = product.description;

    const selectLabel = document.createElement("label");
    selectLabel.className = "spec-picker";
    selectLabel.textContent = "选择规格";
    const select = document.createElement("select");
    select.setAttribute("aria-label", `${product.name}规格`);
    product.specs.forEach((spec) => {
      const option = document.createElement("option");
      option.value = spec.id;
      option.textContent = `${spec.name}　¥${money(spec.price)}`;
      select.append(option);
    });
    selectLabel.append(select);

    const action = document.createElement("div");
    action.className = "product-action";
    const price = document.createElement("strong");
    price.className = "product-price";
    const updatePrice = () => {
      const spec = product.specs.find((item) => item.id === select.value);
      price.innerHTML = `¥${money(spec.price)}<small> 起</small>`;
    };
    updatePrice();
    select.addEventListener("change", updatePrice);

    const add = document.createElement("button");
    add.className = "add-to-bag";
    add.textContent = "加入购物袋　＋";
    add.addEventListener("click", () => addToCart(product, select.value));
    action.append(price, add);

    details.append(category, title, description, selectLabel, action);
    card.append(imageWrap, details);
    productGrid.append(card);
  }
}

function addToCart(product, specId) {
  const spec = product.specs.find((item) => item.id === specId);
  const existing = state.cart.find((item) => item.productId === product.id && item.specId === spec.id);
  if (existing) {
    existing.quantity = Math.min(99, existing.quantity + 1);
  } else {
    state.cart.push({ productId: product.id, specId: spec.id, name: product.name, specName: spec.name, image: product.image, price: spec.price, quantity: 1 });
  }
  renderCart();
  announce(`${product.name} · ${spec.name} 已加入购物袋`);
}

function createCartRow(item) {
  const row = document.createElement("div");
  row.className = "cart-row";
  const image = document.createElement("img");
  image.src = item.image;
  image.alt = "";
  const description = document.createElement("div");
  description.className = "cart-row-info";
  const name = document.createElement("strong");
  name.textContent = item.name;
  const spec = document.createElement("small");
  spec.textContent = item.specName;
  const price = document.createElement("b");
  price.textContent = `¥${money(item.price * item.quantity)}`;
  const actions = document.createElement("div");
  actions.className = "quantity-control";
  const minus = document.createElement("button");
  minus.type = "button";
  minus.textContent = "−";
  minus.setAttribute("aria-label", `减少${item.name}数量`);
  minus.addEventListener("click", () => updateQuantity(item.productId, item.specId, -1));
  const quantity = document.createElement("span");
  quantity.textContent = item.quantity;
  const plus = document.createElement("button");
  plus.type = "button";
  plus.textContent = "+";
  plus.setAttribute("aria-label", `增加${item.name}数量`);
  plus.addEventListener("click", () => updateQuantity(item.productId, item.specId, 1));
  actions.append(minus, quantity, plus);
  description.append(name, spec, price);
  row.append(image, description, actions);
  return row;
}

function updateQuantity(productId, specId, delta) {
  const item = state.cart.find((row) => row.productId === productId && row.specId === specId);
  if (!item) return;
  item.quantity += delta;
  if (item.quantity <= 0) state.cart = state.cart.filter((row) => row !== item);
  else item.quantity = Math.min(99, item.quantity);
  renderCart();
}

function fillCart(target) {
  target.replaceChildren();
  if (!state.cart.length) {
    const empty = document.createElement("p");
    empty.className = "cart-empty";
    empty.innerHTML = "还没有选中商品<br>挑件喜欢的放进来吧。";
    target.append(empty);
    return;
  }
  state.cart.forEach((item) => target.append(createCartRow(item)));
}

function renderCart() {
  fillCart(cartItems);
  fillCart(mobileCartItems);
  const count = totalQuantity();
  const total = money(totalPrice());
  document.querySelector("#headerCartCount").textContent = count;
  document.querySelector("#asideCartCount").textContent = `${count} 件`;
  document.querySelector("#cartTotal").textContent = total;
  document.querySelector("#mobileCartTotal").textContent = total;
  document.querySelector("#checkoutButton").disabled = !count;
  document.querySelector("#mobileCheckout").disabled = !count;
}

function showCart() {
  if (!window.matchMedia("(max-width: 680px)").matches) {
    document.querySelector(".cart-aside").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  document.querySelector("#mobileCart").classList.add("open");
  document.querySelector("#cartBackdrop").classList.add("visible");
}

function hideCart() {
  document.querySelector("#mobileCart").classList.remove("open");
  document.querySelector("#cartBackdrop").classList.remove("visible");
}

function showCheckout() {
  if (!state.cart.length) return;
  const lines = document.querySelector("#checkoutLines");
  lines.replaceChildren();
  state.cart.forEach((item) => {
    const row = document.createElement("div");
    row.className = "checkout-line";
    const name = document.createElement("span");
    name.textContent = `${item.name} · ${item.specName} × ${item.quantity}`;
    const price = document.createElement("strong");
    price.textContent = `¥${money(item.price * item.quantity)}`;
    row.append(name, price);
    lines.append(row);
  });
  document.querySelector("#checkoutTotal").textContent = money(totalPrice());
  document.querySelector("#checkoutModal").classList.add("open");
  document.querySelector("#checkoutModal").setAttribute("aria-hidden", "false");
  hideCart();
}

function hideCheckout() {
  document.querySelector("#checkoutModal").classList.remove("open");
  document.querySelector("#checkoutModal").setAttribute("aria-hidden", "true");
}

document.querySelector("#openCart").addEventListener("click", showCart);
document.querySelector("#closeCart").addEventListener("click", hideCart);
document.querySelector("#cartBackdrop").addEventListener("click", hideCart);
document.querySelector("#checkoutButton").addEventListener("click", showCheckout);
document.querySelector("#mobileCheckout").addEventListener("click", showCheckout);
document.querySelector("#closeCheckout").addEventListener("click", hideCheckout);
document.querySelector(".checkout-scrim").addEventListener("click", hideCheckout);
document.querySelector("#previewDone").addEventListener("click", hideCheckout);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideCart();
    hideCheckout();
  }
});

async function loadStore() {
  try {
    const response = await fetch("/api/products");
    if (!response.ok) throw new Error("暂时无法加载商品，请稍后刷新");
    state.products = await response.json();
    renderProducts();
  } catch (error) {
    productGrid.replaceChildren();
    const message = document.createElement("p");
    message.className = "store-loading";
    message.textContent = error.message;
    productGrid.append(message);
  }
}

renderCart();
loadStore();
