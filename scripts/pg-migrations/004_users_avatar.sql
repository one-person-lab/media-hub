-- 用户头像：OAuth 登录（微信/Google/GitHub）回来的头像地址，顶栏直接显示
alter table users add column if not exists avatar text;
