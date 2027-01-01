/**
 * 智能检索与深度思考过程回归（不访问外网、不调用模型）：
 *   ① 查询理解：中文分词、疑问词清理、中英翻译、缩写展开、敏感内容过滤与多轮查询规划
 *   ② 结果评估：核心词覆盖、标题/正文加权、权威域名加成、去重排序
 *   ③ 搜索页解析：Bing RSS / Bing HTML / DuckDuckGo HTML（含广告过滤与跳转解码）
 *   ④ 检索流水线：自适应多轮、文档兜底、并行阅读、事件轨迹与 smartSearch 合并
 *   ⑤ 思考过程：引擎增量解析、SSE 协议与前端接线、状态文案与会话密文持久化
 * 用法：node tools/check-ai-search-thinking.js
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'judge-reasoning-'));
process.env.PYEXAM_DATA_DIR = dir;

const {
  queryPlan, searchTerms, extractKeywords, sanitizeQuestion, preprocessQuery,
  evaluateResult, rankResults, parseResults, parseDuckDuckGo, parseBingVideos, parsePageMetadata,
  parseWikipedia, parseMdn, followUpQueries,
  detectModalities, detectMediaType, sourceTrust, publicUrl, normalizeResult, readSource, documentation,
} = await import('../server/ai-web.js');
const { onlineSearch, smartSearch } = await import('../server/ai-search.js');
const { streamDelta, reasoningOf, searchSettings, thinkingPolicy, thinkingProfile, fitPromptForContext, aiManagement, manageAI } = await import('../server/ai-engine.js');
const { reasoningStatus } = await import('../public/js/ai-reasoning.js');

/* ① 查询理解 */
const greedy = queryPlan('请解释贪心算法的定义');
assert.deepEqual(greedy.keywords, ['贪心算法', '定义'], '疑问词/客套词应被清理且保留意图词');
assert.deepEqual(greedy.core, ['贪心算法']);
assert.equal(greedy.queries[0], '贪心算法 定义');
assert.ok(greedy.queries.some(q => /greedy algorithm definition/i.test(q)), '应生成英文查询');
assert.ok(greedy.queries.some(q => /官方文档/.test(q)), '应生成文档导向查询');
assert.ok(greedy.info.some(item => item.text === '贪心算法' && item.weight === 3 && !item.intent));
assert.ok(greedy.info.some(item => item.text === '定义' && item.intent));

const maze = queryPlan('如何用队列找迷宫最短路');
assert.deepEqual(maze.keywords, ['队列', '迷宫', '最短路'], '中文应按领域词表分词，而不是整句作为一个关键词');
assert.ok(!maze.queries[0].includes('如何'));
assert.ok(maze.english.includes('queue'));

const py = queryPlan('Python 的 bisect_left 怎么用');
assert.deepEqual(py.keywords, ['python', 'bisect_left']);
assert.equal(py.queries[0], 'python bisect_left');
assert.ok(py.keywords.every(word => word === word.toLowerCase()));

const tle = queryPlan('什么是 TLE');
assert.ok(/tle/i.test(tle.queries[0]) && /超时/.test(tle.queries[0]), '中文提问中的缩写应保留原词并补充中文术语作为首选查询');
assert.ok(tle.queries.some(q => /time limit exceeded/i.test(q)), '英文完整术语应作为后续查询');
assert.ok(tle.info.some(item => item.text === 'time limit exceeded'), '缩写完整术语应参与结果打分');
assert.ok(tle.info.some(item => item.text === '超时' && item.cjk), '缩写对应的中文术语也应参与结果打分');

const bfs = queryPlan('BFS 和 DFS 的区别');
assert.ok(/bfs/i.test(bfs.queries[0]) && /dfs/i.test(bfs.queries[0]) && /广度优先搜索/.test(bfs.queries[0]) && /深度优先搜索/.test(bfs.queries[0]) && /区别/.test(bfs.queries[0]), '中文提问中的缩写应保留原词并补充中文标准术语');
assert.ok(bfs.queries.some(q => /breadth first search depth first search difference/i.test(q)), '应同时生成英文完整术语查询');
assert.ok(bfs.verifyQueries.some(q => /bfs dfs/i.test(q) && /原理/.test(q)), '验证查询应沿用用户原始缩写');
const followPlan = queryPlan('讲解DFS 讲解BFS');
assert.ok(/dfs/i.test(followPlan.queries[0]) && /bfs/i.test(followPlan.queries[0]) && /深度优先搜索/.test(followPlan.queries[0]), '追问拼接后的缩写问题也应先保留原词再补中文术语');
assert.ok(!/^depth first search/i.test(followPlan.queries[0]), '不应只生成英文长短语作为首轮查询');
assert.equal(preprocessQuery('ＤＦＳ　和　ＢＦＳ？'), 'DFS 和 BFS?', '预处理应统一全角字符并压缩空白');
assert.deepEqual(queryPlan('ＤＦＳ　和　ＢＦＳ？').keywords, ['dfs', 'bfs'], '全角输入经预处理后应正确抽取关键词');

const mixed = queryPlan('为什么我的程序 WA 了');
assert.ok(mixed.keywords.includes('程序') && mixed.keywords.includes('wa'));
assert.ok(!mixed.keywords.includes('我的'), '纯虚词片段不应成为关键词');
assert.ok(mixed.queries.some(q => /wrong answer/i.test(q)));

const sensitive = extractKeywords('password=SuperSecret123456\n请解释贪心算法的定义');
assert.ok(!sensitive.includes('supersecret123456') && !sensitive.includes('password'), '含密码/令牌的行不应进入检索');
assert.ok(sensitive.includes('贪心算法'));
assert.ok(!sanitizeQuestion('联系 a@b.com 或访问 https://example.com/x 查看').includes('a@b.com'));
assert.deepEqual(searchTerms('请解释贪心算法的定义').slice(0, 2), ['贪心算法 定义', 'greedy algorithm definition']);
assert.ok(documentation(greedy).some(doc => /OI Wiki/.test(doc.title) && /oi-wiki\.org\/basic\/greedy/.test(doc.url)));
assert.ok(documentation(queryPlan('动态规划背包问题')).some(doc => /knapsack/i.test(doc.url)), '内置文档应覆盖背包问题');
assert.ok(documentation(queryPlan('前缀和与差分怎么用')).some(doc => /prefix-sum/.test(doc.url)), '内置文档应覆盖前缀和');
assert.ok(documentation(queryPlan('Python heapq 怎么用')).some(doc => /docs\.python\.org\/3\/library\/heapq\.html/.test(doc.url)), 'Python 标准库模块应有官方文档兜底');
assert.ok(documentation(greedy).length >= 1, '贪心问题应能匹配内置参考文档');
assert.ok(documentation(queryPlan('动态规划背包问题')).length >= 2, '内置文档库应可按主题返回多条参考');

// 多模态查询规划：视频/图片/音频意图识别、媒体查询与验证查询
const videoPlan = queryPlan('贪心算法的视频教程');
assert.deepEqual(videoPlan.modalities, ['video']);
assert.equal(videoPlan.queries[0], '贪心算法 视频教程');
assert.ok(videoPlan.queries.some(q => /^site:bilibili\.com/.test(q)), '视频意图应生成视频站点查询');
assert.ok(videoPlan.queries.some(q => /greedy algorithm video tutorial/i.test(q)), '视频意图应生成英文视频查询');
assert.ok(videoPlan.verifyQueries.length >= 1 && videoPlan.info.some(item => item.text === 'video' && item.intent));
const imagePlan = queryPlan('用流程图讲解二分查找');
assert.ok(imagePlan.modalities.includes('image'));
assert.ok(imagePlan.queries.some(q => /示意图|图解/.test(q)), '图片意图应生成图解类查询');
const audioPlan = queryPlan('推荐贪心算法播客');
assert.deepEqual(audioPlan.modalities, ['audio']);
assert.equal(audioPlan.queries[0], '贪心算法 播客');
assert.equal(detectModalities('请解释贪心算法的定义').length, 0, '普通文本问题不应误判为多模态');
assert.ok(documentation(queryPlan('Python bisect_left 怎么用')).some(doc => /docs\.python\.org\/3\/library\/bisect\.html/.test(doc.url)));

/* 多引擎解析与深度研究补充查询 */
const wikiParsed = parseWikipedia({ query: { pages: {
  '2': { index: 2, title: '贪心算法', fullurl: 'https://zh.wikipedia.org/wiki/贪心算法', extract: '贪心算法每一步选择当前最优。' },
  '1': { index: 1, title: '动态规划', fullurl: 'https://zh.wikipedia.org/wiki/动态规划', extract: '动态规划保存子问题解。' },
} } }, 'zh.wikipedia.org');
assert.equal(wikiParsed.length, 2);
assert.equal(wikiParsed[0].title, '动态规划', '维基结果应按搜索排序 index 返回');
assert.ok(wikiParsed[0].url.includes('zh.wikipedia.org') && wikiParsed[0].part === '百科条目');
const mdnParsed = parseMdn({ documents: [{ title: 'Array', mdn_url: '/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Array', summary: 'JavaScript 数组对象' }] });
assert.equal(mdnParsed.length, 1);
assert.equal(mdnParsed[0].url, 'https://developer.mozilla.org/zh-CN/docs/Web/JavaScript/Reference/Global_Objects/Array');
assert.equal(mdnParsed[0].part, '官方文档');
const compareFollow = followUpQueries(queryPlan('BFS 和 DFS 的区别'), []);
assert.ok(compareFollow.some(q => /对比|适用场景/.test(q)), '对比类问题应补充适用场景检索');
const errorFollow = followUpQueries(queryPlan('为什么我的程序报错 WA'), []);
assert.ok(errorFollow.some(q => /原因|解决/.test(q)), '报错类问题应补充原因与解决检索');
const greedyFollow = followUpQueries(greedy, []);
assert.ok(greedyFollow.some(q => /site:oi-wiki\.org|原理|局限/.test(q)), '缺少官方来源时应补充权威站点或验证角度');

/* ⑥ 深度思考任务画像 */
assert.equal(thinkingProfile({ task: 'debug', prompt: '为什么这段代码报错越界' }).id, 'code');
assert.equal(thinkingProfile({ task: 'hint', prompt: '动态规划背包状态怎么设' }).id, 'algorithm');
assert.equal(thinkingProfile({ task: 'proof', prompt: '校对题面的歧义' }).id, 'proof');
assert.equal(thinkingProfile({ task: 'knowledge', prompt: '比较两个来源' }).id, 'research');
assert.ok(thinkingProfile({ task: 'free', prompt: '解释贪心算法' }).checklist.includes('不变量') || thinkingProfile({ task: 'free', prompt: '解释贪心算法' }).checklist.includes('样例'));
const debugPolicy = thinkingPolicy({ thinking: 'high', task: 'debug', maxTokens: 2000 }, 'deepseek-coder-v2');
assert.ok(debugPolicy.guide.includes('多角度验证') && debugPolicy.guide.includes('复现步骤'), '非原生思考模型应附加任务专属检查清单');
assert.equal(debugPolicy.profile, 'code');
const nativeDebug = thinkingPolicy({ thinking: 'high', task: 'debug', maxTokens: 2000 }, 'advanced');
assert.equal(nativeDebug.enabled, true);
assert.ok(nativeDebug.checklist.includes('复现步骤'), '原生思考模型也应输出任务清单供提示注入');
assert.equal(nativeDebug.budget, 1200);
assert.equal(thinkingProfile({ task: 'free', question: '讲解BFS', prompt: '系统规则里包含代码、算法、命题与校对', material: '【用户问题】讲解BFS' }).id, 'algorithm', '思考画像应聚焦本轮问题，不被系统提示词里的通用词带偏');
const highRatio = thinkingPolicy({ thinking: 'high', maxTokens: 2200 }, 'advanced');
assert.ok(2200 - highRatio.budget >= 660, '思考占比再高也要为正文保留至少约 30% 的输出预算');

/* ② 结果评估与排序 */
const goodItems = [
  { title: '贪心算法详解：从入门到精通 - 知乎', url: 'https://zhuanlan.zhihu.com/p/1', kind: 'zhuanlan.zhihu.com', text: '贪心算法（Greedy Algorithm）是一种在每一步选择中都采取当前最优选择的算法，其定义是……' },
  { title: '算法导论笔记', url: 'https://blog.example.com/a', kind: 'blog.example.com', text: '本文讨论贪心与动态规划的区别，贪心算法每次选择局部最优，适合具备贪心选择性质的问题。' },
  { title: '排序算法总结', url: 'https://example.com/sort', kind: 'example.com', text: '冒泡排序、快速排序、归并排序的时间复杂度对比。' },
  { title: '算法竞赛入门', url: 'https://example.com/algo', kind: 'example.com', text: '算法很重要，学习算法要多做题。' },
  { title: '贪心算法详解：从入门到精通 - 知乎', url: 'https://zhuanlan.zhihu.com/p/2', kind: 'zhuanlan.zhihu.com', text: '重复标题的镜像页，贪心算法定义。' },
  { title: '重复链接', url: 'https://zhuanlan.zhihu.com/p/1?utm_source=feed', kind: 'zhuanlan.zhihu.com', text: '同一链接带跟踪参数，贪心算法定义。' },
];
const ranked = rankResults(greedy, goodItems);
assert.deepEqual(ranked.map(item => item.title), ['贪心算法详解：从入门到精通 - 知乎', '算法导论笔记'], '应过滤无关结果并按综合分排序，同时按 URL/标题去重');
assert.ok(ranked[0].score > ranked[1].score);
assert.equal(new URL(ranked[0].url).searchParams.has('utm_source'), false, '规范化 URL 应移除跟踪参数');
const authority = rankResults(greedy, [
  { title: '贪心算法与贪心策略详解', url: 'https://random-blog.example/g', kind: 'random-blog.example', text: '贪心算法的定义，greedy algorithm' },
  { title: '贪心算法与贪心策略详解', url: 'https://docs.python.org/3/glossary.html', kind: 'docs.python.org', text: '贪心算法的定义，greedy algorithm' },
]);
assert.ok(authority.length === 1 && authority[0].kind === 'docs.python.org' && authority[0].score > 6, '标题去重时保留权威站点的高分结果');
const singleWord = evaluateResult({ title: '排序算法总结', kind: 'example.com', text: '贪心算法的定义' }, greedy);
assert.equal(singleWord.relevant, true);
const irrelevant = evaluateResult({ title: '算法竞赛入门', kind: 'example.com', text: '算法很重要' }, greedy);
assert.equal(irrelevant.relevant, false, '只命中泛词「算法」的结果不应视为相关');
assert.equal(normalizeResult({ title: 'x', url: 'http://insecure.example/a' }), null, '非 https 结果应丢弃');
assert.equal(normalizeResult({ title: 'x', url: 'https://127.0.0.1/a' }), null, 'IP 结果应丢弃');
assert.ok(publicUrl('https://example.com/a#frag').href === 'https://example.com/a');
assert.ok(documentation(greedy).length >= 1);

/* ③ 搜索页解析 */
const rss = `<?xml version="1.0"?><rss version="2.0"><channel><title>必应</title>
<item><title>贪心算法 - 维基百科</title><link>https://zh.wikipedia.org/wiki/Greedy</link><description>贪心算法是一种算法</description></item>
<item><title>Bad</title><link>https://www.bing.com/x</link><description>skip</description></item></channel></rss>`;
const rssItems = parseResults(rss);
assert.equal(rssItems.length, 1);
assert.equal(rssItems[0].kind, 'zh.wikipedia.org');
assert.equal(parseResults('<html><li class="b_algo"><h2><a href="https://example.com/a">Example</a></h2><p>Summary</p></li></html>').length, 1);
const ddgHtml = `<div class="result results_links web-result"><div class="links_main">
  <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Foi-wiki.org%2Fbasic%2Fgreedy%2F">贪心算法 · OI Wiki</a></h2>
  <a class="result__snippet">Greedy algorithm tutorial</a></div></div>
  <div class="result result--ad"><h2 class="result__title"><a class="result__a" href="https://ads.example.com/x">Ad</a></h2></div>`;
const ddg = parseDuckDuckGo(ddgHtml);
assert.equal(ddg.length, 1, 'DuckDuckGo 解析应跳过广告');
assert.equal(ddg[0].url, 'https://oi-wiki.org/basic/greedy/');
assert.equal(ddg[0].title, '贪心算法 · OI Wiki');

// 视频垂直结果解析（Bing vrhm JSON 属性）
const vrhm = JSON.stringify({ vt: '零基础学习贪心算法详细教程', murl: 'https://www.bilibili.com/video/BV1demo', purl: 'https://www.bilibili.com/video/BV1demo', du: '16:27', desc: '贪心算法视频讲解' }).replace(/"/g, '&quot;');
const videoItems = parseBingVideos(`<div class="vrhdata" vrhm="${vrhm}"></div>`);
assert.equal(videoItems.length, 1);
assert.equal(videoItems[0].title, '零基础学习贪心算法详细教程');
assert.equal(videoItems[0].mediaType, 'video');
assert.equal(videoItems[0].kind, 'www.bilibili.com');
assert.ok(videoItems[0].text.includes('时长 16:27'));

// 网页元信息：多模态媒体地址、发布时间与描述
const videoMeta = parsePageMetadata('<html><head><title>贪心算法视频_教学</title><meta property="og:type" content="video.other"><meta property="og:video" content="https://video.example.com/lesson.mp4"><meta property="article:published_time" content="2025-03-18T10:00:00Z"><meta name="description" content="本视频讲解贪心算法的定义与例题"></head><body><video src="https://cdn.example.com/lesson.mp4"></video></body></html>');
assert.equal(videoMeta.mediaType, 'video');
assert.equal(videoMeta.mediaUrl, 'https://video.example.com/lesson.mp4');
assert.equal(videoMeta.publishedAt, '2025-03-18');
assert.ok(videoMeta.description.includes('贪心算法'));
const imageMeta = parsePageMetadata('<meta property="og:type" content="image"><meta property="og:image" content="https://img.example.com/greedy.png"><title>贪心算法流程图</title>');
assert.equal(imageMeta.mediaType, 'image');
assert.equal(imageMeta.mediaUrl, 'https://img.example.com/greedy.png');
const audioMeta = parsePageMetadata('<audio src="https://cdn.example.com/podcast.mp3"></audio>');
assert.equal(audioMeta.mediaType, 'audio');
assert.equal(audioMeta.audio, 'https://cdn.example.com/podcast.mp3');

// 媒体类型识别与来源可信度分层
assert.equal(detectMediaType('https://www.bilibili.com/video/BV1x', '贪心算法', ''), 'video');
assert.equal(detectMediaType('https://www.xiaoyuzhoufm.com/episode/1', '贪心算法播客', ''), 'audio');
assert.equal(detectMediaType('https://unsplash.com/photos/a', 'greedy diagram', ''), 'image');
assert.equal(detectMediaType('https://example.com/a', '贪心算法图解', ''), 'image');
assert.equal(detectMediaType('https://example.com/a', '贪心算法详解', ''), 'article');
assert.equal(sourceTrust({ kind: 'docs.python.org', part: '官方文档' }), 'official');
assert.equal(sourceTrust({ kind: 'oi-wiki.org', part: '参考文档' }), 'authoritative');
assert.equal(sourceTrust({ kind: 'blog.csdn.net', part: '搜索摘要' }), 'community');
assert.equal(sourceTrust({ kind: 'share', part: '共享资料' }), 'general');
assert.equal(sourceTrust({ kind: '共享资料', part: 1 }), 'knowledge');
const mediaRank = rankResults(videoPlan, [
  { title: '贪心算法详解', url: 'https://example.com/greedy', kind: 'example.com', text: '贪心算法的定义与原理' },
  { title: '零基础学习贪心算法详细教程', url: 'https://www.bilibili.com/video/BV1demo', kind: 'www.bilibili.com', text: '贪心算法视频教程' },
]);
assert.equal(mediaRank[0].mediaType, 'video', '显式请求视频时视频来源应排到前面');
assert.ok(mediaRank[0].score > mediaRank[1].score);
assert.ok(normalizeResult({ title: '贪心算法', url: 'https://example.com/a', publishedAt: '2024年5月3日', text: '' }).publishedAt === '2024-05-03');

/* ④ 检索流水线（注入离线检索器与阅读器） */
const plans = queryPlan('请解释贪心算法的定义');
const sampleHits = [
  { title: '贪心算法详解：从入门到精通 - 知乎', url: 'https://zhuanlan.zhihu.com/p/1', kind: 'zhuanlan.zhihu.com', text: '贪心算法（Greedy Algorithm）是一种在每一步选择当前最优的算法，其定义是……' },
  { title: '贪心算法（Greedy Algorithm）定义与证明 - 博客园', url: 'https://www.cnblogs.com/a/1', kind: 'www.cnblogs.com', text: '贪心算法的定义：通过局部最优选择达到全局最优，需要证明贪心选择性质。' },
  { title: '算法设计与分析：贪心算法和动态规划的区别', url: 'https://blog.example.com/g', kind: 'blog.example.com', text: '贪心算法每次做出局部最优决策，动态规划保存子问题解。' },
  { title: '贪心算法经典例题 - 菜鸟教程', url: 'https://www.runoob.com/greedy', kind: 'www.runoob.com', text: '贪心算法每一步都选取当前最优解，经典例子包括活动安排与找零问题。' },
  { title: '排序算法总结', url: 'https://example.com/sort', kind: 'example.com', text: '冒泡排序、快速排序、归并排序的时间复杂度。' },
];
const fakeRead = async (item, plan) => (/oi-wiki|zhihu|cnblogs/.test(item.url)
  ? { ...item, part: '网页正文', text: '贪心算法（Greedy Algorithm）是一种算法设计策略，其定义是每一步都选择当前状态下的最优解。' }
  : item);
{
  const calls = [];
  const events = [];
  const result = await onlineSearch('请解释贪心算法的定义', false, undefined, event => events.push(event), {
    search: async query => { calls.push(query); return sampleHits; },
    readSource: fakeRead,
    qa: async () => [],
  });
  assert.equal(calls.length, 1, '首轮相关结果已达目标数量时应提前结束后续查询');
  assert.equal(calls[0], '贪心算法 定义');
  assert.ok(events.some(e => e.stage === 'query' && e.label === '第 1 轮检索 · 贪心算法 定义'));
  assert.ok(events.some(e => e.stage === 'results' && e.label === '已找到 4 条相关网页'));
  assert.ok(events.some(e => e.stage === 'reading' && /正在阅读 3 个网页/.test(e.label)));
  assert.ok(events.some(e => e.stage === 'read' && /已阅读 \d 个网页/.test(e.label)));
  assert.ok(result.hits.length >= 3 && result.note.includes('网页'));
  const body = result.hits.filter(item => item.part === '网页正文');
  assert.ok(body.length >= 2, '应阅读并抽取网页正文段落');
  assert.ok(result.hits.every(item => item.text), '引用的网页结果必须有正文或摘要');
  assert.ok(result.hits.some(item => item.title.includes('OI Wiki')), '应包含内置参考文档兜底');
}
{
  const calls = [];
  const events = [];
  const result = await onlineSearch('请解释贪心算法的定义', false, undefined, event => events.push(event), {
    search: async query => {
      calls.push(query);
      return /greedy/i.test(query) ? sampleHits.slice(0, 3) : [];
    },
    readSource: fakeRead,
    qa: async () => [],
  });
  assert.equal(calls.length, 2, '首轮无结果时应自动切换到英文查询');
  assert.ok(calls[0] === '贪心算法 定义' && /greedy algorithm/i.test(calls[1]));
  assert.ok(events.some(e => e.stage === 'query' && /第 2 轮检索/.test(e.label)));
  assert.ok(result.hits.length >= 3);
}
{
  const events = [];
  const result = await onlineSearch('请解释贪心算法的定义', false, undefined, event => events.push(event), {
    search: async () => { throw Error('offline'); },
    readSource: async item => item,
    qa: async () => [],
  });
  assert.equal(result.hits.length, 0);
  assert.equal(result.note, '搜索服务暂不可用');
  assert.ok(events.some(e => e.stage === 'results' && /未找到相关网页|已找到 0 条/.test(e.label)));
}
{
  const events = [];
  const result = await onlineSearch('完全未知的冷门问题', false, undefined, event => events.push(event), {
    search: async () => [{ title: '无关页面', url: 'https://example.com/x', kind: 'example.com', text: '完全无关的内容' }],
    readSource: async item => item,
    qa: async () => [],
  });
  assert.equal(result.hits.length, 0);
  assert.ok(events.some(e => e.stage === 'results' && e.label.includes('未找到相关网页（已筛选 1 条候选）')), '候选存在但均不相关时应说明已筛选数量');
  assert.equal(result.note, '未找到可引用的网页');
}
{
  const calls = [];
  const events = [];
  const videoHits = [{ title: '零基础学习贪心算法详细教程', url: 'https://www.bilibili.com/video/BV1demo', kind: 'www.bilibili.com', text: '贪心算法视频教程 时长 16:27' }];
  const articleHits = [{ title: '贪心算法详解', url: 'https://example.com/greedy', kind: 'example.com', text: '贪心算法的定义与原理' }];
  const result = await onlineSearch('贪心算法的视频教程', false, undefined, event => events.push(event), {
    search: async query => { calls.push(query); return /bilibili/.test(query) ? videoHits : articleHits; },
    readSource: fakeRead,
    qa: async () => [],
  });
  assert.equal(calls.length, 2, '只有图文结果时应继续执行视频站点查询');
  assert.ok(calls[1].includes('site:bilibili.com'));
  assert.ok(result.hits.some(item => item.mediaType === 'video'), '应返回视频来源并标注类型');
  assert.ok(result.verification && result.verification.media >= 1 && result.verification.total >= 1, '应输出多模态与站点交叉验证统计');
  assert.ok(events.some(event => event.tool === 'media_search'));
  assert.ok(events.some(event => event.stage === 'verify' && /多角度验证/.test(event.label) && event.tool === 'cross_verify'));
  assert.ok(/交叉验证/.test(result.note));
}
{
  const calls = [];
  const events = [];
  const deep = await onlineSearch('请解释贪心算法的定义', true, undefined, event => events.push(event), {
    search: async query => { calls.push(query); return sampleHits; },
    readSource: fakeRead,
    qa: async () => [],
    settings: { rounds: 2, deepRounds: 2, maxSources: 5, deepMaxSources: 8, readPages: 3, deepReadPages: 4, media: true, verify: true, hint: '' },
  });
  assert.ok(calls.some(query => /site:oi-wiki\.org|原理|局限|limitations/i.test(query)), '深入检索应追加补充/验证查询');
  assert.ok(events.some(event => event.tool === 'followup_query' && /补充检索/.test(event.label)), '深入检索应上报补充检索轨迹');
  assert.ok(deep.verification && deep.verification.followups >= 1 && ['high', 'medium', 'low'].includes(deep.verification.confidence), '深入检索应输出补充次数与证据强度');
}
{
  const progress = [];
  const merged = await smartSearch({ id: 'u1' }, { search: 'web' }, '请解释贪心算法的定义', undefined, event => progress.push(event), {
    sourceBrief: async () => [{ title: '贪心算法讲义', kind: '共享资料', part: 1, text: '贪心算法每一步选择局部最优。' }],
    onlineSearch: async () => ({ hits: sampleHits.slice(0, 2), note: '网页 2 条 · 已阅读 1 篇', verification: { total: 2, hosts: 2, official: 0, media: 0, verified: true } }),
    settings: { rounds: 2, deepRounds: 3, maxSources: 5, deepMaxSources: 8, readPages: 3, deepReadPages: 5, media: true, verify: true, hint: '优先近三年官方文档' },
  });
  assert.equal(merged.label, '网页 2 条 · 已阅读 1 篇 · 知识库 1 条');
  assert.equal(merged.sources.length, 3);
  assert.deepEqual(merged.sources.map(item => item.number), [1, 2, 3]);
  assert.ok(progress.some(e => e.stage === 'local') && progress.some(e => e.stage === 'done'));
  assert.ok(merged.context.includes('[1]') && merged.context.includes('[3] 贪心算法讲义'));
  assert.ok(merged.context.includes('只使用真实编号') && merged.context.includes('官方文档'));
  assert.ok(merged.context.includes('多角度验证') && merged.context.includes('通用知识补充'), '检索材料应包含多角度验证与通用知识补充指引');
  assert.ok(merged.context.includes('管理员检索与鉴别要求：优先近三年官方文档'));
  assert.ok(merged.context.includes('已交叉核对'));
  assert.equal(await smartSearch({ id: 'u1' }, {}, '问题'), null, '未开启搜索时应返回 null');
}

/* ⑤ 思考过程解析、SSE 接线与持久化 */
assert.deepEqual(streamDelta({ content: '答案', reasoning_content: '思考内容' }), { content: '答案', reasoning: '思考内容' });
assert.deepEqual(streamDelta({ content: '部分', reasoning: '另一种字段' }), { content: '部分', reasoning: '另一种字段' });
assert.deepEqual(streamDelta({ content: [{ type: 'text', text: '分段' }] }), { content: '分段', reasoning: '' });
assert.equal(reasoningOf({ thinking: 'thinking 字段' }), 'thinking 字段');
assert.equal(reasoningOf({}), '');
assert.equal(reasoningStatus({ streaming: true, hasAnswer: false }), '正在深度思考…');
assert.equal(reasoningStatus({ streaming: true, ms: 2500, hasAnswer: true }), '已深度思考（用时 2.5 秒） · 正在作答…');
assert.equal(reasoningStatus({ streaming: false, ms: 12000, hasAnswer: true }), '已深度思考（用时 12 秒）');

const read = file => readFileSync(file, 'utf8');
const engine = read('server/ai-engine.js');
const providers = read('server/ai-providers.js');
const chatSource = read('server/chat.js');
const tutorSource = read('server/tutor.js');
const apiSource = read('public/js/api.js');
const studioSource = read('public/js/ai-studio.js');
const conversationSource = read('public/js/conversation.js');
const tutorUiSource = read('public/js/tutor.js');
const reasoningUi = read('public/js/ai-reasoning.js');
const tutorCss = read('public/css/tutor.css');
const fittedLong = fitPromptForContext({ prompt: '中'.repeat(12000), maxTokens: 1200 }, 6144);
assert.ok(fittedLong._fitted.trimmed && fittedLong.prompt.length < 12000 && fittedLong.maxTokens >= 64 && fittedLong.maxTokens <= 1200, '超长提示词应被裁剪并收敛输出预算');
assert.ok(fittedLong._fitted.promptTokens + fittedLong.maxTokens <= 6144, '裁剪后提示词与输出预算不得超过上下文窗口');
const fittedShort = fitPromptForContext({ prompt: '短问题', maxTokens: 1200 }, 6144);
assert.equal(fittedShort.maxTokens, 1200);
assert.equal(fittedShort._fitted.trimmed, false);
const fittedTight = fitPromptForContext({
  prompt: '规'.repeat(2600) + '问题：讲解BFS',
  maxTokens: 2200, thinking: 'high', system: '摘'.repeat(160),
  history: [{ role: 'assistant', content: '深'.repeat(700) }, { role: 'user', content: '讲解DFS' }],
}, 6144, 'advanced');
assert.equal(fittedTight.maxTokens, 2200, '上下文紧张时应优先压缩提示词与历史，而不是把输出预算压到几百 Token');
assert.ok(fittedTight.history.length <= 2 && fittedTight._fitted.inputTokens + fittedTight.maxTokens <= 6144, '裁剪后的输入、历史与输出预算之和不得超过窗口');
assert.ok(engine.includes('finishReason') && engine.includes('finish_reason') && engine.includes('因长度限制被截断'), '引擎应检测 finish_reason=length 并自动续写');
assert.ok(providers.includes('finish_reason') && providers.includes('finishReason'), '外部兼容 API 应回传 finish_reason');
assert.ok(chatSource.includes('effectiveWindow - basePromptTokens - maxTokens') && chatSource.includes('contextWindow:effectiveWindow'), '对话应按实际窗口规划历史预算并把窗口传给检索材料压缩');
const mgmt = aiManagement();
assert.equal(mgmt.defaults.context, 8192, '默认上下文应提升到 8K');
assert.equal(mgmt.defaults.maxTokens, 4096, '全局默认最大生成 Token 应提升到 4096');
assert.deepEqual(mgmt.ranges.maxTokens, [512, 8192], '全局最大生成 Token 上限应放宽到 8192');
const fittedBig = fitPromptForContext({ prompt: '中'.repeat(2600) + '问题', maxTokens: 4096, thinking: 'high', system: '摘'.repeat(160), history: [{ role: 'assistant', content: '深'.repeat(700) }, { role: 'user', content: '讲解DFS' }] }, 8192, 'advanced');
assert.equal(fittedBig.maxTokens, 4096, '8K 窗口下应能完整预留 4096 输出预算');
assert.ok(fittedBig._fitted.inputTokens + fittedBig.maxTokens <= 8192, '8K 窗口输入与输出预算之和不得超过窗口');
assert.ok(studioSource.includes('max="8192"') && conversationSource.includes('max="8192"') && tutorUiSource.includes('max="8192"'), '前端最大 Token 输入应放宽到 8192');
assert.ok(chatSource.includes('value > 8192') && tutorSource.includes('value>8192') && tutorSource.includes('value<128||value>8192'), '对话与助教接口应接受最高 8192 的最大 Token');
assert.ok(chatSource.includes('maxTokens,3200') || chatSource.includes('maxTokens,3200'), '深度思考开关应提升默认输出上限');
assert.ok(engine.includes("delta.reasoning") && engine.includes('reasoning_budget_tokens'), '引擎应解析流式 reasoning 增量');
assert.ok(engine.includes('Array.isArray(generated)?generated') && engine.includes('String(generated?.content'), '非 HTTP 推理（RAG/教学工具）应原样保留数组结果，HTTP 结果才读取 content');
assert.ok(providers.includes('reasoning_content') && providers.includes('onReasoning'), '外部兼容 API 应支持思考内容');
assert.ok(chatSource.includes("type: 'reasoning'") && chatSource.includes('onReasoning: text => send'), '对话 SSE 应推送 reasoning 事件');
assert.ok(chatSource.includes('reasoningMs') && chatSource.includes('MAX_REASONING'), '思考过程与耗时应持久化');
assert.ok(tutorSource.includes("type:'reasoning'") && tutorSource.includes('onReasoning'), '助教流式接口应推送思考过程');
assert.ok(apiSource.includes("event.type==='reasoning'") && apiSource.includes('onReasoning'), '前端流式请求应分发 reasoning 事件');
assert.ok(studioSource.includes('onReasoning: chunk') && studioSource.includes('upsertReasoning(target') && studioSource.includes('renderReasoning(content,msg)'), 'AI 工作台应实时渲染并回放思考过程');
assert.ok(conversationSource.includes('onReasoning: chunk') && conversationSource.includes('renderReasoning(content,msg)'), 'AI 对话面板应展示思考过程');
assert.ok(tutorUiSource.includes('upsertReasoning(answer') && tutorUiSource.includes('removeReasoning(answer)'), '旧助教面板应展示思考过程');
assert.ok(reasoningUi.includes('ai-reasoning-body') && reasoningUi.includes('正在深度思考…') && reasoningUi.includes('已深度思考'), '思考块组件应包含状态与内容');
assert.ok(tutorCss.includes('.ai-reasoning-body') && tutorCss.includes('.ai-reasoning.is-thinking'), '思考块样式应存在');
const codeUi = read('public/js/ai-code.js');
assert.ok(reasoningUi.includes('block.open = !!state.streaming') && reasoningUi.includes('if (!state.streaming && wasStreaming) block.open = false'), '思考块应在流式完成后自动折叠、历史默认折叠');
const modesSource = read('public/js/ai-modes.js');
assert.ok(modesSource.includes("result.stage !== 'done'") && modesSource.includes('panel.open = live ? (previous?.open ?? true) : false'), '检索面板应在完成后默认折叠、进行中保持展开');
assert.ok(codeUi.includes('enhanceCodeBlocks') && codeUi.includes('cm-tok-keyword') && codeUi.includes('ai-code-copy') && codeUi.includes('lineNumbers'), '对话代码块应升级为带行号、语法着色与复制按钮的只读编辑器');
assert.ok(studioSource.includes('enhanceCodeBlocks(target)') && conversationSource.includes('enhanceCodeBlocks(content)') && tutorUiSource.includes('enhanceCodeBlocks(answer)'), '工作台、对话面板与旧助教应接入代码块增强');
assert.ok(tutorCss.includes('.ai-code {') && tutorCss.includes('.ai-code-copy') && tutorCss.includes('.ai-code-body .cm-editor'), '代码块编辑器样式应存在');

/* 会话密文持久化后读取 reasoning 与 reasoningMs */
const vault = await import('../server/vault.js');
await vault.initVault();
const { chat } = await import('../server/chat.js');
writeFileSync(path.join(dir, 'ai-chats.json'), JSON.stringify([{
  id: 'chat-r', owner: 'u-r', title: vault.sealText('贪心算法'),
  createdAt: 1000, updatedAt: 2000, pinned: false, archived: false, summary: vault.sealText(''), summaryCount: 0,
  settings: { task: 'free', model: 'auto', strength: 'deep', temperature: null, maxTokens: null, context: null, thinking: 'high', summaryOnly: true },
  messages: [
    { id: 'u1', role: 'user', text: vault.sealText('请解释贪心算法'), at: 1001, task: 'free', strength: 'deep' },
    { id: 'a1', role: 'assistant', text: vault.sealText('贪心算法是……'), at: 1002, task: 'free', strength: 'deep', model: 'advanced', ms: 9000,
      reasoning: vault.sealText('先分析问题：用户想了解贪心算法的定义。'), reasoningMs: 2500, ctx: { thinking: { level: 'high', native: true, enabled: true, budget: 495, guide: '' }, knowledge: 0 } },
    { id: 'a2', role: 'assistant', text: vault.sealText('旧消息没有思考过程'), at: 1003, task: 'free', strength: 'standard', model: 'advanced' },
  ],
}]), 'utf8');
const got = await chat({ id: 'u-r', role: 'student' }, { action: 'get', id: 'chat-r' });
assert.equal(got[0], 200);
assert.equal(got[1].chat.messages[1].reasoning, '先分析问题：用户想了解贪心算法的定义。');
assert.equal(got[1].chat.messages[1].reasoningMs, 2500);
assert.equal(got[1].chat.messages[1].ctx.thinking.level, 'high');
assert.equal(got[1].chat.messages[2].reasoning, undefined, '旧消息不应凭空出现 thinking 字段');
const disk = readFileSync(path.join(dir, 'ai-chats.json'), 'utf8');
assert.ok(!disk.includes('先分析问题'), '思考过程不应明文落盘');
/* ⑥ 提示词、后台配置与界面接线 */
const { promptFor } = await import('../server/tutor.js');
const freePrompt = promptFor('free', '材料');
assert.ok(freePrompt.includes('相关拓展') && freePrompt.includes('不要因材料未涉及或超出当前题目就拒绝'), '自由对话提示词应允许相关拓展');
assert.ok(freePrompt.includes('简短拒绝') && freePrompt.includes('有边界'), '提示词应对明显无关请求设置边界');
const knowledgePrompt = promptFor('knowledge', '材料');
assert.ok(knowledgePrompt.includes('通用知识补充') && knowledgePrompt.includes('简短拓展'), '知识库任务应允许通用知识补充与简短拓展');
assert.ok(promptFor('hint', '材料').length < 2000, '提示词应保持精炼（含匹配技能）');
const adminUi = read('public/js/ai-management.js');
assert.ok(adminUi.includes('深度思考与联网搜索') && adminUi.includes('aiSearchMedia') && adminUi.includes('aiSearchVerify') && adminUi.includes('aiSearchHint') && adminUi.includes('SEARCH_FIELDS'), '后台应提供深度思考与联网搜索配置');
const modesUi = read('public/js/ai-modes.js');
assert.ok(modesUi.includes('data-depth') && modesUi.includes('深入检索 · 多角度验证') && modesUi.includes('searchDepth') && modesUi.includes('mediaLabel'), '前端应提供深入检索选项与多模态来源展示');

const defaultSettings = searchSettings();
assert.deepEqual(defaultSettings, { rounds: 2, deepRounds: 3, maxSources: 5, deepMaxSources: 8, readPages: 3, deepReadPages: 5, media: true, verify: true, hint: '' });
const highPolicy = thinkingPolicy({ thinking: 'high', maxTokens: 2000 }, 'advanced');
assert.equal(highPolicy.enabled, true);
assert.equal(highPolicy.budget, 1200, '默认高思考预算应为最大 Token 的 60%');
const nonNative = thinkingPolicy({ thinking: 'high', maxTokens: 2000 }, 'deepseek-coder-v2');
assert.equal(nonNative.enabled, false);
assert.ok(nonNative.guide.includes('多角度验证'), '非原生思考模型应获得分步验证指引');
const savedConfig = await manageAI({ action: 'save', config: {
  ...aiManagement().config,
  thinkingHigh: 70, searchRounds: 3, searchDeepRounds: 4, searchSources: 6, searchDeepSources: 10,
  searchReadPages: 4, searchDeepReadPages: 6, searchMedia: false, searchVerify: false, searchHint: '优先近三年官方文档',
} });
assert.equal(savedConfig[0], 200);
assert.deepEqual(searchSettings(), { rounds: 3, deepRounds: 4, maxSources: 6, deepMaxSources: 10, readPages: 4, deepReadPages: 6, media: false, verify: false, hint: '优先近三年官方文档' });
assert.equal(thinkingPolicy({ thinking: 'high', maxTokens: 1000 }, 'advanced').budget, 700, '思考预算占比配置应生效');
assert.equal((await manageAI({ action: 'save', config: { ...aiManagement().config, searchRounds: 9 } }))[0], 400, '非法检索轮数应拒绝');
assert.equal((await manageAI({ action: 'save', config: { ...aiManagement().config, searchHint: '字'.repeat(601) } }))[0], 400, '过长检索要求应拒绝');
assert.equal((await manageAI({ action: 'save', config: { ...aiManagement().config, searchMedia: 'yes' } }))[0], 400, '非法布尔配置应拒绝');
const diskConfig = JSON.parse(readFileSync(path.join(dir, 'ai-config.json'), 'utf8'));
assert.equal(diskConfig.searchHint, '优先近三年官方文档');
assert.equal(diskConfig.searchMedia, false);
assert.equal(diskConfig.thinkingHigh, 70);

rmSync(dir, { recursive: true, force: true });

console.log('智能检索与思考过程回归通过：查询理解/分词/翻译/缩写/多模态/验证规划 15 项、结果评估与排序 10 项、搜索页与元信息解析 8 项、检索流水线与 smartSearch 6 组、思考流/前端接线/持久化 20 项、提示词与配置 12 项');
