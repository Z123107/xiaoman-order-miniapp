const app = getApp();

Page({
  data: {
    orderId: "",
    canSubmit: false,
    addressSubmitted: false,
    statusMessage: "正在核实支付状态…",
    form: { recipient: "", phone: "", province: "", city: "", district: "", detail: "" }
  },

  onLoad(query) {
    this.setData({ orderId: query.orderId || "" });
    this.refreshOrder();
  },

  onUnload() { clearTimeout(this.pollTimer); },

  async refreshOrder() {
    if (!this.data.orderId) {
      this.setData({ statusMessage: "找不到订单编号。" });
      return;
    }
    try {
      await app.ensureLogin();
      const order = await app.request(`/api/orders/${this.data.orderId}`);
      if (order.status === "PAID") {
        this.setData({
          canSubmit: !order.address,
          addressSubmitted: Boolean(order.address),
          statusMessage: order.address ? "订单已支付。" : "支付已确认，请填写收货信息。"
        });
        return;
      }
      if (order.status === "SHIPPED") {
        this.setData({ statusMessage: "订单已发货。", addressSubmitted: true });
        return;
      }
      this.setData({ statusMessage: "等待支付平台确认；确认后即可填写收货地址。" });
      this.pollTimer = setTimeout(() => this.refreshOrder(), 2500);
    } catch (error) {
      this.setData({ statusMessage: error.message || "订单状态读取失败，请稍后重试。" });
    }
  },

  onInput(event) {
    const field = event.currentTarget.dataset.field;
    this.setData({ [`form.${field}`]: event.detail.value });
  },

  async submit() {
    try {
      await app.ensureLogin();
      await app.request(`/api/orders/${this.data.orderId}/address`, { method: "POST", data: this.data.form });
      wx.showModal({ title: "提交成功", content: "商家将按此地址为你发货。", showCancel: false, success: () => wx.switchTab({ url: "/pages/shop/index" }) });
    } catch (error) {
      app.showError(error);
    }
  }
});
