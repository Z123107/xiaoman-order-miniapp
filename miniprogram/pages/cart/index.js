const app = getApp();

Page({
  data: { items: [], total: "0.00", apiBase: "", lastOrderId: "", paying: false },

  onShow() {
    this.setData({ apiBase: app.globalData.apiBase, lastOrderId: wx.getStorageSync("lastOrderId") || "" });
    this.refresh();
  },

  refresh() {
    const items = (wx.getStorageSync("cart") || []).map((item, index) => ({ ...item, key: `${item.productId}-${item.specId}-${index}` }));
    const cents = items.reduce((sum, item) => sum + Math.round(Number(item.unitPrice) * 100) * item.quantity, 0);
    this.setData({ items, total: (cents / 100).toFixed(2) });
  },

  changeQuantity(event) {
    const cart = wx.getStorageSync("cart") || [];
    const index = Number(event.currentTarget.dataset.index);
    cart[index].quantity += Number(event.currentTarget.dataset.delta);
    if (cart[index].quantity <= 0) cart.splice(index, 1);
    if (cart[index] && cart[index].quantity > 99) cart[index].quantity = 99;
    wx.setStorageSync("cart", cart);
    this.refresh();
  },

  async checkout() {
    if (!this.data.items.length || this.data.paying) return;
    this.setData({ paying: true });
    try {
      await app.ensureLogin();
      const order = await app.request("/api/orders", {
        method: "POST",
        data: {
          paymentMethod: "wechat",
          items: this.data.items.map((item) => ({ productId: item.productId, specId: item.specId, quantity: item.quantity }))
        }
      });
      wx.setStorageSync("lastOrderId", order.id);
      const payment = await app.request(`/api/orders/${order.id}/pay/wechat`, { method: "POST", data: {} });
      await new Promise((resolve, reject) => wx.requestPayment({
        ...payment,
        success: resolve,
        fail: reject
      }));
      wx.removeStorageSync("cart");
      this.refresh();
      wx.navigateTo({ url: `/pages/address/index?orderId=${order.id}` });
    } catch (error) {
      app.showError(error);
    } finally {
      this.setData({ paying: false });
    }
  },

  viewLastOrder() {
    wx.navigateTo({ url: `/pages/address/index?orderId=${this.data.lastOrderId}` });
  }
});
