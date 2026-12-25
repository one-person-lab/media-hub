export default {
  store: {
    loadFail: '数据读取失败，请重试',
    rebuildFail: '数据重建失败',
    stopped: '已停止',
    defaultGroup: '默认分组',
    analysis: {
      subject: '主题',
      hook: '钩子',
      structure: '结构',
      emotion: '情绪',
      mechanism: '机制',
    },
    status: {
      draft: '草稿',
      pending: '待发布',
      published: '已发布',
      void: '作废',
    },
    publishMode: {
      draft: '保存草稿',
      publish: '直接发布',
      schedule: '定时发布',
    },
    intent: {
      value: '不提品牌',
      mixed: '部分页面提品牌',
      promo: '整篇讲品牌',
    },
    login: {
      checkedAt: '检测于 {at}',
      notChecked: '未检测',
      expired: '登录状态已过期',
      redetectTip: '重新检测 · {at}',
      checkFail: '检测失败',
      listFail: '后台列表读取失败',
      dedicatedEnv: '独立环境',
      loggedIn: '已登录',
      checkStale: '检测已过期',
      listRead: '已读取后台列表',
    },
    scoreNote: {
      insufficient: '本篇数据不足，未评分',
      tooFew: '近 10 篇中有数据的不足 5 篇，暂不评分',
    },
    err: {
      noResponse: '服务无响应，请重启应用后重试',
      stopNotDelivered: '停止请求未送达本机服务',
    },
  },
}
