// 模拟官方抖音开放平台 Webhook 推送脚本（仅用于本地联调测试 /api/douyin/webhook）
// 运行方式：node scripts/demo_webhook.mjs
// 按 Ctrl+C 停止

const GATEWAY = process.env.GATEWAY_URL || 'http://127.0.0.1:8787';
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 3200);

const VIEWERS = [
  { sec_openid: 'demo_u_01', nickname: '雨夜飞蛙' },
  { sec_openid: 'demo_u_02', nickname: '阿强坚持住' },
  { sec_openid: 'demo_u_03', nickname: '奶茶不加冰' },
  { sec_openid: 'demo_u_04', nickname: '跑道第一帅' },
  { sec_openid: 'demo_u_05', nickname: '早八不迟到' },
  { sec_openid: 'demo_u_06', nickname: '快乐打工人' },
];

const SEQUENCE = [
  { msgType: 'live_comment', payload: (v) => ({ msg_id: `c_${Date.now()}`, ...v, content: '666', timestamp: Date.now() }) },
  { msgType: 'live_gift', payload: (v) => ({ msg_id: `g_${Date.now()}`, ...v, gift_name: '小心心', gift_num: 1, gift_value: 1, timestamp: Date.now() }) },
  { msgType: 'live_gift', payload: (v) => ({ msg_id: `g_${Date.now()}`, ...v, gift_name: '棒棒糖', gift_num: 1, gift_value: 9, timestamp: Date.now() }) },
  { msgType: 'live_gift', payload: (v) => ({ msg_id: `g_${Date.now()}`, ...v, gift_name: '大啤酒', gift_num: 1, gift_value: 2, timestamp: Date.now() }) },
  { msgType: 'live_gift', payload: (v) => ({ msg_id: `g_${Date.now()}`, ...v, gift_name: '人气票', gift_num: 1, gift_value: 1, timestamp: Date.now() }) },
  { msgType: 'live_gift', payload: (v) => ({ msg_id: `g_${Date.now()}`, ...v, gift_name: '鲜花', gift_num: 1, gift_value: 10, timestamp: Date.now() }) },
];

let idx = 0;

async function pushOnce() {
  const viewer = VIEWERS[idx % VIEWERS.length];
  const step = SEQUENCE[idx % SEQUENCE.length];
  idx += 1;
  const item = step.payload(viewer);
  const res = await fetch(`${GATEWAY}/api/douyin/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Msg-Type': step.msgType,
    },
    body: JSON.stringify([item]),
  });
  const text = await res.text();
  const label = step.msgType === 'live_comment' ? `评论「${item.content}」` : `礼物「${item.gift_name}」`;
  console.log(`[${new Date().toLocaleTimeString()}] ${viewer.nickname} ${label} -> HTTP ${res.status} ${text}`);
}

console.log(`开始模拟官方 Webhook 推送 -> ${GATEWAY}/api/douyin/webhook (间隔 ${INTERVAL_MS}ms，Ctrl+C 停止)`);
await pushOnce();
setInterval(() => {
  pushOnce().catch((err) => console.error('推送失败:', err.message));
}, INTERVAL_MS);
