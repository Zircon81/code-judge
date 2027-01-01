export const VIOLATION_LABEL = {
  drop: '外部拖放',
  growth:'相邻提交代码快速增长',
  burst:'单次大段输入（可能为输入法）',
  idle: '连续 5 分钟无输入',
  copy: '复制',
  cut: '剪切',
  paste: '粘贴',
  contextmenu: '右键菜单',
  drag: '拖拽',
  'switch-away': '切换到其他窗口',
  'window-blur': '窗口失焦',
  'exit-fullscreen': '退出全屏',
  /*
   * 开发者工具相关。
   *
   * F12 / Ctrl+Shift+I 在 Chrome 里**拦不住**（浏览器自己处理），
   * 所以这两条只表示「按下了，记一笔」，不代表被阻止了。
   * 措辞上不要说「已拦截」，免得老师以为万无一失。
   */
  'devtools-shortcut': '尝试打开开发者工具',
  /* 这些是拦住了的（Ctrl+U / Ctrl+S / Ctrl+P / F5） */
  'blocked-shortcut': '使用了被禁用的快捷键',
  /* 同一浏览器里还有别的标签页在考试 */
  'multi-tab': '打开了多个考试标签页',
  /* 不同设备 / 不同浏览器同时进入本场考试（服务端在线心跳检测） */
  'multi-device': '多端同时进入考试',
  /* 来源 IP 地理位置偏离校区或跨城突变（腾讯位置服务，仅作监考线索） */
  'geo-anomaly': '地理位置异常（偏离校区/跨城）',
};

