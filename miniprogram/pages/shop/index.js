const app = getApp();

Page({
  data: { products: [], loading: true, error: "" },

  onShow() { this.loadProducts(); },

  async loadProducts() {
    this.setData({ loading: true, error: "" });
    try {
      const products = (await app.request("/api/products")).map((product) => ({
        ...product,
        image: `${app.globalData.apiBase}${product.image}`
      }));
      this.setData({ products, loading: false });
    } catch (error) {
      this.setData({ loading: false, error: error.message || "商品加载失败" });
    }
  },

  async chooseSpec(event) {
    const product = this.data.products[event.currentTarget.dataset.index];
    const options = product.specs.map((spec) => `${spec.name}  ¥${Number(spec.price).toFixed(2)}`);
    try {
      const choice = await new Promise((resolve, reject) => wx.showActionSheet({ itemList: options, success: resolve, fail: reject }));
      const spec = product.specs[choice.tapIndex];
      const cart = wx.getStorageSync("cart") || [];
      const existing = cart.find((row) => row.productId === product.id && row.specId === spec.id);
      if (existing) existing.quantity = Math.min(99, existing.quantity + 1);
      else cart.push({ productId: product.id, specId: spec.id, productName: product.name, specName: spec.name, image: product.image, unitPrice: spec.price, quantity: 1 });
      wx.setStorageSync("cart", cart);
      wx.showToast({ title: "已加入购物车", icon: "success" });
    } catch (error) {
      if (error?.errMsg && !error.errMsg.includes("cancel")) app.showError(error);
    }
  }
});
