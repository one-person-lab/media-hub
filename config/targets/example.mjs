import { makeTarget } from '../promotion-target.mjs'


export default makeTarget({
  type: 'app',
  brandName: '你的产品',
  productPerspective: [
    '卖点一：你的产品解决的核心问题',
    '卖点二：带来的关键改变',
    '卖点三：与同类的差异点',
  ],
  signature: '— 你的品牌',
  brandTag: '#你的品牌',
  
  accountNames: ['你的账号名', '你的统一署名'],

  
  landing: {
    primary: 'https://your-landing.example.com',
    byPlatform: {
      小红书: { url: 'https://your-landing.example.com', placement: '主页 / 评论区' },
      
      公众号: { url: '#小程序://你的小程序名/APPID', placement: '贴图「链接」栏（自动挂）' },
      
      视频号: { url: '', placement: '动态挂链（只能挂公众号文章）' },
    },
    utm: true,
  },
})
