/**
 * 测试用登录辅助：让 puppeteer 页面带上一个可用会话。
 *
 * 加了账号体系后，所有 UI 验证脚本都需要先登录，否则页面停在登录闸门、
 * 断言全部超时。这里统一处理，脚本里调一次即可。
 *
 * 用户名固定为 tester；已存在就登录，不存在就注册（首个账号会是管理员）。
 */
const TEST_USER = 'tester';
const TEST_PASS = 'test1234';

/**
 * @param {import('puppeteer').Page} page 已经 goto 到站点根路径的页面
 * @returns {Promise<object|null>} 登录后的用户对象
 */
export async function ensureLogin(page) {
  // 已经登录（比如同一个浏览器上下文里跑过）就直接返回。
  // 注意要带上 Authorization：服务端不再读 Cookie，只认请求头。
  const current = await page.evaluate(async () => {
    try {
      const token = sessionStorage.getItem('pyexam_token');
      const res = await fetch('/api/auth/me', {
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
      return await res.json();
    } catch {
      return null;
    }
  });
  if (current && current.user) return current.user;

  // 先试登录，失败再注册，最后再登录一次
  const result = await page.evaluate(async ({ u, p }) => {
    // 拿到 token 就写进 sessionStorage —— 它是后续请求唯一被承认的凭据
    const post = (path, body) => fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(r => r.json().then(d => {
      if (d && d.token) sessionStorage.setItem('pyexam_token', d.token);
      return { status: r.status, data: d };
    }).catch(() => ({ status: r.status, data: null })));

    let login = await post('/api/auth/login', { username: u, password: p });
    if (login.status === 200) return { ok: true, user: login.data.user, via: 'login' };

    const reg = await post('/api/auth/register', { username: u, password: p });
    if (reg.status === 200) return { ok: true, user: reg.data.user, via: 'register' };

    login = await post('/api/auth/login', { username: u, password: p });
    if (login.status === 200) return { ok: true, user: login.data.user, via: 'login-after-register' };

    return { ok: false, error: reg.data?.error || login.data?.error || 'unknown' };
  }, { u: TEST_USER, p: TEST_PASS });

  if (!result.ok) throw new Error('测试账号登录失败：' + result.error);

  // 登录成功后重新加载，让前端按已登录状态初始化
  await page.reload({ waitUntil: 'domcontentloaded' });
  await new Promise(r => setTimeout(r, 300));
  return result.user;
}

export { TEST_USER, TEST_PASS };
