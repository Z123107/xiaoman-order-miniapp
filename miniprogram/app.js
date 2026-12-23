App({
  globalData: {
    apiBase: "https://replace-with-your-https-domain.example.com",
    token: ""
  },

  request(path, options = {}, retried = false) {
    const header = { "content-type": "application/json", ...(options.header || {}) };
    if (this.globalData.token) header.Authorization = `Bearer ${this.globalData.token}`;
    return new Promise((resolve, reject) => {
      wx.request({
        url: `${this.globalData.apiBase}${path}`,
        ...options,
        header,
        success: (response) => {
          if (response.statusCode >= 200 && response.statusCode < 300) {
            resolve(response.data);
          } else if (response.statusCode === 401 && !retried && path !== "/api/auth/wechat") {
            this.globalData.token = "";
            wx.removeStorageSync("sessionToken");
            this.ensureLogin()
              .then(() => this.request(path, options, true))
              .then(resolve, reject);
          } else {
            reject(new Error(response.data?.error || `请求失败 (${response.statusCode})`));
          }
        },
        fail: reject
      });
    });
  },

  async ensureLogin() {
    if (this.globalData.token) return this.globalData.token;
    const cached = wx.getStorageSync("sessionToken");
    if (cached) {
      this.globalData.token = cached;
      return cached;
    }
    const login = await new Promise((resolve, reject) => wx.login({ success: resolve, fail: reject }));
    const session = await this.request("/api/auth/wechat", { method: "POST", data: { code: login.code } });
    this.globalData.token = session.token;
    wx.setStorageSync("sessionToken", session.token);
    return session.token;
  },

  showError(error) {
    wx.showToast({ title: error?.message || "操作失败，请稍后重试", icon: "none", duration: 2800 });
  }
});
