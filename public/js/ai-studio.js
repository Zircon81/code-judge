import {mountModes,displaySearch,citeSources} from './ai-modes.js';
import {traceControl,showTrace} from './ai-trace.js';
import {renderReasoning,upsertReasoning} from './ai-reasoning.js';
/**
 * AI 工作台：全屏 ChatGPT 式多轮对话浮层。
 *
 * 设计要点：
 *   · 左侧为话题列表，右侧为当前话题；每个功能（助教、编程、视觉、知识库、找题、
 *     学习工具、任务中心、教师教学）都是一个话题类型，创建后可持续追问；
 *   · 输入区上方显示自动读取的上下文标签（当前题目/代码、最近提交、错题、掌握度、
 *     学习偏好、知识库、后台教学资料），可逐项移除或整体关闭；
 *   · 可引用其他历史话题（@ 或「引用话题」按钮）作为针对性对话的上下文；
 *   · 所有会话与消息保存在服务端，刷新或关闭后可从话题列表恢复；
 *   · 页面不离开当前界面（全屏浮层），编辑器代码与试运行结果保持原样。
 */
import { attachBalance } from './ai-balance.js';
import { renderTutorMarkdown } from './tutor-markdown.js';
import { enhanceCodeBlocks } from './ai-code.js';
import { chatRequest, streamChatRequest, tutorStatus, p1Request, knowledgeRequest, aiWorkspace, aiMemory, userAiProvider, aiLanding, aiSkills } from './api.js';
import { TEACHER_DOC_TASKS, buildTeacherDocHtml, teacherDocFilename, teacherDocTitle } from './teacher-doc.js';

const TOPICS = {
  free: { label: '自由对话', desc: '任意编程学习或平台使用问题，支持连续追问', placeholder: '输入任何编程学习或平台使用的问题…', examples: ['解释一下动态规划的状态转移', '这道题为什么超时？', '帮我梳理本周复习计划'] },
  hint: { label: '分级提示', desc: '三级递进提示，不直接给出完整代码', placeholder: '说明卡在哪里，或直接发送当前题目…', examples: ['给我这道题的三级提示', '第一级提示再具体一点', '提示里用到的数据结构怎么实现？'] },
  debug: { label: '报错诊断', desc: '定位报错语句、原因、最小复现与修改建议', placeholder: '粘贴报错信息，或直接发送当前代码与运行记录…', examples: ['帮我看看这段代码为什么越界', '解释这个报错信息', '给出最小修改方案'] },
  cost: { label: '复杂度分析', desc: '分析时间与空间复杂度并给出优化方向', placeholder: '说明需要分析的代码或思路…', examples: ['分析当前代码的复杂度', '怎样优化到 O(n log n)？', '递归的空间复杂度怎么算？'] },
  test: { label: '边界用例', desc: '设计 3 组边界测试与预期输出', placeholder: '说明需要构造边界用例的题目或代码…', examples: ['给这道题设计边界用例', '哪些极端输入容易让程序出错？', '帮我验证这组预期输出'] },
  explain: { label: '代码推演', desc: '用小输入逐步模拟执行并归纳知识点', placeholder: '说明要推演的代码或输入…', examples: ['用最小输入推演当前代码', '循环每一步变量怎么变？', '这段代码用到了什么知识点？'] },
  'code-review': { label: '代码评审', desc: '从正确性、边界、复杂度、可读性评审代码', placeholder: '粘贴或带入需要评审的代码…', examples: ['评审当前代码', '这段代码有哪些边界问题？', '有没有更简洁的写法？'] },
  review: { label: '错因复习', desc: '归纳错因并给出复习安排', placeholder: '描述最近的错题或复习需求…', examples: ['根据我的错题归纳错因', '帮我安排今天和三天后的复习', '边界条件总出错怎么办？'] },
  quiz: { label: '知识自测', desc: '围绕知识点出 3 道由浅入深的题并附解析', placeholder: '说明要自测的知识点…', examples: ['出 3 道二分查找自测题', '考考我图论的 BFS 和 DFS', '再来一组更难的自测题'] },
  learn: { label: '概念讲解', desc: '按定义、类比、示例与误区的结构讲解概念', placeholder: '输入要讲解的概念…', examples: ['讲解并查集', '什么是单调栈？', '回溯和动态规划的区别'] },
  complete: { label: '代码补全', desc: '在光标处补全代码，自动带入当前编辑器内容', placeholder: '描述补全要求；会自动带入当前代码与光标位置…', examples: ['补全光标处的代码', '补全输入读取部分', '补全这个循环的条件'] },
  refactor: { label: '选区重构', desc: '重构选中的代码片段，保持行为不变', placeholder: '描述重构要求；会自动带入当前选区（若已选中）…', examples: ['重构选中的代码', '提高可读性并保持行为不变', '去掉重复逻辑'] },
  translate: { label: '语言翻译', desc: '在 Python / C / C++ 之间翻译整段程序', placeholder: '说明目标语言（如 C++ / Python）与注意事项…', examples: ['把当前代码翻译为 C++', '翻译为 Python 并保持输入输出一致', '转换为 C 语言写法'] },
  photo: { label: '拍照识题', desc: '识别图片中的题面并支持追问', placeholder: '添加题目图片后发送，可补充问题…', examples: ['识别这张图片里的题目', '把图片中的题面整理成 Markdown', '根据识别出的题面给出思路'], needsImage: true },
  handwriting: { label: '手写代码转录', desc: '将手写代码图片转录为代码块', placeholder: '添加手写代码图片后发送…', examples: ['把图片中的手写代码转录出来', '转录后帮我检查语法'], needsImage: true },
  screenshot: { label: '截图报错分析', desc: '分析报错截图并给出修改建议', placeholder: '添加报错截图后发送…', examples: ['分析截图中的报错', '截图里的错误怎么修改？'], needsImage: true },
  ocr: { label: '中文文字识别', desc: '识别图片中的文字（管理员）', placeholder: '添加图片后发送，识别其中的文字…', examples: ['识别图片中的文字'], needsImage: true },
  mark: { label: '来源标识识别', desc: '识别图片中的来源标识（管理员）', placeholder: '添加含来源标识的图片后发送…', examples: ['识别这张图片中的来源标识'], needsImage: true },
  knowledge: { label: '知识库问答', desc: '检索内置与个人资料并附来源引用，可在「知识库资料」中导入资料', placeholder: '输入要检索知识库的问题…', examples: ['二分查找的边界怎么处理？', '根据资料总结图论的常见题型', '对比知识库里的两种做法'] },
  practice: { label: '智能找题', desc: '用自然语言描述想练的内容，检索相关题与进阶题', placeholder: '描述想练习的内容，例如：用队列找迷宫最短路…', examples: ['找几道练习动态规划的题', '类似当前题但更难的题', '用并查集的入门题'] },
  mastery: { label: '学习画像', desc: '基于历史练习估计专题掌握度并推荐练习顺序', placeholder: '输入「分析我的掌握度」或追问某个薄弱专题…', examples: ['分析我的掌握度', '我最薄弱的三个专题是什么？', '接下来应该先练什么？'] },
  'learning-path': { label: '学习路径', desc: '结合目标与时间生成个性化学习路径', placeholder: '输入「制定学习计划」或补充目标（如 30 分钟、只练动态规划）…', examples: ['制定未来一周的学习计划', '今天只有 30 分钟，怎么安排？', '我想重点补图论'] },
  collab: { label: '多模型协作', desc: '2～3 个模型独立生成、核查并综合出最终答案', placeholder: '描述任务；可在参数中选择 2～3 个模型进行独立生成、核查与综合…', examples: ['比较两种算法并给出结论', '帮我核查这道题的解法是否正确', '多模型协作设计一份复习提纲'] },
  structured: { label: '结构化输出', desc: '将材料整理为指定字段的 JSON 结果', placeholder: '粘贴需要整理的材料；在参数中设置输出字段…', examples: ['把下面的内容整理为摘要、要点和行动项', '从这段题面提取结构化字段'] },
  document: { label: '文档理解', desc: '解析 PDF / DOCX 并提取标题、摘要、大纲、公式与题目（管理员）', placeholder: '上传 PDF / DOCX 或在输入中粘贴材料…', examples: ['分析这份讲义并提取大纲与公式', '从文档中提取所有题目'], adminOnly: true },
  benchmark: { label: '模型评测', desc: '使用基准题对已安装模型评分对比（管理员）', placeholder: '输入评测说明（可选），在参数中设置题量…', examples: ['对当前可用模型做基准评测'], adminOnly: true },
  lesson: { label: '课堂教案', desc: '生成 45 分钟课堂教案（教师）', placeholder: '输入课程主题或带入当前题面…', examples: ['为动态规划入门设计 45 分钟教案', '根据当前题面写一份课堂教案'] },
  proof: { label: '题面校对', desc: '检查歧义、术语、格式、数据范围与样例，并给出可直接替换的修订稿（教师）', placeholder: '粘贴或带入要校对的题面…', examples: ['校对当前题面', '检查题面的输入输出格式是否完整', '题面是否有歧义或缺少说明？'], guide: '校对会逐项检查歧义、术语定义、格式遗漏、数据范围矛盾、样例自洽性与解释，输出问题清单（含严重程度与修改建议）以及可直接替换的完整题面。' },
  draft: { label: '原创命题', desc: '按专业命题规范生成题意明确、无歧义、含数据范围与样例解释的题目（教师）', placeholder: '描述命题要求（知识点、难度、数据范围、特殊性质等）…', examples: ['出一道考查单调栈的题，难度中等偏难，数据范围 n ≤ 2×10^5，需要 2 组带解释的样例', '围绕图论 BFS 出一题，要求有子任务与时间空间限制', '以二分查找为主题命题，避免边界歧义并给出样例解释'], guide: '命题规范：题目描述会定义全部术语与规则，给出输入/输出格式、数据范围与子任务、至少 2 组带解释的样例和说明，避免歧义；未指定的细节会采用合理默认设定并在「说明」中注明。' },
  assignment: { label: '分层作业', desc: '按基础 / 进阶 / 挑战设计分层作业（教师）', placeholder: '描述作业要求或带入班级学情…', examples: ['根据班级学情设计分层作业', '为本周内容布置基础、进阶、挑战三层作业'] },
  rubric: { label: '评分细则', desc: '生成可人工核查的分档评分细则（教师）', placeholder: '描述评分要求或带入题面与学情…', examples: ['为这道题写分档评分细则', '给出可核查的扣分项与上限'] },
  report: { label: '学情分析', desc: '根据考试或班级学情数据做分析与教学建议（教师）', placeholder: '描述分析要求或带入考试/班级学情…', examples: ['根据考试数据生成学情分析', '指出薄弱知识点与下一步教学建议'] },
  generate: { label: '参考解与测试', desc: '生成 Python 参考解、错误解与测试点（管理员）', placeholder: '粘贴题面，生成参考解、错误解与测试点…', examples: ['为这道题生成参考解、错误解与测试点'] },
};

const GROUPS = {
  student: [
    { id: 'learn', label: '学习辅导', tasks: ['free', 'hint', 'debug', 'cost', 'test', 'explain', 'code-review', 'review', 'quiz', 'learn'] },
    { id: 'coding', label: '编程助手', tasks: ['complete', 'refactor', 'translate'] },
    { id: 'vision', label: '视觉识别', tasks: ['photo', 'handwriting', 'screenshot'] },
    { id: 'search', label: '检索与资料', tasks: ['knowledge', 'practice'] },
    { id: 'tools', label: '学习工具', tasks: ['mastery', 'learning-path'] },
    { id: 'workspace', label: '任务中心', tasks: ['collab', 'structured'] },
  ],
  admin: [
    { id: 'learn', label: '学习辅导', tasks: ['free', 'hint', 'debug', 'cost', 'test', 'explain', 'code-review', 'review', 'quiz', 'learn', 'knowledge', 'practice'] },
    { id: 'coding', label: '编程助手', tasks: ['complete', 'refactor', 'translate'] },
    { id: 'vision', label: '视觉识别', tasks: ['photo', 'handwriting', 'screenshot', 'ocr', 'mark'] },
    { id: 'teach', label: '教学与命题', tasks: ['lesson', 'proof', 'draft', 'assignment', 'rubric', 'report', 'generate'] },
    { id: 'workspace', label: '任务中心', tasks: ['collab', 'structured', 'document', 'benchmark'] },
  ],
};

const VISUAL_TASKS = new Set(['photo', 'handwriting', 'screenshot', 'ocr', 'mark']);
const WORKSPACE_TASKS = new Set(['collab', 'structured', 'document', 'benchmark']);
const ALL_KEYS = ['question', 'submission', 'mistake', 'mastery', 'memory', 'knowledge', 'page'];

function topicOf(task) {
  return TOPICS[task] || TOPICS.free;
}
function topicLabel(task) {
  return topicOf(task).label;
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeText = ts => {
  const value = Number(ts) || 0;
  if (!value) return '';
  const diff = Date.now() - value;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
  if (diff < 86400000) return Math.floor(diff / 3600000) + ' 小时前';
  return new Date(value).toLocaleDateString('zh-CN');
};

export function mountAIStudio({ teacher = false, allowed = () => true, getEditor = null, jump = null, getContext = null, startPaper = null } = {}) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../css/ai-studio.css', import.meta.url).href;
  document.head.append(link);

  const dialog = document.createElement('dialog');
  dialog.id = 'aiStudio';
  dialog.className = 'ai-studio';
  dialog.setAttribute('aria-label', 'AI 工作台');
  dialog.innerHTML = `
    <div class="studio-shell">
      <button type="button" class="studio-side-scrim" id="studioSideScrim" aria-label="关闭话题列表" tabindex="-1"></button>
      <aside class="studio-side" id="studioSide" aria-label="话题列表">
        <div class="studio-brand">
          <span class="studio-logo" aria-hidden="true">AI</span>
          <div class="studio-brand-text"><strong>AI 工作台</strong><small id="studioRole">${teacher ? '教师 · 管理端' : '学生端'}</small></div>
          <button type="button" class="studio-icon-btn studio-side-close" id="studioSideClose" aria-label="收起话题列表">×</button>
        </div>
        <button type="button" class="btn primary studio-new" id="studioNew"><span class="studio-new-icon" aria-hidden="true">＋</span>新建话题</button>
        <label class="studio-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
          <input id="studioSearch" type="search" placeholder="搜索话题（Ctrl+K）" autocomplete="off" aria-label="搜索话题">
          <button type="button" class="studio-search-clear" id="studioSearchClear" hidden aria-label="清空搜索">×</button>
        </label>
        <nav class="studio-topics" id="studioTopics" aria-label="历史话题"></nav>
        <footer class="studio-side-foot">
          <div class="studio-foot-actions">
            <button type="button" class="btn small" id="studioFavBtn">我的收藏</button>
            <button type="button" class="btn small" id="studioMemoryBtn">记忆与偏好</button>
            <button type="button" class="btn small" id="studioKbBtn">知识库资料</button>
            <button type="button" class="btn small" id="studioSkillsBtn">技能库</button>
          </div>
          <section id="studioBalance" class="studio-balance" aria-label="AI 使用额度"></section>
        </footer>
      </aside>
      <main class="studio-main">
        <div class="studio-net-banner" id="studioNetBanner" role="alert" hidden>
          <span>当前网络已断开，AI 请求无法发送；恢复连接后可直接重新发送。</span>
          <button type="button" class="btn small" id="studioNetCheck">检查网络</button>
        </div>
        <header class="studio-head">
          <button type="button" class="studio-icon-btn studio-menu-btn" id="studioMenuBtn" aria-label="打开话题列表" aria-controls="studioSide" aria-expanded="false">☰</button>
          <div class="studio-head-title">
            <div class="studio-title-line">
              <strong id="studioTitle">AI 工作台</strong>
              <span class="studio-title-badge" id="studioTitleBadge" hidden></span>
            </div>
            <div class="studio-title-sub">
              <select id="studioTaskSelect" class="studio-task-select" aria-label="话题类型"></select>
              <span class="studio-head-meta" id="studioHeadMeta"></span>
            </div>
          </div>
          <div class="studio-head-actions">
            <button type="button" class="btn small studio-params-btn" id="studioParamsBtn" aria-controls="studioParams" aria-expanded="false">模型与参数</button>
            <div class="studio-more-wrap">
              <button type="button" class="studio-icon-btn" id="studioMoreBtn" aria-label="更多话题操作" aria-haspopup="menu" aria-controls="studioMoreMenu" aria-expanded="false" title="更多操作">⋯</button>
              <div class="studio-more-menu" id="studioMoreMenu" role="menu" hidden>
                <button type="button" id="studioRenameBtn" role="menuitem">智能重命名</button>
                <button type="button" id="studioCompressBtn" role="menuitem">压缩上下文</button>
                <button type="button" id="studioUncompressBtn" role="menuitem">清除摘要</button>
                <button type="button" id="studioExportBtn" role="menuitem">导出 Markdown</button>
                <span class="studio-menu-sep" role="separator"></span>
                <button type="button" id="studioArchiveBtn" role="menuitem">归档话题</button>
                <button type="button" id="studioProviderBtn" role="menuitem">我的 API 设置</button>
                <span class="studio-menu-sep" role="separator"></span>
                <button type="button" id="studioDeleteBtn" role="menuitem" class="is-danger">删除话题</button>
              </div>
            </div>
            <button type="button" class="studio-icon-btn" id="studioClose" aria-label="关闭 AI 工作台" title="关闭（Esc）">×</button>
          </div>
        </header>
        <section class="studio-params" id="studioParams" hidden aria-label="模型与参数">
          <label>模型<select id="studioModel" class="filter-input"><option value="auto">自动调度</option></select></label>
          <label>回答强度<select id="studioStrength" class="filter-input"><option value="light">简洁</option><option value="standard" selected>标准</option><option value="deep">深入</option></select></label>
          <label>温度<input id="studioTemp" class="filter-input" type="number" min="0" max="1" step="0.05" inputmode="decimal" placeholder="默认"></label>
          <label>最大 Token<input id="studioMaxTokens" class="filter-input" type="number" min="128" max="8192" step="64" inputmode="numeric" placeholder="默认"></label>
          <label>上下文长度<select id="studioContext" class="filter-input"><option value="">自动</option><option value="4096">4K</option><option value="6144">6K</option><option value="8192">8K</option><option value="12288">12K</option><option value="16384">16K</option></select></label>
          <label>思考强度<select id="studioThinking" class="filter-input"><option value="">继承默认</option><option value="auto">自动</option><option value="off">关闭</option><option value="low">低</option><option value="medium">中</option><option value="high">高</option></select></label>
          <label class="studio-check"><input type="checkbox" id="studioUseKnowledge"> 结合知识库</label>
          <label class="studio-check studio-check-wide" title="勾选时旧附件仅带入追问摘要；取消勾选会同时附带原文摘录（最多 600 字）"><input type="checkbox" id="studioSummaryOnly" checked> 仅保留摘要</label>
          <div class="studio-params-extra" id="studioParamsExtra"></div>
          <p class="studio-params-note" id="studioParamsNote">参数仅作用于本话题的后续回答；模型可用范围由管理员配置。</p>
        </section>
        <section class="studio-welcome" id="studioWelcome">
          <div class="studio-welcome-inner">
            <div class="studio-welcome-head">
              <span class="studio-welcome-kicker">AI 学习助手</span>
              <h2>今天想从哪里开始？</h2>
              <p>选择一种功能作为话题类型，之后可以围绕它持续追问；也可以先自由对话，再随时切换类型。</p>
            </div>
            <section class="studio-recent" id="studioWelcomeRecent" hidden aria-label="最近话题">
              <div class="studio-recent-head"><h3>继续最近话题</h3><small id="studioWelcomeRecentCount"></small></div>
              <div class="studio-recent-list" id="studioRecentList"></div>
            </section>
            <label class="studio-welcome-search">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input id="studioTopicSearch" type="search" placeholder="搜索功能，例如：报错诊断、知识库、找题" autocomplete="off" aria-label="搜索功能">
              <button type="button" class="studio-search-clear" id="studioTopicSearchClear" hidden aria-label="清空搜索">×</button>
            </label>
            <div class="studio-group-tabs" id="studioGroupTabs" role="tablist" aria-label="功能分组"></div>
            <div class="studio-topic-groups" id="studioTopicGroups"></div>
            <p class="studio-welcome-empty" id="studioTopicEmpty" hidden>没有找到匹配的功能，试试更短的关键词或切换到「全部」。</p>
          </div>
        </section>
        <section class="studio-chat" id="studioChat" hidden>
          <div class="studio-thread" id="studioThread" role="log" aria-live="polite" aria-label="对话消息"></div>
          <button type="button" class="studio-scroll-btn" id="studioScrollBtn" hidden aria-label="滚动到底部" title="滚动到底部">↓</button>
        </section>
        <footer class="studio-composer">
          <div class="studio-composer-card">
            <div class="studio-context" id="studioContext">
              <div class="studio-context-row">
                <span class="studio-ctx-title">已读取</span>
                <div class="studio-ctx-chips" id="studioCtxChips"></div>
                <details class="studio-ctx-detail" id="studioCtxDetail"><summary id="studioCtxSummary">上下文说明</summary><ul id="studioCtxList"></ul></details>
                <label class="studio-auto"><input type="checkbox" id="studioAutoCtx" checked> 自动读取</label>
              </div>
              <div class="studio-context-row" id="studioRefRow" hidden>
                <span class="studio-ctx-title">引用话题</span>
                <div class="studio-ctx-chips" id="studioRefChips"></div>
              </div>
              <div class="studio-quote" id="studioQuote" hidden><span id="studioQuoteText"></span><button type="button" class="btn small" id="studioQuoteClear">取消引用</button></div>
            </div>
            <div class="studio-attach-row">
              <input id="studioImageFile" type="file" accept="image/png,image/jpeg,image/webp" hidden>
              <input id="studioDocFile" type="file" accept=".txt,.md,.markdown,.rst,.log,.csv,.tsv,.json,.jsonl,.ndjson,.yaml,.yml,.toml,.ini,.cfg,.conf,.env,.xml,.html,.htm,.css,.scss,.less,.js,.mjs,.cjs,.jsx,.ts,.tsx,.py,.c,.h,.cpp,.cc,.cxx,.hpp,.hh,.java,.kt,.go,.rs,.cs,.rb,.php,.swift,.m,.mm,.lua,.r,.pl,.sql,.sh,.bash,.zsh,.bat,.cmd,.ps1,.tex,.vue,.svelte,.dart,.scala,.ipynb,.pdf,.docx,.xlsx,.pptx,.odt,.epub,.rtf" multiple hidden>
              <div class="studio-tools">
                <button type="button" class="studio-tool-btn" id="studioImageBtn" title="添加图片"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6"/></svg><span>图片</span></button>
                <button type="button" class="studio-tool-btn" id="studioVoiceBtn" title="语音输入"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg><span id="studioVoiceLabel">语音</span></button>
                <button type="button" class="studio-tool-btn" id="studioDocBtn" title="添加文件（文本 / 代码 / PDF / Word / Excel / PPT 等，最多 3 个）"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v5h5"/></svg><span>文件</span></button>
                <button type="button" class="studio-tool-btn" id="studioRefBtn" aria-controls="studioRefPicker" aria-expanded="false" title="引用历史话题"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg><span>引用话题</span></button>
              </div>
              <span id="studioAttachNote" class="studio-attach-note"></span>
              <img id="studioImagePreview" class="studio-image-preview" alt="待发送图片" hidden>
              <button type="button" class="btn small" id="studioImageClear" hidden>移除图片</button>
              <div id="studioFileChips" class="studio-file-chips" aria-label="已添加文件"></div>
              <div class="studio-usage-wrap">
                <button type="button" class="studio-usage-pill" id="studioUsagePill" aria-expanded="false" title="查看上下文用量明细">
                  <span class="studio-usage-ring" id="studioUsageRing" aria-hidden="true"></span>
                  <span id="studioUsageText"><span id="studioUsagePercent">0%</span><span id="studioUsageDetail" class="studio-usage-detail"> · 0 / 6.1K</span><span class="studio-usage-suffix"> 上下文已使用</span></span>
                </button>
                <div class="studio-usage-pop" id="studioUsagePop" role="dialog" aria-label="上下文用量明细" hidden></div>
              </div>
            </div>
            <div class="studio-ref-picker" id="studioRefPicker" hidden>
              <div class="studio-ref-head"><strong>引用历史话题</strong><button type="button" class="btn small" id="studioRefClose">关闭</button></div>
              <input id="studioRefSearch" type="search" placeholder="搜索话题标题" autocomplete="off">
              <div id="studioRefList" class="studio-ref-list"></div>
            </div>
            <div class="studio-input-wrap">
              <textarea id="studioInput" class="studio-input" rows="2" maxlength="4000" aria-label="输入问题" placeholder="输入问题，Enter 发送 · Shift+Enter 换行"></textarea>
              <div class="studio-send-col">
                <button type="button" class="btn primary studio-send" id="studioSend">发送</button>
                <button type="button" class="btn small studio-stop" id="studioStop" hidden>停止</button>
              </div>
            </div>
            <div class="studio-progress" id="studioProgress" hidden><progress id="studioProgressBar" max="1" value="0"></progress><span id="studioProgressLabel"></span></div>
          </div>
          <div class="studio-status-row"><small id="studioStatus" role="status"></small><small class="studio-hint" id="studioHint"></small></div>
        </footer>
      </main>
    </div>
    <div class="studio-panel" id="studioPanel" hidden>
      <div class="studio-panel-card" role="dialog" aria-modal="true" aria-labelledby="studioPanelTitle">
        <header class="studio-panel-head"><strong id="studioPanelTitle"></strong><button type="button" class="btn small" id="studioPanelClose">关闭</button></header>
        <div id="studioPanelBody" class="studio-panel-body"></div>
      </div>
    </div>`;
  document.body.append(dialog);

  const providerDialog = document.createElement('dialog');
  providerDialog.id = 'studioProviderDialog';
  providerDialog.className = 'studio-provider-dialog';
  providerDialog.setAttribute('aria-label', '我的 API 设置');
  providerDialog.innerHTML = `
    <header class="sp-head">
      <div class="sp-head-text"><strong>我的 API 设置</strong><small>使用自己的 OpenAI 兼容 API Key 提供 AI 服务</small></div>
      <button type="button" class="studio-icon-btn" id="spClose" aria-label="关闭">×</button>
    </header>
    <p class="sp-note">配置后，所有 AI 功能可优先使用你的模型；使用个人 Key 不消耗平台额度，但仍计入用量统计。密钥加密保存，仅显示掩码，管理员也无法查看明文。</p>
    <p class="sp-blocked" id="spBlocked" hidden>管理员已关闭个人 API Key 功能，当前无法配置。</p>
    <div id="spForm" class="sp-form">
      <div class="sp-grid">
        <label class="sp-field"><span>服务商预设</span><select id="spPreset" class="filter-input"></select></label>
        <label class="sp-field"><span>API 地址（Base URL）</span><input id="spBaseUrl" class="filter-input" maxlength="220" placeholder="https://api.deepseek.com/v1" autocomplete="off"></label>
        <label class="sp-field"><span>API Key</span><input id="spKey" class="filter-input" type="password" maxlength="300" placeholder="sk-..." autocomplete="off"></label>
        <label class="sp-field"><span>模型列表（逗号分隔）</span><input id="spModels" class="filter-input" maxlength="800" placeholder="deepseek-chat, deepseek-reasoner" autocomplete="off"></label>
        <label class="sp-field"><span>默认模型（自动调度使用）</span><select id="spDefault" class="filter-input"></select></label>
        <label class="sp-check"><input type="checkbox" id="spEnabled" checked> <span>启用我的 API（自动调度时优先使用）</span></label>
      </div>
      <div class="sp-keyline"><small id="spKeyHint"></small><button type="button" class="btn small" id="spClearKey" hidden>清除已保存的密钥</button></div>
      <div class="sp-actions">
        <button type="button" class="btn small" id="spFetch">从服务商获取模型</button>
        <button type="button" class="btn primary" id="spSave">保存</button>
        <button type="button" class="btn small" id="spTest">测试连接</button>
        <button type="button" class="btn small" id="spRemove" hidden>移除配置</button>
      </div>
      <div id="spModelPick" class="sp-model-pick" hidden></div>
      <p class="sp-status" id="spStatus" role="status"></p>
    </div>`;
  document.body.append(providerDialog);

  const $ = id => dialog.querySelector('#' + id);
  const pd = id => providerDialog.querySelector('#' + id);
  const input = $('studioInput');
  const modes=mountModes(input,$('studioThinking'));
  const modePanel=input.closest('.studio-composer-card')?.querySelector('.ai-modes');
  const toolsRow=dialog.querySelector('.studio-attach-row');
  if(modePanel&&toolsRow){modePanel.classList.add('studio-mode-row');toolsRow.querySelector('.studio-tools')?.after(modePanel);}
  const usagePanel=dialog.querySelector('.studio-usage-wrap');
  const contextRow=dialog.querySelector('.studio-context-row');
  if(usagePanel&&contextRow)contextRow.append(usagePanel);
  const trace=traceControl($('studioThinking'));
  $('studioThinking').closest('label').nextElementSibling.querySelector('select').onchange=renderThread;
  const thread = $('studioThread');
  const statusNode = $('studioStatus');
  const side = $('studioSide');

  let chats = [];
  let archivedChats = [];
  let showArchived = false;
  let chatId = '';
  let messages = [];
  let chatMeta = null;
  let task = 'free';
  let extraPage = null;
  let quote = null;
  let editingId = '';
  let pendingImage = null;
  let pendingFiles = [];
  let lastUsage = null;
  let autoScroll = true;
  let messageHits = null;
  let searchTimer = 0;
  let welcomeGroup = '';
  let panelTrigger = null;
  let refs = [];
  let busy = false;
  let sendSeq = 0;
  let loadSeq = 0;
  let renderSeq = 0;
  let ctxSeq = 0;
  let abortController = null;
  let recorder = null;
  let chunks = [];
  let catalog = [];
  let modelsLoaded = false;
  let personalInfo = null;
  let providerInfo = null;
  let providerFetched = [];
  let providerClearKey = false;
  let providerBusy = false;
  let contextItems = [];
  let progressInfo = null;
  let wsModels = [];
  let structuredFields = 'summary,findings,actions';
  let benchmarkLimit = 5;
  let editingKbId = '';

  let params = { model: 'auto', strength: 'standard', temperature: '', maxTokens: '', context: '', thinking: '', useKnowledge: false };
  let summaryOnly = true;
  let ctxPrefs = { auto: true, disabled: [] };

  try { const saved = JSON.parse(localStorage.getItem('pyexam_ai_params') || 'null'); if (saved && typeof saved === 'object') params = { ...params, ...saved }; } catch { /* ignore */ }
  try { const saved = JSON.parse(localStorage.getItem('pyexam_ai_ctx') || 'null'); if (saved && typeof saved === 'object') ctxPrefs = { auto: saved.auto !== false, disabled: Array.isArray(saved.disabled) ? saved.disabled.map(String) : [] }; } catch { /* ignore */ }

  function setStatus(text, tone = '') {
    const value = text || '';
    statusNode.textContent = value;
    statusNode.title = value;
    let kind = tone;
    if (!kind && value) {
      if (/(失败|错误|不可用|不可|无法|超时|上限|不支持|无效|不能|请选择|请输入|缺少|不足|拒绝|超过|需要先|未识别|不存在)/.test(value)) kind = 'bad';
      else if (/(正在|…)/.test(value)) kind = 'busy';
      else if (/(已|成功|通过|完成)/.test(value)) kind = 'ok';
    }
    statusNode.classList.remove('is-ok', 'is-bad', 'is-busy');
    if (kind) statusNode.classList.add('is-' + kind);
    if (statusNode.parentElement) statusNode.parentElement.classList.toggle('has-status', !!value);
  }
  function saveParams() { try { localStorage.setItem('pyexam_ai_params', JSON.stringify(params)); } catch { /* ignore */ } }
  function saveCtxPrefs() { try { localStorage.setItem('pyexam_ai_ctx', JSON.stringify(ctxPrefs)); } catch { /* ignore */ } }
  function isAdmin() { return teacher === true; }
  function downloadMarkdown(filename, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function downloadHtml(filename, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function modelLabelOf(msg) {
    const names = { advanced: 'Qwen3.5-9B', 'deepseek-coder-v2': 'DeepSeek-Coder-V2-Lite', vision: 'OCR + 文本模型', ocr: 'OCR', workspace: '任务中心' };
    return catalog.find(item => item.id === msg.model)?.label || names[msg.model] || msg.model || '';
  }
  function syncNetwork(announce = true) {
    const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    const banner = $('studioNetBanner');
    if (banner) banner.hidden = online;
    dialog.classList.toggle('is-offline', !online);
    if (announce) {
      if (!online) setStatus('网络已断开，恢复连接后才能继续发送', 'bad');
      else if (lastOnline === false) setStatus('网络已恢复，可继续提问', 'ok');
    }
    lastOnline = online;
  }
  let lastOnline = true;
  function setBusy(value) {
    busy = value;
    const sendButton = $('studioSend');
    sendButton.disabled = value;
    sendButton.classList.toggle('is-loading', value);
    sendButton.setAttribute('aria-busy', String(value));
    $('studioStop').hidden = !value;
    $('studioParamsBtn').disabled = value;
    dialog.querySelectorAll('.ai-modes button,.ai-modes select').forEach(item=>item.disabled=value||item.dataset.locked==="true");
    if (!value) { progressInfo = null; $('studioProgress').hidden = true; }
  }
  function setProgress(info) {
    progressInfo = info;
    const box = $('studioProgress');
    if (!info) { box.hidden = true; return; }
    box.hidden = false;
    const total = Number(info.total) || 0;
    const done = Number(info.done) || 0;
    const bar = $('studioProgressBar');
    bar.max = total > 0 ? total : 1;
    bar.hidden=!!info.search;
    bar.value = info.status === 'done' ? bar.max : Math.min(bar.max, done);
    $('studioProgressLabel').textContent = (info.label || '正在执行任务') + (total > 0 ? ` · ${done}/${total}` : '');
  }

  /* ---------- 话题类型选择与欢迎页 ---------- */
  function groupsForRole() { return isAdmin() ? GROUPS.admin : GROUPS.student; }

  function fillTaskSelect() {
    const select = $('studioTaskSelect');
    select.replaceChildren();
    for (const group of groupsForRole()) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = group.label;
      for (const key of group.tasks) {
        const t = TOPICS[key];
        if (!t) continue;
        optgroup.append(new Option(t.label, key));
      }
      select.append(optgroup);
    }
    select.value = task;
  }

  function renderGroupTabs() {
    const host = $('studioGroupTabs');
    if (!host) return;
    host.replaceChildren();
    const groups = groupsForRole();
    const countOf = group => group.tasks.filter(key => TOPICS[key]).length;
    const total = groups.reduce((sum, group) => sum + countOf(group), 0);
    const addTab = (id, label, count) => {
      const tab = el('button', 'studio-group-tab' + ((welcomeGroup || '') === id ? ' is-active' : ''), label);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String((welcomeGroup || '') === id));
      if (count != null) tab.append(el('small', '', String(count)));
      tab.onclick = () => { welcomeGroup = id; renderTopicGroups(); };
      host.append(tab);
    };
    addTab('', '全部', total);
    for (const group of groups) addTab(group.id, group.label, countOf(group));
    host.hidden = groups.length <= 1;
  }

  function renderWelcomeRecent() {
    const box = $('studioWelcomeRecent');
    const list = $('studioRecentList');
    if (!box || !list) return;
    const recent = chats.slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 3);
    list.replaceChildren();
    if (!recent.length) { box.hidden = true; return; }
    box.hidden = false;
    $('studioWelcomeRecentCount').textContent = `最近 ${recent.length} 个`;
    for (const item of recent) {
      const card = el('button', 'studio-recent-card');
      card.type = 'button';
      card.title = item.title || '新话题';
      card.append(el('span', 'studio-recent-badge', topicLabel(item.task)), el('strong', 'studio-recent-title', item.title || '新话题'), el('small', 'studio-recent-time', timeText(item.updatedAt)));
      card.onclick = () => { if (!blockedByBusy()) loadChat(item.id); };
      list.append(card);
    }
  }

  function renderTopicGroups() {
    const host = $('studioTopicGroups');
    host.replaceChildren();
    renderGroupTabs();
    const term = ($('studioTopicSearch').value || '').trim().toLowerCase();
    let shown = 0;
    const groups = groupsForRole().filter(group => !welcomeGroup || group.id === welcomeGroup);
    for (const group of groups) {
      const cards = [];
      for (const key of group.tasks) {
        const t = TOPICS[key];
        if (!t) continue;
        const haystack = `${group.label} ${t.label} ${t.desc} ${t.placeholder} ${key}`.toLowerCase();
        if (term && !haystack.includes(term)) continue;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'studio-topic-card';
        card.dataset.task = key;
        const top = el('span', 'studio-topic-card-top');
        top.append(el('strong', '', t.label), el('span', 'studio-topic-arrow', '→'));
        card.append(top, el('small', '', t.desc));
        card.onclick = () => startNewTopic(key);
        cards.push(card);
        shown++;
      }
      if (!cards.length) continue;
      const section = el('section', 'studio-topic-group');
      const head = el('div', 'studio-topic-group-head');
      head.append(el('h3', '', group.label), el('span', '', `${cards.length} 项`));
      const grid = el('div', 'studio-topic-grid');
      grid.append(...cards);
      section.append(head, grid);
      host.append(section);
    }
    $('studioTopicEmpty').hidden = shown > 0;
  }

  function renderTopicIntro() {
    const t = topicOf(task);
    const box = el('div', 'studio-intro');
    const title = el('h2', '', t.label);
    const desc = el('p', '', t.desc);
    box.append(title, desc);
    if (t.needsImage) {
      box.append(el('p', 'studio-intro-note', '这是一个图片话题：请先点击下方「图片」添加题目或截图，再发送消息。'));
    }
    if (t.guide) box.append(el('p', 'studio-intro-note', t.guide));
    if (Array.isArray(t.examples) && t.examples.length) {
      const wrap = el('div', 'studio-examples');
      wrap.append(el('small', '', '试试这样问：'));
      for (const text of t.examples) {
        const button = el('button', 'studio-example', text);
        button.type = 'button';
        button.onclick = () => { input.value = text; input.focus(); autoGrow(); };
        wrap.append(button);
      }
      box.append(wrap);
    }
    thread.append(box);
  }

  /* ---------- 话题列表 ---------- */
  function renderTopics() {
    const host = $('studioTopics');
    host.replaceChildren();
    const searchInput = $('studioSearch');
    const clearButton = $('studioSearchClear');
    if (clearButton) clearButton.hidden = !searchInput.value;
    const term = (searchInput.value || '').trim().toLowerCase();
    const rawTerm = (searchInput.value || '').trim();
    const matches = item => !term || String(item.title || '').toLowerCase().includes(term) || topicLabel(item.task).toLowerCase().includes(term);
    const list = chats.filter(matches);
    const archived = archivedChats.filter(matches);
    const hitsReady = rawTerm && messageHits && messageHits.term === rawTerm && !messageHits.loading ? (messageHits.list || []) : [];
    const hitsLoading = !!(rawTerm && messageHits && messageHits.term === rawTerm && messageHits.loading);
    const hitsError = !!(rawTerm && messageHits && messageHits.term === rawTerm && messageHits.error);
    if ((rawTerm && !list.length && !archived.length && !hitsReady.length && !hitsLoading && !hitsError) || (!chats.length && !archivedChats.length && !rawTerm)) {
      const empty = el('div', 'studio-empty-state');
      if (rawTerm) empty.append(el('span', 'studio-empty-icon', '⌕'), el('p', 'studio-empty-title', '没有匹配的话题'), el('p', 'studio-empty-desc', '没有找到标题或消息内容包含该关键词的话题，试试更短的关键词。'));
      else empty.append(el('span', 'studio-empty-icon', '✦'), el('p', 'studio-empty-title', '还没有话题'), el('p', 'studio-empty-desc', '点击上方「新建话题」，或从右侧选择一种功能开始。'));
      host.append(empty);
      return;
    }
    if (!term && !chats.length && archivedChats.length) host.append(el('p', 'studio-empty', '暂无进行中的话题'));
    const appendItem = (item, isArchived) => {
      const active = item.id === chatId;
      const row = el('div', 'studio-topic-item' + (active ? ' is-active' : '') + (isArchived ? ' is-archived' : ''));
      row.dataset.chat = item.id;
      const main = el('button', 'studio-topic-main');
      main.type = 'button';
      if (active) main.setAttribute('aria-current', 'true');
      const title = el('span', 'studio-topic-title', item.title || '新话题');
      title.title = item.title || '新话题';
      const meta = el('span', 'studio-topic-meta');
      meta.append(el('span', 'studio-topic-badge', isArchived ? '已归档' : topicLabel(item.task)));
      meta.append(el('small', 'studio-topic-time', (isArchived ? '归档于 ' : (item.pinned ? '置顶 · ' : '')) + timeText(isArchived ? (item.archivedAt || item.updatedAt) : item.updatedAt)));
      main.append(title, meta);
      main.onclick = () => { if (!blockedByBusy()) loadChat(item.id); };
      const more = el('button', 'studio-topic-more', '⋯');
      more.type = 'button';
      more.setAttribute('aria-label', '话题操作：' + (item.title || '新话题'));
      more.setAttribute('aria-haspopup', 'menu');
      more.onclick = event => { event.stopPropagation(); openTopicMenu(more, item); };
      row.append(main, more);
      host.append(row);
    };
    const groupLabel = (text, count) => {
      const head = el('div', 'studio-topics-group');
      head.append(el('span', '', text), el('small', 'studio-topics-count', String(count)));
      return head;
    };
    const pinned = list.filter(item => item.pinned);
    const rest = list.filter(item => !item.pinned);
    if (pinned.length) { host.append(groupLabel('置顶', pinned.length)); pinned.forEach(item => appendItem(item, false)); }
    if (rest.length) { if (pinned.length) host.append(groupLabel('最近', rest.length)); rest.forEach(item => appendItem(item, false)); }
    if (!list.length && chats.length && archived.length) host.append(el('p', 'studio-empty', '进行中的话题没有匹配项'));
    if (archived.length) {
      const toggle = el('button', 'studio-archived-toggle');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', String(showArchived));
      toggle.append(el('span', '', (showArchived ? '▾ ' : '▸ ') + '已归档（' + archived.length + '）'));
      toggle.onclick = () => { showArchived = !showArchived; renderTopics(); };
      host.append(toggle);
      if (showArchived) archived.forEach(item => appendItem(item, true));
    }
    /* 跨话题全文检索：命中消息内容的话题与片段 */
    if (rawTerm && (hitsLoading || hitsError || hitsReady.length)) {
      const head = el('div', 'studio-topics-group');
      head.append(el('span', '', '消息内容命中'), el('small', 'studio-topics-count', hitsLoading ? '搜索中' : hitsError ? '不可用' : String(hitsReady.length)));
      host.append(head);
      if (hitsLoading) host.append(el('p', 'studio-empty', '正在搜索历史消息内容…'));
      else if (hitsError) host.append(el('p', 'studio-empty', '消息搜索暂不可用，请稍后重试'));
      else {
        for (const hit of hitsReady.slice(0, 8)) {
          const row = el('button', 'studio-hit-item');
          row.type = 'button';
          row.title = '打开话题并定位到命中的消息';
          row.append(el('span', 'studio-hit-title', (hit.archived ? '已归档 · ' : '') + (hit.title || '新话题')));
          const snippets = (hit.matches || []).slice(0, 2);
          if (snippets.length) {
            for (const entry of snippets) row.append(el('small', 'studio-hit-snippet', (entry.role === 'assistant' ? '助手：' : '用户：') + entry.snippet));
          } else row.append(el('small', 'studio-hit-snippet', '标题命中'));
          row.onclick = () => { if (!blockedByBusy()) loadChat(hit.chatId, hit.matches?.[0] ? { messageId: hit.matches[0].messageId } : {}); };
          host.append(row);
        }
      }
    }
  }

  let topicMenu = null;
  let topicMenuAnchor = null;
  function closeTopicMenu() { if (topicMenu) { topicMenu.remove(); topicMenu = null; } topicMenuAnchor = null; }
  function openTopicMenu(anchor, item) {
    closeTopicMenu();
    const menu = el('div', 'studio-topic-menu');
    menu.id = 'studioTopicMenu';
    const add = (label, handler) => {
      const button = el('button', '', label);
      button.type = 'button';
      button.onclick = async () => { closeTopicMenu(); try { await handler(); } catch (error) { setStatus(error.message); } };
      menu.append(button);
    };
    add(item.pinned ? '取消置顶' : '置顶', async () => {
      await chatRequest({ action: 'pin', id: item.id, pinned: !item.pinned });
      await refreshChats();
    });
    add('重命名', async () => {
      const title = (prompt('重命名话题（1～30 字）', item.title || '') || '').trim();
      if (!title) return;
      if (title.length > 30) { setStatus('标题最多 30 字'); return; }
      await chatRequest({ action: 'rename', id: item.id, title });
      if (chatMeta && chatId === item.id) { chatMeta.title = title; updateHeader(); }
      await refreshChats();
    });
    add('智能重命名', () => retitleCurrent(item.id));
    add('压缩上下文', () => compressCurrent(6, item.id));
    if (item.hasSummary) add('清除摘要', () => uncompressCurrent(item.id));
    add(item.archived ? '取消归档' : '归档', async () => {
      await chatRequest({ action: 'archive', id: item.id, archived: !item.archived });
      if (chatId === item.id && chatMeta) chatMeta.archived = !item.archived;
      updateHeader();
      await refreshChats();
      setStatus(item.archived ? '已取消归档' : '话题已归档，可在左侧「已归档」中查看或恢复');
    });
    add('导出 Markdown', () => exportChat(item));
    add('删除', async () => {
      if (!confirm(`删除话题「${item.title || '新话题'}」及其全部消息？此操作不可恢复。`)) return;
      await chatRequest({ action: 'remove', id: item.id });
      if (chatId === item.id) { showWelcome(); }
      await refreshChats();
    });
    menu.setAttribute('role', 'menu');
    for (const button of menu.querySelectorAll('button')) button.setAttribute('role', 'menuitem');
    menu.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const items = [...menu.querySelectorAll('button')];
      if (!items.length) return;
      const at = items.indexOf(document.activeElement);
      items[event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length].focus();
    });
    dialog.append(menu);
    const rect = anchor.getBoundingClientRect();
    const box = dialog.getBoundingClientRect();
    menu.style.top = Math.min(box.bottom - 160, Math.max(box.top + 8, rect.bottom + 4)) + 'px';
    menu.style.left = Math.min(box.right - 150, Math.max(box.left + 8, rect.left - 100)) + 'px';
    topicMenu = menu;
    topicMenuAnchor = anchor;
    const firstItem = menu.querySelector('button');
    if (firstItem) setTimeout(() => firstItem.focus({ preventScroll: true }), 0);
    setTimeout(() => {
      const off = event => { if (topicMenu && !topicMenu.contains(event.target) && event.target !== anchor) { closeTopicMenu(); document.removeEventListener('click', off, true); } };
      document.addEventListener('click', off, true);
    }, 0);
  }

  async function refreshChats() {
    try {
      const [active, archived] = await Promise.all([
        chatRequest({ action: 'list' }),
        chatRequest({ action: 'list', archived: true }),
      ]);
      chats = active.chats || [];
      archivedChats = archived.chats || [];
      renderTopics();
      renderRefList();
      renderWelcomeRecent();
    } catch (error) { setStatus(error.message); }
  }

  /* ---------- 智能命名与智能上下文压缩 ---------- */
  let namingId = '';
  async function retitleCurrent(id = chatId) {
    if (!id) return;
    if (chatId === id && chatMeta) { chatMeta.titleSource = 'pending'; updateHeader(); }
    setStatus('正在智能命名…');
    try {
      const result = await chatRequest({ action: 'title', id });
      if (result?.chat?.title) {
        if (chatId === id && chatMeta) {
          chatMeta.title = result.chat.title;
          chatMeta.titleSource = 'auto';
          updateHeader();
        }
        setStatus('已智能命名为「' + result.chat.title + '」');
      }
    } catch (error) {
      if (chatId === id && chatMeta && chatMeta.titleSource === 'pending') { chatMeta.titleSource = 'default'; updateHeader(); }
      setStatus(error.message);
    } finally {
      await refreshChats();
    }
  }
  async function scheduleSmartTitle(id, fallbackTitle = '') {
    if (!id || namingId === id) return;
    namingId = id;
    if (chatId === id && chatMeta) {
      chatMeta.title = chatMeta.title || fallbackTitle;
      chatMeta.titleSource = 'pending';
      updateHeader();
    }
    try {
      const result = await chatRequest({ action: 'title', id });
      if (result?.chat?.title) {
        if (chatId === id && chatMeta) {
          chatMeta.title = result.chat.title;
          chatMeta.titleSource = 'auto';
          updateHeader();
        }
        setStatus('已保存到话题 · 已智能命名为「' + result.chat.title + '」');
      }
    } catch {
      if (chatId === id && chatMeta && chatMeta.titleSource === 'pending') { chatMeta.titleSource = 'default'; updateHeader(); }
    } finally {
      if (namingId === id) namingId = '';
      await refreshChats();
    }
  }
  async function compressCurrent(keep = 6, id = chatId) {
    if (!id || busy) return;
    setStatus('正在智能压缩上下文…');
    try {
      const result = await chatRequest({ action: 'compress', id, keep });
      if (result?.chat) {
        if (chatId === id) {
          chatMeta = { ...(chatMeta || {}), ...result.chat };
          messages = result.chat.messages || messages;
          updateHeader();
          renderThread();
        }
        await refreshChats();
        setStatus(result.compressed > 0 ? `已智能压缩 ${result.compressed} 条较早消息为摘要` : (result.message || '当前无需压缩'));
      }
    } catch (error) { setStatus(error.message); }
  }
  async function uncompressCurrent(id = chatId) {
    if (!id || busy) return;
    try {
      const result = await chatRequest({ action: 'uncompress', id });
      if (result?.chat) {
        if (chatId === id) {
          chatMeta = { ...(chatMeta || {}), ...result.chat };
          updateHeader();
          renderThread();
        }
        await refreshChats();
        setStatus('已清除上下文摘要，将使用完整历史（仍受上下文预算限制）');
      }
    } catch (error) { setStatus(error.message); }
  }

  async function exportChat(item) {
    let chat = null;
    if (item && item.id) {
      if (chatId === item.id && messages.length) chat = { title: chatMeta?.title || 'AI 话题', messages };
      else {
        const data = await chatRequest({ action: 'get', id: item.id });
        chat = data.chat;
      }
    } else if (messages.length) chat = { title: chatMeta?.title || 'AI 话题', messages };
    if (!chat || !chat.messages?.length) { setStatus('当前没有可导出的话题内容'); return; }
    const lines = ['# ' + chat.title, ''];
    for (const msg of chat.messages) {
      if (String(msg.id).startsWith('pending-')) continue;
      lines.push((msg.role === 'assistant' ? '**助手**' : '**我**') + '：\n\n' + msg.text, '');
    }
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (chat.title || 'ai-topic').replace(/[\\/:*?"<>|]/g, '_') + '.md';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('已导出 Markdown');
  }

  function exportMessage(msg) {
    const title = chatMeta?.title || 'AI 话题';
    const who = msg.role === 'assistant' ? '助手' : '我';
    const label = msg.task && TOPICS[msg.task] ? ' · ' + TOPICS[msg.task].label : '';
    const when = msg.at ? new Date(msg.at).toLocaleString('zh-CN') : '';
    const body = `# ${title}\n\n**${who}**${label}${when ? ' · ' + when : ''}\n\n${msg.text || ''}\n`;
    downloadMarkdown((title + '-' + who).replace(/[\\/:*?"<>|]/g, '_') + '.md', body);
    setStatus('已导出这条消息');
  }

  /* ---------- 教师教学文档：导出可打印 HTML / 发布到共享资料 ---------- */
  async function exportTeacherDoc(msg) {
    let markdownHtml = '';
    try { markdownHtml = await renderTutorMarkdown(msg.text || ''); } catch { /* 退回纯文本 */ }
    const contextLabel = extraPage?.contextLabel || '';
    const html = buildTeacherDocHtml({
      task: msg.task, chatTitle: chatMeta?.title || '', text: msg.text || '',
      bodyHtml: markdownHtml, modelLabel: modelLabelOf(msg), createdAt: msg.at || Date.now(), contextLabel,
    });
    downloadHtml(teacherDocFilename(msg.task, chatMeta?.title || ''), html);
    setStatus('已导出可打印文档（HTML，可在浏览器中打印或另存为 PDF）', 'ok');
  }
  async function publishTeacherDoc(msg, button) {
    if (!msg?.text || button.dataset.busy === '1') return;
    const label = TEACHER_DOC_TASKS[msg.task] || '教学文档';
    const title = teacherDocTitle(msg.task, chatMeta?.title || '').slice(0, 120);
    if (!confirm(`将这条《${label}》发布到共享资料？\n\n学生可在「知识库资料」中查看，并用于知识库问答检索。发布后可在知识库中随时移除。`)) return;
    button.dataset.busy = '1';
    button.disabled = true;
    const label0 = button.textContent;
    button.textContent = '正在发布…';
    try {
      await knowledgeRequest({ task: 'add', title, text: msg.text, shared: true, category: 'AI 教学资料' });
      button.textContent = '已发布到共享资料';
      button.classList.add('is-on');
      button.setAttribute('aria-pressed', 'true');
      setStatus(`已发布「${title}」到共享资料，学生可在知识库中查看与检索`, 'ok');
    } catch (error) {
      button.textContent = label0;
      button.disabled = false;
      button.dataset.busy = '';
      setStatus('发布失败：' + (error.message || '请稍后重试'), 'bad');
    }
  }

  /* ---------- 消息收藏 / 保存自测 ---------- */
  function bookmarkLabel(msg, saved) {
    if (msg.task === 'quiz') return saved ? '已保存自测' : '保存自测';
    return saved ? '已收藏' : '收藏';
  }
  function isBookmarked(messageId) {
    return Array.isArray(chatMeta?.bookmarks) && chatMeta.bookmarks.includes(messageId);
  }
  async function toggleBookmark(msg, button) {
    if (!chatId) return;
    const want = !isBookmarked(msg.id);
    button.disabled = true;
    try {
      const result = await chatRequest({ action: 'bookmark', id: chatId, messageId: msg.id, bookmarked: want });
      const set = new Set(Array.isArray(result?.bookmarks) ? result.bookmarks : (chatMeta?.bookmarks || []));
      if (want) set.add(msg.id); else set.delete(msg.id);
      if (chatMeta) chatMeta.bookmarks = [...set];
      button.textContent = bookmarkLabel(msg, want);
      button.classList.toggle('is-on', want);
      button.setAttribute('aria-pressed', String(want));
      setStatus(want ? (msg.task === 'quiz' ? '已保存到「我的收藏」，可随时回看自测题' : '已收藏这条消息，可在「我的收藏」中查看') : '已取消收藏');
    } catch (error) { setStatus(error.message); }
    finally { button.disabled = false; }
  }
  async function showFavPanel() {
    const body = openPanel('我的收藏', $('studioFavBtn'));
    const paint = async () => {
      try {
        const data = await chatRequest({ action: 'bookmarks' });
        const items = data.items || [];
        body.replaceChildren();
        if (!items.length) {
          body.append(el('p', 'studio-empty', '还没有收藏。可在 AI 回答下方点击「收藏」或「保存自测」，收藏内容会按时间列在这里，方便随时回看。'));
          return;
        }
        body.append(el('small', 'studio-panel-meta', `共 ${data.total ?? items.length} 条 · 点击「打开话题」回到对应消息`));
        const list = el('div', 'studio-panel-list');
        for (const item of items) {
          const row = el('article', 'studio-panel-row studio-fav-item');
          const head = el('div', 'studio-fav-head');
          head.append(el('strong', 'studio-fav-title', item.chatTitle || '新话题'),
            el('span', 'studio-topic-badge', item.messageTask && TOPICS[item.messageTask] ? TOPICS[item.messageTask].label : topicLabel(item.task)),
            el('small', 'studio-panel-meta', timeText(item.at)));
          const preview = String(item.text || '').replace(/\s+/g, ' ').trim();
          const text = el('p', 'studio-fav-text', preview.slice(0, 220) + (preview.length > 220 ? '…' : ''));
          const actions = el('div', 'studio-panel-actions');
          const open = el('button', 'btn small', '打开话题'); open.type = 'button';
          open.onclick = () => { closePanel(); loadChat(item.chatId, item.messageId ? { messageId: item.messageId } : {}); };
          const remove = el('button', 'btn small', '取消收藏'); remove.type = 'button';
          remove.onclick = async () => {
            try {
              await chatRequest({ action: 'bookmark', id: item.chatId, messageId: item.messageId, bookmarked: false });
              if (chatId === item.chatId && chatMeta) chatMeta.bookmarks = (chatMeta.bookmarks || []).filter(id => id !== item.messageId);
              await paint();
              setStatus('已取消收藏');
            } catch (error) { setStatus(error.message); }
          };
          actions.append(open, remove);
          row.append(head, text, actions);
          list.append(row);
        }
        body.append(list);
      } catch (error) {
        body.replaceChildren(el('p', 'studio-empty', '读取收藏失败：' + error.message));
      }
    };
    await paint();
  }

  /* ---------- 跨话题消息搜索 ---------- */
  function queueMessageSearch() {
    const term = ($('studioSearch').value || '').trim();
    clearTimeout(searchTimer);
    if (!term) { messageHits = null; renderTopics(); return; }
    if (!messageHits || messageHits.term !== term) messageHits = { term, list: [], loading: true };
    renderTopics();
    searchTimer = setTimeout(async () => {
      const asked = term;
      try {
        const result = await chatRequest({ action: 'search', query: asked });
        if (($('studioSearch').value || '').trim() !== asked) return;
        messageHits = { term: asked, list: result.results || [], loading: false };
      } catch {
        if (($('studioSearch').value || '').trim() !== asked) return;
        messageHits = { term: asked, list: [], loading: false, error: true };
      }
      renderTopics();
    }, 260);
  }

  /* ---------- 命题落地：保存到题库 / 应用到题目 ---------- */
  function toggleLanding(msg, body) {
    let box = body.querySelector(':scope > .studio-landing');
    if (box) { box.hidden = !box.hidden; if (!box.hidden) box.scrollIntoView({ block: 'nearest' }); return; }
    box = el('section', 'studio-landing');
    box.dataset.kind = msg.task;
    body.append(box);
    if (msg.task === 'draft') openDraftLanding(box, msg);
    else openProofLanding(box, msg);
    box.scrollIntoView({ block: 'nearest' });
  }
  function landingHead(title, hint, box) {
    const head = el('div', 'studio-landing-head');
    const titles = el('div', 'studio-landing-titles');
    titles.append(el('strong', '', title), el('small', '', hint));
    const closeBtn = el('button', 'studio-landing-x', '收起');
    closeBtn.type = 'button';
    closeBtn.onclick = () => { box.hidden = true; };
    head.append(titles, closeBtn);
    return head;
  }
  async function openDraftLanding(box, msg) {
    box.replaceChildren();
    box.append(landingHead('保存到题库', '解析题面 → 生成并校验测试点 → 存为未发布草稿（管理员）', box));
    const error = el('p', 'studio-landing-error'); error.hidden = true;
    const loading = el('p', 'studio-landing-loading', '正在解析题面结构…');
    box.append(loading, error);
    const fail = message => { error.textContent = message; error.hidden = false; setStatus(message, 'bad'); };
    let state;
    try {
      const data = await aiLanding({ action: 'parse', task: 'draft', text: msg.text });
      state = { parsed: data.parsed, topics: data.topics || [], defaultTopic: data.defaultTopic || '', token: '', validation: null, tests: [] };
    } catch (err) { loading.hidden = true; fail(err.message || '解析题面失败'); return; }
    loading.hidden = true;
    const parsed = state.parsed;
    if (!parsed || (!parsed.title && !parsed.description)) { fail('没有从消息中解析出题目名称与描述，请确认这是一条完整的原创命题结果'); return; }

    const form = el('div', 'studio-landing-form');
    const fields = {};
    const makeInput = (label, value, attrs = {}) => {
      const wrap = el('label', 'studio-landing-field');
      wrap.append(el('span', '', label));
      const input = el('input', 'filter-input');
      input.type = attrs.type || 'text';
      if (attrs.min !== undefined) input.min = String(attrs.min);
      if (attrs.max !== undefined) input.max = String(attrs.max);
      input.value = value ?? '';
      wrap.append(input);
      form.append(wrap);
      return input;
    };
    fields.title = makeInput('题目名称（可修改）', parsed.title);
    const topicWrap = el('label', 'studio-landing-field');
    topicWrap.append(el('span', '', '所属专题'));
    fields.topic = el('select', 'filter-input');
    for (const topic of state.topics) fields.topic.add(new Option(topic.label || topic.id, topic.id));
    fields.topic.value = state.topics.some(t => t.id === state.defaultTopic) ? state.defaultTopic : (state.topics[0]?.id || '');
    topicWrap.append(fields.topic);
    form.append(topicWrap);
    fields.chapter = makeInput('章节名称', state.topics.find(t => t.id === fields.topic.value)?.label || '');
    fields.difficulty = makeInput('难度（1～100）', '50', { type: 'number', min: 1, max: 100 });
    fields.score = makeInput('分值', '10', { type: 'number', min: 1, max: 1000 });
    fields.topic.onchange = () => {
      const label = state.topics.find(t => t.id === fields.topic.value)?.label || '';
      if (!fields.chapter.value.trim() || state.topics.some(t => t.label === fields.chapter.value.trim())) fields.chapter.value = label;
    };
    box.append(form);

    if (parsed.missing?.length) box.append(el('p', 'studio-landing-warn', '结构提示：缺少「' + parsed.missing.join('」「') + '」。仍可尝试生成测试点，保存前请确认题面完整、样例可靠。'));
    const preview = el('div', 'studio-landing-preview');
    const addBlock = (label, text, open = false) => {
      if (!String(text || '').trim()) return;
      const details = document.createElement('details');
      details.className = 'studio-landing-block';
      details.open = open;
      const summary = document.createElement('summary');
      summary.textContent = label;
      details.append(summary, el('pre', '', text));
      preview.append(details);
    };
    addBlock('题目描述（' + parsed.description.length + ' 字）', parsed.description, true);
    addBlock('输入格式', parsed.inputFormat);
    addBlock('输出格式', parsed.outputFormat);
    addBlock('数据范围与子任务', parsed.limits);
    addBlock('说明', parsed.notes);
    if (parsed.samples.length) {
      const sampleBox = el('div', 'studio-landing-samples');
      sampleBox.append(el('small', '', `解析到 ${parsed.samples.length} 组样例：`));
      for (const [index, sample] of parsed.samples.entries()) {
        const item = document.createElement('details');
        item.className = 'studio-landing-sample';
        const summary = document.createElement('summary');
        summary.textContent = `样例 ${index + 1} · 输入 ${sample.input.length} 字 / 输出 ${sample.output.length} 字` + (sample.explanation ? ' · 含解释' : '');
        const grid = el('div', 'studio-landing-sample-grid');
        const inCol = el('div', ''); inCol.append(el('small', '', '输入'), el('pre', '', sample.input));
        const outCol = el('div', ''); outCol.append(el('small', '', '输出'), el('pre', '', sample.output));
        grid.append(inCol, outCol);
        item.append(summary, grid);
        if (sample.explanation) item.append(el('p', 'studio-landing-sample-note', sample.explanation));
        sampleBox.append(item);
      }
      preview.append(sampleBox);
    }
    box.append(preview);

    const actions = el('div', 'studio-landing-actions');
    const runBtn = el('button', 'btn small', '生成并校验测试点'); runBtn.type = 'button';
    const saveBtn = el('button', 'btn primary small', '保存为题库草稿（未发布）'); saveBtn.type = 'button'; saveBtn.disabled = true;
    actions.append(runBtn, saveBtn);
    box.append(actions);
    const step = el('p', 'studio-landing-step', '校验通过后才可保存；未通过时会说明原因，可检查题面与样例后重试。');
    box.append(step);
    const result = el('div', 'studio-landing-result'); result.hidden = true;
    box.append(result);

    runBtn.onclick = async () => {
      error.hidden = true;
      runBtn.disabled = true;
      saveBtn.disabled = true;
      step.textContent = '正在生成参考解、错误解与测试点，并在判题沙箱逐个运行校验（约 15～40 秒）…';
      setStatus('正在生成并校验测试点…', 'busy');
      try {
        const data = await aiLanding({ action: 'tests', task: 'draft', text: msg.text });
        state.token = data.token || '';
        state.validation = data.validation || null;
        state.tests = data.tests || [];
        if (data.parsed) state.parsed = data.parsed;
        result.hidden = false;
        result.replaceChildren();
        const v = state.validation || {};
        const ok = !!v.ok && !!state.token;
        const head = el('div', 'studio-landing-verdict ' + (ok ? 'is-ok' : 'is-bad'));
        const wa = (v.wrong || []).filter(status => status === 'WA').length;
        head.append(el('strong', '', ok ? '测试点校验通过' : '测试点校验未通过'));
        head.append(el('span', '', ok
          ? `参考解 ${v.passed ?? 0}/${v.total ?? state.tests.length} 全部通过；错误解在 ${wa}/${v.total ?? state.tests.length} 个测试点答案错误`
          : (v.reasons?.length ? v.reasons.join('；') : '未通过校验')));
        result.append(head);
        if (v.conflicts?.length) result.append(el('p', 'studio-landing-warn', '模型生成的输出与题目样例不一致，已保留样例值：' + v.conflicts.slice(0, 2).map(c => `输入「${c.sample}」样例输出 ${c.expected}，模型给出 ${c.generated}`).join('；')));
        if (state.tests.length) {
          const table = document.createElement('table');
          table.className = 'studio-landing-table';
          const thead = document.createElement('thead');
          thead.innerHTML = '<tr><th>#</th><th>来源</th><th>输入</th><th>预期输出</th><th>参考解</th><th>错误解</th></tr>';
          table.append(thead);
          const tbody = document.createElement('tbody');
          for (const [index, test] of state.tests.entries()) {
            const tr = document.createElement('tr');
            const input = String(test.input || '').replace(/\n/g, '↵');
            const expected = String(test.expected || '').replace(/\n/g, '↵');
            const cut = (text, size) => (text.length > size ? text.slice(0, size) + '…' : text);
            tr.append(
              el('td', '', String(index + 1)),
              el('td', '', test.source === 'sample' ? '样例' : '生成'),
              el('td', 'mono', cut(input, 70)),
              el('td', 'mono', cut(expected, 40)),
              el('td', 'mono', v.reference?.[index] || '-'),
              el('td', 'mono', v.wrong?.[index] || '-'),
            );
            tbody.append(tr);
          }
          table.append(tbody);
          const scroller = el('div', 'studio-landing-table-wrap');
          scroller.append(table);
          result.append(scroller);
        }
        step.textContent = ok ? '校验通过，可以保存为题库草稿（未发布，需到后台复核后发布）。' : '未通过校验：请回到对话检查题面与样例，修改或重新生成后再试。';
        saveBtn.disabled = !ok;
        setStatus(ok ? `测试点校验通过（${state.tests.length} 个测试点）` : '测试点校验未通过', ok ? 'ok' : 'bad');
      } catch (err) {
        step.textContent = '生成或校验失败，可稍后重试。';
        fail(err.message || '生成并校验测试点失败');
      } finally { runBtn.disabled = false; }
    };

    saveBtn.onclick = async () => {
      if (!state.token) return;
      error.hidden = true;
      saveBtn.disabled = true;
      const original = saveBtn.textContent;
      saveBtn.textContent = '正在保存…';
      try {
        const data = await aiLanding({ action: 'save', token: state.token, overrides: {
          title: fields.title.value.trim(), topic: fields.topic.value, chapter: fields.chapter.value.trim(),
          difficulty: Number(fields.difficulty.value), score: Number(fields.score.value),
        } });
        setStatus(`已保存到题库草稿：${data.id} ${data.title}（未发布，共 ${data.tests} 个测试点）`, 'ok');
        box.replaceChildren(landingHead('保存到题库', '已写入题库草稿', box));
        const done = el('div', 'studio-landing-done');
        done.append(el('strong', '', '已保存为未发布草稿'));
        done.append(el('p', '', `题号 ${data.id} · ${data.title} · ${data.chapter || ''} · 难度 ${data.difficulty} · 分值 ${data.score} · ${data.tests} 个测试点`));
        done.append(el('p', 'studio-landing-warn', '题目不会直接展示给学生。请到后台「题库管理」打开该题复核题面、样例与测试点，确认无误后再发布。'));
        const doneActions = el('div', 'studio-landing-actions');
        if (jump) { const open = el('button', 'btn small', '打开题目'); open.type = 'button'; open.onclick = () => { close(); jump(data.id); }; doneActions.append(open); }
        const again = el('button', 'btn small', '关闭'); again.type = 'button'; again.onclick = () => { box.hidden = true; }; doneActions.append(again);
        done.append(doneActions);
        box.append(done);
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = original;
        fail(err.message || '保存到题库失败');
      }
    };
  }

  async function openProofLanding(box, msg) {
    box.replaceChildren();
    box.append(landingHead('应用校对修订', '把修订后的完整题面写回指定题目（只更新题面文字，不改测试点与样例）', box));
    const error = el('p', 'studio-landing-error'); error.hidden = true;
    const row = el('div', 'studio-landing-form studio-landing-inline');
    const idWrap = el('label', 'studio-landing-field');
    idWrap.append(el('span', '', '要应用的题号'));
    const idInput = el('input', 'filter-input');
    idInput.type = 'text';
    idInput.placeholder = '如 b01 或公开题号';
    idWrap.append(idInput);
    const previewBtn = el('button', 'btn small', '解析并预览差异'); previewBtn.type = 'button';
    row.append(idWrap, previewBtn);
    const out = el('div', 'studio-landing-result'); out.hidden = true;
    box.append(row, error, out);
    let token = '';
    const fail = message => { error.textContent = message; error.hidden = false; setStatus(message, 'bad'); };

    previewBtn.onclick = async () => {
      error.hidden = true;
      const questionId = idInput.value.trim();
      if (!questionId) { fail('请输入要应用的题号'); idInput.focus(); return; }
      previewBtn.disabled = true;
      const original = previewBtn.textContent;
      previewBtn.textContent = '正在解析…';
      out.hidden = true;
      try {
        const data = await aiLanding({ action: 'proof-preview', text: msg.text, questionId });
        token = data.token || '';
        out.hidden = false;
        out.replaceChildren();
        const head = el('div', 'studio-landing-question');
        head.append(el('strong', '', `${data.question.id} · ${data.question.title || '未命名题目'}`));
        if (data.question.version) head.append(el('small', '', '当前版本 ' + data.question.version));
        out.append(head);
        if (data.proof?.conclusion) out.append(el('p', 'studio-landing-conclusion', '校对结论：' + data.proof.conclusion));
        if (Array.isArray(data.proof?.issues) && data.proof.issues.length) out.append(el('p', 'studio-landing-step', `校对报告列出 ${data.proof.issues.length} 项问题（见上方报告），下面只预览将被写入的字段。`));
        if (!data.token) {
          out.append(el('p', 'studio-landing-warn', data.message || '修订稿与原题题面一致，无需更新。'));
          return;
        }
        const changed = (data.diff.fields || []).filter(field => field.changed);
        const unchanged = (data.diff.fields || []).filter(field => !field.changed);
        const list = el('div', 'studio-landing-diff');
        for (const field of changed) {
          const card = document.createElement('details');
          card.className = 'studio-landing-block studio-landing-diff-item';
          card.open = true;
          const summary = document.createElement('summary');
          summary.textContent = `${field.label} · 将被更新（原 ${field.before.length} 字 → 新 ${field.after.length} 字）`;
          const grid = el('div', 'studio-landing-diff-grid');
          const beforeCol = el('div', ''); beforeCol.append(el('small', '', '原题面'), el('pre', '', field.before || '（空）'));
          const afterCol = el('div', ''); afterCol.append(el('small', '', '修订后'), el('pre', '', field.after));
          grid.append(beforeCol, afterCol);
          card.append(summary, grid);
          list.append(card);
        }
        out.append(list);
        if (unchanged.length) out.append(el('p', 'studio-landing-step', '未变化字段：' + unchanged.map(f => f.label).join('、')));
        const actions = el('div', 'studio-landing-actions');
        const applyBtn = el('button', 'btn primary small', `应用到题目（更新 ${changed.length} 个字段）`); applyBtn.type = 'button';
        applyBtn.onclick = async () => {
          if (!token) return;
          if (!confirm(`将修订后的题面写回题目 ${data.question.id}？\n\n只更新：${changed.map(f => f.label).join('、')}；测试点、样例与参考代码不变，题面会立即更新。`)) return;
          applyBtn.disabled = true;
          applyBtn.textContent = '正在应用…';
          try {
            const saved = await aiLanding({ action: 'proof-apply', token });
            token = '';
            setStatus(`已把修订题面应用到 ${saved.id}${saved.version ? '（判题版本 ' + saved.version + '）' : ''}`, 'ok');
            const done = el('div', 'studio-landing-done');
            done.append(el('strong', '', '修订已写回题目'));
            done.append(el('p', '', `题号 ${saved.id} · ${saved.title || ''} · 判题版本 ${saved.version || '-'} · 更新字段：${(saved.fields || []).join(', ')}`));
            done.append(el('p', 'studio-landing-warn', '测试点、样例与参考代码未改变；只修改题面文字时判题版本号保持不变（版本号仅随测试点、模板与限制变化）。如已发布，改动会立即对学生可见，请复核后再继续使用。'));
            const closeBtn = el('button', 'btn small', '关闭'); closeBtn.type = 'button'; closeBtn.onclick = () => { box.hidden = true; };
            const actionsRow = el('div', 'studio-landing-actions'); actionsRow.append(closeBtn);
            done.append(actionsRow);
            out.replaceChildren(done);
          } catch (err) {
            applyBtn.disabled = false;
            applyBtn.textContent = `应用到题目（更新 ${changed.length} 个字段）`;
            fail(err.message || '应用修订失败');
          }
        };
        actions.append(applyBtn);
        out.append(actions);
        setStatus(`已解析修订稿：${changed.length} 个字段将被更新`);
      } catch (err) { fail(err.message || '解析校对结果失败'); }
      finally { previewBtn.disabled = false; previewBtn.textContent = original; }
    };
  }

  /* ---------- 模型与参数 ---------- */
  function renderModelOptions() {
    const select = $('studioModel');
    const previous = params.model || select.value || 'auto';
    select.replaceChildren();
    select.add(new Option(personalInfo?.enabled ? '自动调度（优先个人 API）' : '自动调度', 'auto'));
    const seen = new Set(['auto']);
    for (const model of catalog) {
      if (!model || seen.has(model.id) || model.installed === false) continue;
      seen.add(model.id);
      select.add(new Option(model.label || model.id, model.id));
    }
    select.value = previous && [...select.options].some(option => option.value === previous) ? previous : 'auto';
    updateProviderButton();
  }
  function updateProviderButton() {
    const button = $('studioProviderBtn');
    if (!button) return;
    const active = !!personalInfo?.enabled;
    button.textContent = active ? '我的 API · 已启用' : '我的 API';
    button.classList.toggle('is-active', active);
    button.title = active ? `自动调度优先使用个人 API：${personalInfo.defaultModel || ''}` : '配置个人 API Key';
  }
  async function ensureModels(force = false) {
    modes.update(null);trace(null);
    try {
      const info = await tutorStatus();
      modes.update(info.access);trace(info.access);
      personalInfo = info.personal || null;
      catalog = Array.isArray(info.catalog) ? info.catalog : [];
      renderModelOptions();
      modelsLoaded = true;
      renderParamsExtra();
      updateHeader();
    } catch { /* 保留自动调度 */ }
  }

  function applyParamsToInputs() {
    $('studioStrength').value = ['light', 'standard', 'deep'].includes(params.strength) ? params.strength : 'standard';
    const modelSelect = $('studioModel');
    if ([...modelSelect.options].some(option => option.value === params.model)) modelSelect.value = params.model;
    $('studioTemp').value = params.temperature ?? '';
    $('studioMaxTokens').value = params.maxTokens ?? '';
    $('studioContext').value = params.context ?? '';
    $('studioThinking').value = params.thinking ?? '';
    $('studioThinking').dispatchEvent(new Event('change'));
    $('studioUseKnowledge').checked = !!params.useKnowledge;
    if ($('studioSummaryOnly')) $('studioSummaryOnly').checked = summaryOnly;
  }

  function readParamsFromInputs() {
    const next = { ...params };
    next.model = $('studioModel').value || 'auto';
    next.strength = ['light', 'standard', 'deep'].includes($('studioStrength').value) ? $('studioStrength').value : 'standard';
    const tempRaw = ($('studioTemp').value || '').trim();
    if (tempRaw !== '') {
      const value = Number(tempRaw);
      if (!Number.isFinite(value) || value < 0 || value > 1) throw Error('温度需为 0～1 之间的数字');
      next.temperature = value;
    } else next.temperature = '';
    const maxRaw = ($('studioMaxTokens').value || '').trim();
    if (maxRaw !== '') {
      const value = Number(maxRaw);
      if (!Number.isFinite(value) || !Number.isInteger(value) || value < 128 || value > 8192) throw Error('最大 Token 需为 128～8192 之间的整数');
      next.maxTokens = value;
    } else next.maxTokens = '';
    next.context = $('studioContext').value || '';
    next.thinking = $('studioThinking').value || '';
    next.useKnowledge = $('studioUseKnowledge').checked;
    return next;
  }

  function updateHeader() {
    const title = chatMeta?.title || (messages.length ? '新话题' : (dialog.open && $('studioChat').hidden ? 'AI 工作台' : topicLabel(task)));
    $('studioTitle').textContent = title;
    const naming = chatMeta?.titleSource === 'pending';
    $('studioTitle').classList.toggle('is-naming', naming);
    $('studioTitleBadge').hidden = !naming;
    $('studioTitleBadge').textContent = naming ? '✦ 智能命名中…' : '';
    $('studioTaskSelect').value = task;
    const metaParts = [];
    if (messages.length) metaParts.push(messages.length + ' 条消息');
    if (chatMeta?.hasSummary) metaParts.push('已压缩 ' + (chatMeta.summaryCount || 0) + ' 条');
    $('studioHeadMeta').textContent = metaParts.join(' · ');
    $('studioExportBtn').hidden = !chatId;
    $('studioDeleteBtn').hidden = !chatId;
    $('studioRenameBtn').hidden = !chatId;
    $('studioCompressBtn').hidden = !chatId;
    $('studioUncompressBtn').hidden = !chatId || !chatMeta?.hasSummary;
    $('studioArchiveBtn').hidden = !chatId;
    $('studioArchiveBtn').textContent = chatMeta?.archived ? '取消归档' : '归档话题';
    $('studioArchiveBtn').classList.toggle('is-active', !!chatMeta?.archived);
    const modelLabel = params.model === 'auto' ? (personalInfo?.enabled ? '自动调度（个人 API）' : '自动调度') : (catalog.find(item => item.id === params.model)?.label || params.model);
    const strengthLabel = { light: '简洁', standard: '标准', deep: '深入' }[params.strength] || '标准';
    $('studioParamsBtn').textContent = `${modelLabel} · ${strengthLabel}`;
    $('studioParamsBtn').title = `模型与参数：${modelLabel} · ${strengthLabel}（点击展开）`;
  }

  function renderParamsExtra() {
    const host = $('studioParamsExtra');
    host.replaceChildren();
    const t = topicOf(task);
    let note = '参数仅作用于本话题的后续回答；模型可用范围由管理员配置。';
    if (task === 'structured') {
      const label = el('label', 'studio-param-wide', '输出字段（逗号分隔，可写 名称:类型）');
      const inputEl = el('input', 'filter-input');
      inputEl.id = 'studioFields';
      inputEl.value = structuredFields;
      inputEl.oninput = () => { structuredFields = inputEl.value; };
      label.append(inputEl);
      host.append(label);
      note = '字段类型支持 string、number、integer、boolean、array（字符串数组），未写类型时为 string。';
    } else if (task === 'benchmark') {
      const label = el('label', '', '基准题量（1～29）');
      const inputEl = el('input', 'filter-input');
      inputEl.id = 'studioLimit';
      inputEl.type = 'number';
      inputEl.min = '1'; inputEl.max = '29';
      inputEl.value = String(benchmarkLimit);
      inputEl.oninput = () => { benchmarkLimit = Math.max(1, Math.min(29, Number(inputEl.value) || 5)); };
      label.append(inputEl);
      host.append(label);
      note = '基准评测会依次调用所选模型完成若干道题，耗时较长，请保持页面打开或等待完成。';
    }
    if (WORKSPACE_TASKS.has(task)) {
      const installed = catalog.filter(item => item && item.id !== 'auto' && item.installed !== false);
      const wrap = el('div', 'studio-model-picks');
      wrap.append(el('small', '', task === 'collab' ? '协作模型（可选 2～3 个；不选则自动使用可用模型）' : '任务模型（可选 1 个；不选则自动选择）'));
      const grid = el('div', 'studio-model-grid');
      for (const model of installed) {
        const label = el('label', 'studio-model-pick');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = wsModels.includes(model.id);
        box.onchange = () => {
          if (box.checked) {
            if (task === 'collab') { if (wsModels.length >= 3) { box.checked = false; return; } wsModels = [...new Set([...wsModels, model.id])]; }
            else wsModels = [model.id];
          } else wsModels = wsModels.filter(id => id !== model.id);
          if (task !== 'collab') renderParamsExtra();
        };
        label.append(box, el('span', '', model.label || model.id));
        grid.append(label);
      }
      if (installed.length) wrap.append(grid);
      host.append(wrap);
    }
    if (t.needsImage) note = '该话题需要图片：请先在输入区添加图片，再发送消息。';
    if (task === 'complete' || task === 'refactor') note = '会自动带入当前编辑器代码；补全使用光标位置，重构使用当前选中片段。';
    if (task === 'document') note = '可在输入区添加 PDF / DOCX 文档（不超过 6 MB），也可直接粘贴文本材料。';
    if (task === 'draft') note = '命题将包含题目描述、输入/输出格式、数据范围与子任务、至少 2 组带解释的样例和说明；可在提问中说明知识点、难度、数据范围与特殊要求。';
    if (task === 'proof') note = '粘贴或带入题面后发送，将输出总体结论、问题清单与可直接替换的修订稿。';
    if (task === 'practice') note = '智能找题会检索本地题库，并在回答下方显示可点击的题目卡片。';
    if (task === 'knowledge') note = '知识库问答会在每轮自动检索可用资料并附来源；可在左侧「知识库资料」中导入或管理资料。';
    if (personalInfo?.enabled) note = `当前自动调度优先使用个人 API（${personalInfo.defaultModel || '已启用'}），不消耗平台额度。` + note;
    $('studioParamsNote').textContent = note;
    $('studioDocBtn').hidden = false;
  }

  function applyTaskUi() {
    const t = topicOf(task);
    input.placeholder = t.placeholder || '输入消息，Enter 发送，Shift+Enter 换行';
    $('studioHint').textContent = t.needsImage ? '请先添加图片' : '';
    renderParamsExtra();
    updateHeader();
  }

  /* ---------- 上下文（自动读取、可移除） ---------- */
  function collectPageContext() {
    let base = {};
    try { if (typeof getContext === 'function') base = getContext() || {}; } catch { /* ignore */ }
    if (!base || typeof base !== 'object' || Array.isArray(base)) base = {};
    base = { ...base };
    if (extraPage && typeof extraPage === 'object') {
      for (const [key, value] of Object.entries(extraPage)) {
        if (value !== undefined && value !== null && value !== '') base[key] = value;
      }
    }
    return base;
  }

  function renderContext() {
    const chips = $('studioCtxChips');
    chips.replaceChildren();
    const list = $('studioCtxList');
    list.replaceChildren();
    const auto = ctxPrefs.auto;
    $('studioAutoCtx').checked = auto;
    const available = contextItems.filter(item => item.available);
    if (!auto) {
      chips.append(el('span', 'studio-ctx-off', '自动读取已关闭'));
    } else if (!available.length) {
      chips.append(el('span', 'studio-ctx-off', '当前页面没有可自动读取的内容'));
    } else {
      for (const item of available) {
        const disabled = ctxPrefs.disabled.includes(item.key);
        const chip = el('button', 'studio-ctx-chip' + (disabled ? ' is-off' : ''));
        chip.type = 'button';
        chip.title = item.detail || item.label;
        chip.dataset.ctxKey = item.key;
        chip.append(el('span', '', item.label), el('em', '', disabled ? '＋' : '×'));
        chip.onclick = () => {
          if (ctxPrefs.disabled.includes(item.key)) ctxPrefs.disabled = ctxPrefs.disabled.filter(key => key !== item.key);
          else ctxPrefs.disabled = [...ctxPrefs.disabled, item.key];
          saveCtxPrefs();
          renderContext();
        };
        chips.append(chip);
      }
    }
    let count = 0;
    for (const item of available) {
      const disabled = !auto || ctxPrefs.disabled.includes(item.key);
      const row = el('li', disabled ? 'is-off' : '');
      row.append(el('strong', '', item.label), el('span', '', item.detail || ''));
      list.append(row);
      if (!disabled) count++;
    }
    $('studioCtxSummary').textContent = '上下文说明';
    $('studioCtxDetail').title = auto
      ? `已读取 ${count} 项，点击上方标签可移除或恢复`
      : '自动读取已关闭，仅发送手动引用的话题';
    $('studioCtxDetail').hidden = !available.length;
  }

  async function refreshContext() {
    const seq = ++ctxSeq;
    try {
      const res = await chatRequest({ action: 'context', page: collectPageContext(), task, useKnowledge: params.useKnowledge });
      if (seq !== ctxSeq) return;
      contextItems = Array.isArray(res.items) ? res.items : [];
      renderContext();
    } catch { /* 预览失败时保留上次结果 */ }
  }

  function includeKeys() {
    if (!ctxPrefs.auto) return [];
    const disabled = new Set(ctxPrefs.disabled);
    if (contextItems.length) {
      return contextItems.filter(item => item.available && !disabled.has(item.key)).map(item => item.key);
    }
    return ALL_KEYS.filter(key => !disabled.has(key) && (key !== 'knowledge' || params.useKnowledge) && (key !== 'page' || isAdmin()));
  }

  /* ---------- 引用话题 ---------- */
  function renderRefs() {
    const row = $('studioRefRow');
    const host = $('studioRefChips');
    host.replaceChildren();
    row.hidden = refs.length === 0;
    for (const ref of refs) {
      const chip = el('span', 'studio-ref-chip');
      chip.append(el('span', '', '话题：' + (ref.title || '未命名话题')));
      const remove = el('button', '', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', '移除引用话题');
      remove.onclick = () => { refs = refs.filter(item => item.chatId !== ref.chatId); renderRefs(); renderRefList(); };
      chip.append(remove);
      host.append(chip);
    }
  }

  function renderRefList() {
    const host = $('studioRefList');
    if (!host) return;
    host.replaceChildren();
    const term = ($('studioRefSearch').value || '').trim().toLowerCase();
    const list = [...chats, ...archivedChats].filter(item => item.id !== chatId && (!term || String(item.title || '').toLowerCase().includes(term) || topicLabel(item.task).toLowerCase().includes(term)));
    if (!list.length) { host.append(el('p', 'studio-empty', '没有可引用的其他话题')); return; }
    for (const item of list) {
      const selected = refs.some(ref => ref.chatId === item.id);
      const row = el('button', 'studio-ref-item' + (selected ? ' is-selected' : ''));
      row.type = 'button';
      row.append(el('span', 'studio-topic-badge', topicLabel(item.task)), el('span', 'studio-ref-title', item.title || '新话题'), el('small', '', selected ? '已引用' : '点击引用'));
      row.onclick = () => {
        if (selected) refs = refs.filter(ref => ref.chatId !== item.id);
        else if (refs.length >= 4) { setStatus('最多同时引用 4 个话题'); return; }
        else refs = [...refs, { chatId: item.id, title: item.title || '新话题' }];
        renderRefs();
        renderRefList();
      };
      host.append(row);
    }
  }

  function openRefPicker() {
    const picker = $('studioRefPicker');
    picker.hidden = false;
    $('studioRefBtn').setAttribute('aria-expanded', 'true');
    $('studioRefSearch').value = '';
    renderRefList();
    $('studioRefSearch').focus();
  }
  function closeRefPicker() {
    $('studioRefPicker').hidden = true;
    $('studioRefBtn')?.setAttribute('aria-expanded', 'false');
  }

  /* ---------- 引用消息、图片、文档、语音 ---------- */
  function renderQuote() {
    const box = $('studioQuote');
    box.hidden = !quote;
    if (quote) $('studioQuoteText').textContent = '引用' + (quote.role === 'assistant' ? '助手' : '用户') + '消息：' + quote.text.replace(/\s+/g, ' ').slice(0, 120);
  }

  function showImage() {
    $('studioImagePreview').src = 'data:image/jpeg;base64,' + pendingImage.data;
    $('studioImagePreview').hidden = false;
    updateAttachNote();
  }
  function clearImage() {
    pendingImage = null;
    $('studioImageClear').hidden = true;
    $('studioImagePreview').hidden = true;
    $('studioImagePreview').removeAttribute('src');
    updateAttachNote();
  }
  function clearFiles() {
    pendingFiles = [];
    renderFileChips();
    updateAttachNote();
  }
  function renderFileChips() {
    const host = $('studioFileChips');
    host.replaceChildren();
    for (const [index, file] of pendingFiles.entries()) {
      const chip = el('span', 'studio-file-chip');
      chip.title = file.name + ' · ' + (file.size ? Math.max(1, Math.round(file.size / 1024)) + ' KB' : (file.format || '').toUpperCase());
      chip.append(el('span', 'studio-file-chip-name', file.name));
      const remove = el('button', 'studio-file-chip-x', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', '移除文件 ' + file.name);
      remove.onclick = () => { pendingFiles.splice(index, 1); renderFileChips(); updateAttachNote(); };
      chip.append(remove);
      host.append(chip);
    }
  }
  function updateAttachNote() {
    const parts = [];
    if (pendingImage) parts.push('已选图片：' + pendingImage.name);
    if (pendingFiles.length) parts.push('已选文件 ' + pendingFiles.length + ' 个');
    $('studioAttachNote').textContent = parts.join(' · ');
    $('studioImageClear').hidden = !pendingImage;
  }
  /* ---------- 上下文用量显示 ---------- */
  const estimateTokensClient = text => {
    const value = String(text || '');
    if (!value) return 0;
    const cjk = (value.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/g) || []).length;
    return Math.ceil(cjk + (value.length - cjk) / 4);
  };
  const formatTokens = value => {
    const number = Math.max(0, Math.round(Number(value) || 0));
    return number >= 1000 ? (number / 1000).toFixed(1) + 'K' : String(number);
  };
  function currentUsage() {
    const ctx = [...messages].reverse().find(msg => msg.role === 'assistant' && msg.ctx?.contextUsage)?.ctx?.contextUsage || null;
    if (ctx) lastUsage = ctx;
    const limit = Number(lastUsage?.limit) || Number(params.context) || 6144;
    const draft = estimateTokensClient(input.value || '');
    const base = lastUsage ? Math.max(0, Number(lastUsage.used) || 0) : 0;
    const used = base + draft;
    const percent = Math.max(0, Math.min(100, (used / Math.max(1, limit)) * 100));
    return { used, limit, percent, draft, last: lastUsage };
  }
  function updateUsage() {
    const pill = $('studioUsagePill');
    if (!pill) return;
    const { used, limit, percent, draft, last } = currentUsage();
    const pct = percent >= 99.95 ? '100.0' : percent.toFixed(1);
    const fullText = `${pct}% · ${formatTokens(used)} / ${formatTokens(limit)} 上下文已使用`;
    if ($('studioUsagePercent')) $('studioUsagePercent').textContent = pct + '%';
    if ($('studioUsageDetail')) $('studioUsageDetail').textContent = ` · ${formatTokens(used)} / ${formatTokens(limit)}`;
    pill.title = fullText + '（点击查看明细）';
    pill.setAttribute('aria-label', fullText);
    pill.classList.toggle('is-warn', percent >= 80 && percent < 95);
    pill.classList.toggle('is-danger', percent >= 95);
    $('studioUsageRing').style.setProperty('--p', percent.toFixed(1));
    const pop = $('studioUsagePop');
    if (pop.hidden) return;
    pop.replaceChildren();
    pop.append(el('strong', 'studio-usage-pop-title', '上下文用量明细'));
    const bar = el('div', 'studio-usage-bar');
    const fill = el('span');
    fill.style.width = percent.toFixed(1) + '%';
    bar.append(fill);
    pop.append(bar);
    const rows = [
      ['系统与任务提示', last?.prompt || 0],
      ['历史消息', last?.history || 0],
      ['较早摘要', last?.summary || 0],
      ['本轮回答', last?.answer || 0],
      ['当前草稿（估算）', draft],
    ];
    const list = el('div', 'studio-usage-rows');
    for (const [label, value] of rows) {
      const row = el('div', 'studio-usage-row');
      row.append(el('span', '', label), el('b', '', formatTokens(value) + ' tok'));
      list.append(row);
    }
    pop.append(list);
    pop.append(el('small', 'studio-usage-note', `模型窗口 ${formatTokens(limit)} tok${last?.budget ? ' · 可用输入预算 ' + formatTokens(last.budget) + ' tok' : ''}${last ? '' : ' · 发送后按实际用量更新'}`));
  }

  async function jpegBase64(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 16 * 1024 * 1024) throw Error('请选择 16 MB 以内的 PNG、JPEG 或 WebP 图片');
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      for (const max of [1600, 1200, 900, 700]) {
        const ratio = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
        canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
        if (data.length <= 1000000) return data;
      }
      throw Error('图片过大，请裁剪后重试');
    } finally { bitmap.close(); }
  }
  const blobToBase64 = blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });

  async function speak(text, button) {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!snippet) return;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = '生成中…';
    try {
      const data = await p1Request({ task: 'voice', text: snippet });
      const bytes = Uint8Array.from(atob(data.answer), c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play().catch(() => {});
    } catch (error) { setStatus(error.message); }
    finally { button.textContent = label; button.disabled = false; }
  }

  /* ---------- 消息渲染 ---------- */
  function actionButton(label, handler, className = 'studio-msg-action') {
    const button = el('button', className, label);
    button.type = 'button';
    button.onclick = handler;
    return button;
  }

  function contextSummary(ctx) {
    if (!ctx) return '';
    const parts = [];
    if (ctx.thinking) parts.push('思考 ' + ({ off: '关闭', low: '低', medium: '中', high: '高' }[ctx.thinking.level] || '自动'));
    if (ctx.contextLength) parts.push(ctx.contextLength / 1024 + 'K 窗口');
    if (ctx.history) parts.push('历史 ' + ctx.history + ' 条');
    if (ctx.contextUsage) parts.push('上下文 ' + ctx.contextUsage.percent + '%（' + formatTokens(ctx.contextUsage.used) + ' / ' + formatTokens(ctx.contextUsage.limit) + '）');
    if (ctx.summary) parts.push('摘要');
    if (ctx.quote) parts.push('引用消息');
    if (ctx.refs) parts.push('引用话题 ' + ctx.refs + ' 个');
    if (ctx.knowledge) parts.push('知识库 ' + ctx.knowledge + ' 条');
    if (ctx.image) parts.push('图片');
    if (ctx.dkt) parts.push('学习画像');
    return parts.length ? '带入：' + parts.join(' · ') : '';
  }

  function renderQuestionCards(meta) {
    const list = meta?.questions || [];
    if (!list.length) return null;
    const box = el('div', 'studio-qcards');
    const head = el('div', 'studio-qcards-head');
    head.append(el('small', 'studio-qcards-title', `智能找题结果 · ${list.length} 题`));
    if (startPaper && list.length) {
      const start = el('button', 'btn small studio-qcards-start', `开始练习（${list.length} 题）`);
      start.type = 'button';
      start.title = '用这些题开始一次练习：保留提示与 AI 入口，可随时退出';
      start.onclick = () => {
        const ok = startPaper(list.map(item => item.id), '智能找题练习');
        if (ok !== false) { setStatus(`已开始练习 ${list.length} 道题（来自智能找题）`, 'ok'); close(); }
      };
      head.append(start);
    }
    box.append(head);
    for (const q of list) {
      const card = el('div', 'studio-qcard');
      const info = el('div', 'studio-qcard-info');
      info.append(el('strong', '', q.title || q.id), el('small', '', `${q.id}${q.chapter ? ' · ' + q.chapter : ''} · 难度 ${q.difficulty ?? '-'}%`));
      card.append(info);
      if (jump) {
        const open = el('button', 'btn small', '打开');
        open.type = 'button';
        open.onclick = () => { close(); jump(q.id); };
        card.append(open);
      }
      box.append(card);
    }
    return box;
  }

  function renderMastery(meta) {
    const data = meta?.mastery;
    if (!data) return null;
    const box = el('div', 'studio-mastery');
    const rows = (data.rows || []).slice(0, 8);
    if (rows.length) {
      box.append(el('small', 'studio-qcards-title', '专题掌握度（DKT 估计，仅供参考）'));
      for (const row of rows) {
        const line = el('div', 'studio-mastery-row');
        const pct = row.probability == null ? null : Math.round(row.probability * 100);
        line.append(el('span', 'studio-mastery-name', row.title || row.topic));
        const bar = document.createElement('progress');
        bar.max = 100;
        bar.value = pct ?? 0;
        bar.setAttribute('aria-label', (row.title || row.topic) + ' 掌握度估计');
        line.append(bar, el('b', '', pct == null ? '暂无样本' : pct + '%'));
        box.append(line);
      }
    }
    const steps = (data.path || []).slice(0, 6);
    if (steps.length) {
      box.append(el('small', 'studio-qcards-title', data.settings ? '个性化学习路径' : '推荐练习顺序'));
      for (const [index, step] of steps.entries()) {
        const item = el('div', 'studio-path-step');
        item.append(el('strong', '', `${index + 1}. ${step.title}`), el('small', '', step.reason + (step.estimatedMinutes ? ` · 预计 ${step.estimatedMinutes} 分钟` : '')));
        if (step.questions?.length) {
          const links = el('div', 'studio-path-links');
          for (const q of step.questions) {
            if (jump) {
              const link = el('button', 'studio-link-btn', q.title + ' · ' + (q.difficulty ?? '-') + '%');
              link.type = 'button';
              link.onclick = () => { close(); jump(q.id); };
              links.append(link);
            } else links.append(el('span', 'studio-path-q', q.title));
          }
          item.append(links);
        }
        box.append(item);
      }
    }
    return box.childElementCount ? box : null;
  }

  async function refreshSummaryView(messageId) {
    const top = thread.scrollTop;
    await renderThread();
    autoScroll = false;
    thread.scrollTop = top;
    const box = thread.querySelector('[data-msg="' + messageId + '"] .studio-msg-files');
    if (box) box.open = true;
    updateScrollBtn();
  }

  function buildMessage(msg) {
    const pending = String(msg.id).startsWith('pending-');
    const item = el('article', 'studio-msg ' + msg.role + (pending ? ' is-pending' : ''));
    item.dataset.msg = msg.id;
    if (msg.role === 'user') {
      const bubble = el('div', 'studio-bubble');
      if (Array.isArray(msg.refs) && msg.refs.length) {
        const refsBox = el('div', 'studio-msg-refs');
        for (const ref of msg.refs) refsBox.append(el('span', 'studio-msg-ref', '引用话题：' + (ref.title || '')));
        bubble.append(refsBox);
      }
      if (msg.quote) {
        const quoteBox = el('blockquote', 'studio-msg-quote', '引用' + (msg.quote.role === 'assistant' ? '助手' : '用户') + '：' + String(msg.quote.text || '').replace(/\s+/g, ' ').slice(0, 120));
        bubble.append(quoteBox);
      }
      if (msg.image) bubble.append(el('div', 'studio-msg-image-note', msg.imageText ? '含图片（识别内容已保存）' : '含图片'));
      if (msg.docName) bubble.append(el('div', 'studio-msg-image-note', '含文档：' + msg.docName));
      if (Array.isArray(msg.files) && msg.files.length) {
        const details = document.createElement('details');
        details.className = 'studio-msg-files';
        const ready = msg.files.filter(file => file.summary && !file.summaryStale).length;
        const summary = document.createElement('summary');
        summary.textContent = ready
          ? `附件 ${msg.files.length} 个 · 追问摘要 ${ready}/${msg.files.length}（每条 ≤300 字）`
          : `附件 ${msg.files.length} 个 · 尚未生成追问摘要（使用原文摘录）`;
        details.append(summary);
        if (msg.files.some(file => file.summaryStale || file.summaryError)) details.open = true;
        for (const [index, file] of msg.files.entries()) {
          const row = el('div', 'studio-msg-file');
          const budget = Number(file.summaryBudget) || 300;
          const text = String(file.summary || '');
          const badges = [];
          if (file.summaryStale) badges.push('摘要已失效，待重算');
          else if (text) badges.push(file.summarySource === 'edited' ? '人工编辑' : '模型生成');
          if (file.summaryError) badges.push('上次生成失败');
          const head = el('div', 'studio-msg-file-head');
          head.append(el('strong', '', (file.name || '文件') + (file.chars ? ' · ' + file.chars + ' 字' : '') + (file.truncated ? '（截取）' : '')));
          head.append(el('small', 'studio-msg-file-meta', `来源附件：${file.name || '文件'} · 摘要 ${text.length}/${budget} 字${badges.length ? ' · ' + badges.join(' · ') : ''}`));
          row.append(head);
          let summaryP = null;
          if (file.summaryStale) {
            row.append(el('p', 'studio-msg-file-note', '摘要与附件原文不一致，将在下次追问时自动重算；当前回退原文前 600 字摘录（原文已保留）。'));
          } else if (!text) {
            row.append(el('p', 'studio-msg-file-note', (file.summaryError ? `上次生成失败：${file.summaryError}。` : '尚未生成摘要。') + '追问时回退原文前 600 字摘录，原文已保留。'));
          } else {
            summaryP = el('p', 'studio-msg-file-summary', text);
            row.append(summaryP);
          }
          const actions = el('div', 'studio-msg-file-actions');
          if (!pending && chatId) {
            const regen = actionButton('重新生成', async () => {
              if (!chatId || busy) return;
              regen.disabled = true; edit.disabled = true;
              const oldLabel = regen.textContent;
              regen.textContent = '正在生成…';
              setStatus(`正在重新生成「${file.name}」的追问摘要…`, 'busy');
              try {
                const result = await chatRequest({ action: 'file-summary', id: chatId, messageId: msg.id, fileIndex: index, op: 'regenerate' });
                if (result?.chat) { messages = result.chat.messages; chatMeta = result.chat; }
                setStatus(`已重新生成「${file.name}」的追问摘要`, 'ok');
                await refreshSummaryView(msg.id);
              } catch (error) {
                try {
                  const data = await chatRequest({ action: 'get', id: chatId });
                  messages = data.chat.messages; chatMeta = data.chat;
                  await refreshSummaryView(msg.id);
                } catch { /* 忽略刷新失败 */ }
                setStatus((error.message || '摘要生成失败') + '（后续追问已回退原文摘录，原文保留）');
              } finally {
                regen.disabled = false; edit.disabled = false; regen.textContent = oldLabel;
              }
            }, 'studio-msg-file-action');
            const edit = actionButton('编辑', () => {
              if (row.querySelector('.studio-msg-file-editor')) return;
              const editor = el('textarea', 'studio-msg-file-editor');
              editor.rows = 3; editor.maxLength = budget; editor.value = text;
              editor.setAttribute('aria-label', '编辑 ' + (file.name || '附件') + ' 的追问摘要');
              editor.placeholder = '输入不超过 ' + budget + ' 字的追问摘要';
              const counter = el('small', 'studio-msg-file-counter', `${editor.value.length}/${budget} 字`);
              editor.oninput = () => { counter.textContent = `${editor.value.length}/${budget} 字`; };
              const editActions = el('div', 'studio-msg-file-edit-actions');
              const save = actionButton('保存摘要', async () => {
                const value = editor.value.trim();
                if (!value) { setStatus('请输入摘要内容'); editor.focus(); return; }
                if (value.length > budget) { setStatus(`摘要不能超过 ${budget} 字`); return; }
                save.disabled = true; cancel.disabled = true;
                setStatus(`正在保存「${file.name}」的追问摘要…`, 'busy');
                try {
                  const result = await chatRequest({ action: 'file-summary', id: chatId, messageId: msg.id, fileIndex: index, op: 'edit', summary: value });
                  if (result?.chat) { messages = result.chat.messages; chatMeta = result.chat; }
                  setStatus(`已保存「${file.name}」的追问摘要`, 'ok');
                  await refreshSummaryView(msg.id);
                } catch (error) {
                  setStatus(error.message || '保存失败');
                  save.disabled = false; cancel.disabled = false;
                }
              }, 'studio-msg-file-action is-primary');
              const cancel = actionButton('取消', () => {
                editor.remove(); counter.remove(); editActions.remove();
                if (summaryP) summaryP.hidden = false;
              }, 'studio-msg-file-action');
              editActions.append(save, cancel);
              row.append(editor, counter, editActions);
              if (summaryP) summaryP.hidden = true;
              editor.focus();
            }, 'studio-msg-file-action');
            actions.append(regen, edit);
          }
          row.append(actions);
          details.append(row);
        }
        bubble.append(details);
      }
      const text = el('div', 'studio-msg-text', msg.text || '');
      bubble.append(text);
      item.append(bubble);
      if (!pending && !busy) {
        const actions = el('div', 'studio-msg-actions');
        const copyUser = actionButton('复制', async () => {
          try { await navigator.clipboard.writeText(msg.text || ''); copyUser.textContent = '已复制'; setTimeout(() => { copyUser.textContent = '复制'; }, 1500); }
          catch { setStatus('复制失败，请手动选择文本'); }
        });
        actions.append(copyUser);
        actions.append(actionButton('引用', () => { quote = { id: msg.id, role: 'user', text: msg.text }; renderQuote(); input.focus(); }));
        if (!msg.image) {
          actions.append(actionButton('编辑重发', () => {
            if (busy) return;
            editingId = msg.id;
            input.value = msg.text || '';
            quote = null;
            renderQuote();
            setStatus('编辑后点击发送，将替换这条消息及其后的回复');
            input.focus();
            autoGrow();
          }));
        }
        item.append(actions);
      }
      return item;
    }
    // assistant
    const head = el('div', 'studio-msg-head');
    const who = el('strong', '', 'AI 助手' + (msg.task && TOPICS[msg.task] ? ' · ' + TOPICS[msg.task].label : ''));
    head.append(who);
    if (msg.model) {
      const modelNames = { advanced: 'Qwen3.5-9B', vision: 'OCR + 文本模型', ocr: 'OCR', workspace: '任务中心' };
      head.append(el('span', 'studio-msg-model', catalog.find(item => item.id === msg.model)?.label || modelNames[msg.model] || msg.model));
    }
    if (msg.ms) head.append(el('span', 'studio-msg-time', (msg.ms / 1000).toFixed(1) + 's'));
    if (msg.at) head.append(el('span', 'studio-msg-time', new Date(msg.at).toLocaleString()));
    if (msg.stopped) head.append(el('span', 'studio-msg-stopped', '已停止'));
    item.append(head);

    const body = el('div', 'studio-msg-body');
    if (Array.isArray(msg.refs) && msg.refs.length) {
      const refsBox = el('div', 'studio-msg-refs');
      for (const ref of msg.refs) refsBox.append(el('span', 'studio-msg-ref', '引用话题：' + (ref.title || '')));
      body.append(refsBox);
    }
    if (msg.image && msg.imageText) {
      const details = document.createElement('details');
      details.className = 'studio-image-note';
      const summary = document.createElement('summary');
      summary.textContent = msg.task && VISUAL_TASKS.has(msg.task) ? '含图片（识别结果）' : '含图片（OCR 文字）';
      const pre = document.createElement('pre');
      pre.textContent = msg.imageText;
      details.append(summary, pre);
      body.append(details);
    }
    const content = el('div', 'studio-msg-text', msg.text || (msg.streaming ? '正在生成…' : ''));
    if (msg.streaming) content.classList.add('is-streaming');
    body.append(content);
    if(msg.role==='assistant'){
      if(msg.ctx?.searchLabel)displaySearch(content,{label:msg.ctx.searchLabel,sources:msg.sources,events:msg.searchEvents});
      renderReasoning(content,msg);
      showTrace(content,{...msg.ctx,sources:msg.sources,trace:msg.ctx?.trace&&trace()});
    }
    if (msg.meta) {
      const questions = renderQuestionCards(msg.meta);
      if (questions) body.append(questions);
      const mastery = renderMastery(msg.meta);
      if (mastery) body.append(mastery);
      if (msg.meta.workspace) body.append(el('div', 'studio-msg-meta', `任务中心 · ${msg.meta.workspace.kind || ''} · ${msg.meta.workspace.status || '已完成'}`));
    }
    const ctxText = contextSummary(msg.ctx);
    if (ctxText) body.append(el('small', 'studio-msg-ctx', ctxText));
    if (Array.isArray(msg.ctx?.contextItems) && msg.ctx.contextItems.length) {
      const details = document.createElement('details');
      details.className = 'studio-msg-ctx-detail';
      const summary = document.createElement('summary');
      summary.textContent = '已读取：' + msg.ctx.contextItems.map(item => item.label).join(' · ');
      const list = el('ul');
      for (const entry of msg.ctx.contextItems) {
        const li = el('li');
        li.append(el('strong', '', entry.label), el('span', '', entry.detail || ''));
        list.append(li);
      }
      details.append(summary, list);
      body.append(details);
    }
    if (!msg.ctx?.searchLabel && Array.isArray(msg.sources) && msg.sources.length) {
      const details = document.createElement('details');
      details.className = 'kb-source';
      const summary = document.createElement('summary');
      summary.textContent = '知识库引用 ' + msg.sources.length + ' 条';
      details.append(summary);
      for (const source of msg.sources) {
        const block = el('p', '', '[' + source.part + '] ' + source.title + ' · ' + source.kind + '\n' + (source.snippet || ''));
        details.append(block);
      }
      body.append(details);
    }
    if (!pending && !busy) {
      const actions = el('div', 'studio-msg-actions');
      const copy = actionButton('复制', async () => {
        try { await navigator.clipboard.writeText(msg.text || ''); copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制'; }, 1500); }
        catch { setStatus('复制失败，请手动选择文本'); }
      });
      actions.append(copy);
      if (msg.text) actions.append(actionButton('朗读', event => speak(msg.text, event.currentTarget)));
      actions.append(actionButton('引用', () => { quote = { id: msg.id, role: 'assistant', text: msg.text }; renderQuote(); input.focus(); }));
      if (chatId) {
        const savedBookmark = isBookmarked(msg.id);
        const bookmark = actionButton(bookmarkLabel(msg, savedBookmark), () => toggleBookmark(msg, bookmark), 'studio-msg-action studio-msg-bookmark' + (savedBookmark ? ' is-on' : ''));
        bookmark.setAttribute('aria-pressed', String(savedBookmark));
        actions.append(bookmark);
      }
      actions.append(actionButton('导出', () => exportMessage(msg)));
      if (isAdmin() && msg.text && TEACHER_DOC_TASKS[msg.task]) {
        actions.append(actionButton('导出文档', () => exportTeacherDoc(msg).catch(error => setStatus(error.message || '导出失败', 'bad'))));
        actions.append(actionButton('发布到共享资料', event => publishTeacherDoc(msg, event.currentTarget), 'studio-msg-action studio-msg-action-primary'));
      }
      if (isAdmin() && msg.text && (msg.task === 'draft' || msg.task === 'proof')) {
        actions.append(actionButton(msg.task === 'draft' ? '保存到题库' : '应用到题目', () => toggleLanding(msg, body), 'studio-msg-action studio-msg-action-primary'));
      }
      const lastAssistant = [...messages].reverse().find(entry => entry.role === 'assistant' && !String(entry.id).startsWith('pending-'));
      if (lastAssistant && msg.id === lastAssistant.id && !String(msg.id).startsWith('pending-')) {
        actions.append(actionButton('重新生成', () => { if (!busy) run({ regenerateOf: msg.id }); }));
      }
      if (chatId) {
        actions.append(actionButton('创建分支', async event => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const result = await chatRequest({ action: 'branch', id: chatId, messageId: msg.id });
            await refreshChats();
            await loadChat(result.chat.id);
            setStatus('已创建独立话题分支');
          } catch (error) { setStatus(error.message); }
          finally { button.disabled = false; }
        }));
      }
      item.append(body, actions);
    } else item.append(body);
    return item;
  }

  async function renderThread() {
    const seq = ++renderSeq;
    thread.replaceChildren();
    if (!messages.length) { renderTopicIntro(); return; }
    if (chatMeta?.hasSummary) {
      const card = document.createElement('details');
      card.className = 'studio-summary-card';
      card.id = 'studioSummaryCard';
      const head = document.createElement('summary');
      const icon = el('span', 'studio-summary-icon', '✦');
      icon.setAttribute('aria-hidden', 'true');
      head.append(icon, el('span', 'studio-summary-title', `已智能压缩 ${chatMeta.summaryCount || 0} 条较早消息`), el('small', '', '摘要会随后续提问一并带入上下文'));
      const body = el('div', 'studio-summary-body');
      body.append(el('p', '', chatMeta.summary || '（暂无摘要内容）'));
      const actions = el('div', 'studio-summary-actions');
      actions.append(actionButton('继续压缩', () => compressCurrent(6), 'studio-msg-action studio-summary-action'));
      actions.append(actionButton('清除摘要', () => uncompressCurrent(), 'studio-msg-action studio-summary-action'));
      body.append(actions);
      card.append(head, body);
      thread.append(card);
    }
    for (const msg of messages) thread.append(buildMessage(msg));
    autoScroll = true;
    thread.scrollTop = thread.scrollHeight;
    updateScrollBtn();
    updateUsage();
    const pinBottom = () => { if (seq === renderSeq && autoScroll) thread.scrollTop = thread.scrollHeight; updateScrollBtn(); };
    for (const msg of messages) {
      if (msg.role === 'assistant' && msg.text && !msg.streaming) {
        const target = thread.querySelector('[data-msg="' + msg.id + '"] .studio-msg-text');
        if (!target) continue;
        renderTutorMarkdown(msg.text).then(html => {
          if (seq === renderSeq && target.isConnected) { target.innerHTML = html; if(msg.ctx?.searchLabel)citeSources(target,msg.sources); target.classList.add('tutor-rich'); enhanceCodeBlocks(target); pinBottom(); }
        }).catch(() => {});
      }
    }
    requestAnimationFrame(pinBottom);
  }

  /* ---------- 视图切换与话题操作 ---------- */
  function showWelcome() {
    chatId = '';
    messages = [];
    chatMeta = null;
    quote = null;
    editingId = '';
    extraPage = null;
    refs = [];
    clearImage();
    clearFiles();
    summaryOnly = true;
    if ($('studioSummaryOnly')) $('studioSummaryOnly').checked = true;
    renderQuote();
    renderRefs();
    task = 'free';
    $('studioWelcome').hidden = false;
    $('studioChat').hidden = true;
    $('studioTitle').textContent = 'AI 工作台';
    $('studioTaskSelect').value = task;
    $('studioExportBtn').hidden = true;
    $('studioDeleteBtn').hidden = true;
    $('studioRenameBtn').hidden = true;
    $('studioCompressBtn').hidden = true;
    $('studioUncompressBtn').hidden = true;
    $('studioArchiveBtn').hidden = true;
    $('studioTitleBadge').hidden = true;
    $('studioHeadMeta').textContent = '';
    closeMoreMenu();
    setSideOpen(false);
    dialog.classList.add('is-welcome');
    lastUsage = null;
    renderTopics();
    renderWelcomeRecent();
    refreshContext();
    updateUsage();
  }

  function showChatView() {
    $('studioWelcome').hidden = true;
    $('studioChat').hidden = false;
    dialog.classList.remove('is-welcome');
    updateScrollBtn();
  }

  function startNewTopic(taskKey = 'free', options = {}) {
    if (busy) return;
    const key = TOPICS[taskKey] ? taskKey : 'free';
    chatId = '';
    messages = [];
    chatMeta = null;
    quote = null;
    editingId = '';
    refs = [];
    extraPage = options.page || null;
    task = key;
    summaryOnly = true;
    if ($('studioSummaryOnly')) $('studioSummaryOnly').checked = true;
    clearImage();
    clearFiles();
    renderQuote();
    renderRefs();
    closeRefPicker();
    closeTopicMenu();
    closeMoreMenu();
    setSideOpen(false);
    autoScroll = true;
    showChatView();
    applyTaskUi();
    renderThread();
    renderTopics();
    if (options.prefill) { input.value = options.prefill; }
    autoGrow();
    refreshContext();
    setTimeout(() => input.focus(), 0);
    setStatus('');
  }

  async function loadChat(id, options = {}) {
    if (busy) return;
    const request = ++loadSeq;
    setStatus('正在读取话题…', 'busy');
    try {
      const data = await chatRequest({ action: 'get', id });
      if (request !== loadSeq || busy) return;
      chatId = data.chat.id;
      messages = data.chat.messages || [];
      chatMeta = data.chat;
      const settings = data.chat.settings || {};
      summaryOnly = settings.summaryOnly !== false;
      task = TOPICS[settings.task] ? settings.task : 'free';
      params = {
        ...params,
        model: settings.model || 'auto',
        strength: ['light', 'standard', 'deep'].includes(settings.strength) ? settings.strength : 'standard',
        temperature: settings.temperature ?? '',
        maxTokens: settings.maxTokens ?? '',
        context: settings.context ?? '',
        thinking: settings.thinking ?? '',
      };
      quote = null;
      editingId = '';
      refs = [];
      extraPage = null;
      clearImage();
      clearFiles();
      renderQuote();
      renderRefs();
      closeMoreMenu();
      setSideOpen(false);
      autoScroll = true;
      showChatView();
      applyParamsToInputs();
      applyTaskUi();
      renderThread();
      renderTopics();
      refreshContext();
      updateHeader();
      try { localStorage.setItem('pyexam_ai_last', chatId); } catch { /* ignore */ }
      if (options?.messageId) {
        autoScroll = false;
        setTimeout(() => {
          const target = thread.querySelector('[data-msg="' + options.messageId + '"]');
          if (!target) return;
          target.scrollIntoView({ block: 'center' });
          target.classList.add('is-focus');
          setTimeout(() => target.classList.remove('is-focus'), 2600);
        }, 160);
      }
      setStatus('已载入 ' + messages.length + ' 条消息' + (chatMeta?.archived ? '（已归档，继续发送消息会自动恢复）' : ''));
    } catch (error) { setStatus(error.message); }
  }

  /* ---------- 发送与多轮对话 ---------- */
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(200, Math.max(64, input.scrollHeight)) + 'px';
  }

  /** 生成期间不允许切换/新建话题：给出明确原因，而不是点了没反应。 */
  function blockedByBusy() {
    if (!busy) return false;
    setStatus('正在生成回答，请先点击「停止」或等待完成后再切换话题', 'busy');
    return true;
  }

  async function run({ regenerateOf = null, editFromId = null } = {}) {
    if (!allowed()) { setStatus('当前场景不可使用 AI 功能'); return; }
    if (busy) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      syncNetwork(false);
      setStatus('当前网络已断开，请恢复连接后再发送', 'bad');
      return;
    }
    const draft = input.value;
    const text = draft.trim();
    if (!regenerateOf && !editFromId && !text && !pendingImage && !pendingFiles.length) { input.focus(); return; }
    if ((VISUAL_TASKS.has(task)) && !pendingImage && !chatId && !regenerateOf) { setStatus('该话题需要先添加图片：请点击「图片」选择题目或截图后再发送'); return; }
    if (task === 'document' && isAdmin() && !pendingFiles.some(file => ['pdf', 'docx'].includes(file.format)) && !text) { setStatus('文档理解需要添加 PDF 或 DOCX 文件'); return; }
    if (task === 'document' && isAdmin() && pendingFiles.length && !pendingFiles.some(file => ['pdf', 'docx'].includes(file.format)) && text) { setStatus('文档理解需要添加 PDF 或 DOCX 文件'); return; }
    let readParams;
    try { readParams = readParamsFromInputs(); } catch (error) { setStatus(error.message); return; }
    params = readParams;
    saveParams();
    updateHeader();

    const before = [...messages];
    const token = ++sendSeq;
    const controller = new AbortController();
    abortController = controller;
    const selectedModes=modes.read();
    setBusy(true);
    setStatus('正在生成…');
    setProgress(null);
    const sendTask = task;
    const sendRefs = refs.map(ref => ({ chatId: ref.chatId, title: ref.title }));
    const sendQuote = quote ? { ...quote } : null;
    const imageForSend = pendingImage;
    const filesForSend = pendingFiles.map(file => ({ ...file }));
    const docFile = sendTask === 'document' && isAdmin() ? filesForSend.find(file => ['pdf', 'docx'].includes(file.format)) : null;
    const editTarget = editFromId || editingId;

    if (regenerateOf) {
      messages = messages.filter(msg => msg.id !== regenerateOf);
    } else {
      if (editTarget) {
        const index = messages.findIndex(msg => msg.id === editTarget);
        if (index >= 0) messages = messages.slice(0, index);
      }
      messages = [...messages, {
        id: 'pending-u-' + token, role: 'user', at: Date.now(), task: sendTask,
        text: (text || (imageForSend ? '（图片）' : '') || (filesForSend.length ? '（文件：' + filesForSend.map(file => file.name).join('、') + '）' : '')),
        quote: sendQuote,
        refs: sendRefs,
        image: !!imageForSend,
        files: filesForSend.map(file => ({ name: file.name, format: file.format, kindLabel: (file.format || '').toUpperCase(), chars: 0, truncated: false })),
      }];
    }
    if (!regenerateOf) {
      input.value = '';
      autoGrow();
      clearImage();
      clearFiles();
      quote = null;
      editingId = '';
      renderQuote();
    }
    const pendingAssistant = { id: 'pending-a-' + token, role: 'assistant', text: '', reasoning: '', reasoningStarted: 0, reasoningEnded: 0, at: Date.now(), task: sendTask, streaming: true, ctx: null };
    messages = [...messages, pendingAssistant];
    showChatView();
    await renderThread();

    let include;
    try {
      if (!contextItems.length) await refreshContext();
      include = includeKeys();
    } catch { include = ctxPrefs.auto ? ALL_KEYS.filter(key => !ctxPrefs.disabled.includes(key)) : []; }

    const body = {
      ...selectedModes, trace:trace(),
      task: sendTask,
      strength: params.strength,
      model: params.model,
      useKnowledge: !!params.useKnowledge,
      page: collectPageContext(),
      include,
    };
    if (chatId) body.chatId = chatId;
    body.summaryOnly = summaryOnly;
    if (text || (!imageForSend && !filesForSend.length)) body.text = text;
    if (editTarget && !regenerateOf) body.editFromId = editTarget;
    if (regenerateOf) body.regenerateOf = regenerateOf;
    if (sendQuote && !editTarget && !regenerateOf) body.quoteId = sendQuote.id;
    if (params.temperature !== '' && Number.isFinite(Number(params.temperature))) body.temperature = Number(params.temperature);
    if (params.maxTokens !== '' && Number.isFinite(Number(params.maxTokens))) body.maxTokens = Number(params.maxTokens);
    if (params.context) body.context = Number(params.context);
    if (params.thinking) body.thinking = params.thinking;
    if (imageForSend) body.image = imageForSend.data;
    if (docFile) { body.file = docFile.data; body.format = docFile.format; }
    else if (filesForSend.length) body.files = filesForSend.map(file => ({ name: file.name, format: file.format, data: file.data }));
    if (sendRefs.length) body.refs = sendRefs.map(ref => ({ chatId: ref.chatId }));
    if (sendTask === 'structured') {
      const fields = structuredFields.split(/[,，]/).map(item => item.trim()).filter(Boolean);
      if (fields.length) body.fields = fields;
    }
    if (WORKSPACE_TASKS.has(sendTask) && wsModels.length) body.models = [...wsModels];
    if (sendTask === 'benchmark') body.limit = benchmarkLimit;

    try {
      const done = await streamChatRequest(body, {
        signal: controller.signal,
        onStart: meta => { if (!chatId && meta?.chatId) chatId = meta.chatId; },
        onProgress: progress => {
          if(token!==sendSeq)return;
          setProgress(progress);
          if(progress.search){
            pendingAssistant.searchEvents=progress.events;
            pendingAssistant.sources=progress.sources;
            pendingAssistant.ctx={...pendingAssistant.ctx,searchLabel:progress.label};
            const target=thread.querySelector('[data-msg="'+pendingAssistant.id+'"] .studio-msg-text');
            if(target){
              displaySearch(target,progress);
              if(autoScroll)thread.scrollTop=thread.scrollHeight;
            }
          }
        },
        onReasoning: chunk => {
          if (token !== sendSeq || !chunk) return;
          if (!pendingAssistant.reasoningStarted) pendingAssistant.reasoningStarted = Date.now();
          pendingAssistant.reasoning += chunk;
          const target = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .studio-msg-text');
          if (target) {
            upsertReasoning(target, {
              text: pendingAssistant.reasoning,
              ms: pendingAssistant.reasoningEnded ? pendingAssistant.reasoningEnded - pendingAssistant.reasoningStarted : 0,
              streaming: true,
              hasAnswer: !!pendingAssistant.text,
            });
            if (autoScroll) thread.scrollTop = thread.scrollHeight;
            updateScrollBtn();
          }
        },
        onDelta: chunk => {
          if (token !== sendSeq) return;
          if (pendingAssistant.reasoning && !pendingAssistant.reasoningEnded && pendingAssistant.reasoningStarted) {
            pendingAssistant.reasoningEnded = Date.now();
            const target = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .studio-msg-text');
            if (target) upsertReasoning(target, {
              text: pendingAssistant.reasoning,
              ms: pendingAssistant.reasoningEnded - pendingAssistant.reasoningStarted,
              streaming: true,
              hasAnswer: true,
            });
          }
          pendingAssistant.text += chunk;
          const target = thread.querySelector('[data-msg="' + pendingAssistant.id + '"] .studio-msg-text');
          if (target) { target.textContent = pendingAssistant.text; if (autoScroll) thread.scrollTop = thread.scrollHeight; updateScrollBtn(); }
        },
      });
      if (token !== sendSeq) return;
      chatId = done.chat.id;
      messages = done.chat.messages;
      chatMeta = done.chat;
      summaryOnly = done.chat.settings?.summaryOnly !== false;
      if ($('studioSummaryOnly')) $('studioSummaryOnly').checked = summaryOnly;
      task = TOPICS[done.chat.settings?.task] ? done.chat.settings.task : sendTask;
      updateUsage();
      setProgress(null);
      showChatView();
      applyTaskUi();
      renderThread();
      const modelNames = { advanced: 'Qwen3.5-9B', vision: 'OCR + 文本模型', ocr: 'OCR', workspace: '任务中心' };
      setStatus((done.stopped ? '已停止生成，已保留片段' : '已保存到话题') + (done.model ? ' · 实际模型 ' + (catalog.find(item => item.id === done.model)?.label || modelNames[done.model] || done.model) : ''));
      try { localStorage.setItem('pyexam_ai_last', chatId); } catch { /* ignore */ }
      await refreshChats();
      renderTopics();
      refreshContext();
      if (done.chat?.titleSource === 'default' && !done.stopped) scheduleSmartTitle(chatId, done.chat.title);
    } catch (error) {
      if (token !== sendSeq) return;
      if (error?.name === 'AbortError' || controller.signal.aborted) {
        await sleep(500);
        try {
          if (chatId) {
            const data = await chatRequest({ action: 'get', id: chatId });
            messages = data.chat.messages;
            chatMeta = data.chat;
            await renderThread();
            await refreshChats();
          } else { messages = before; await renderThread(); }
        } catch { messages = before; await renderThread(); }
        setStatus('已停止生成');
      } else {
        messages = before;
        const restore = !regenerateOf && !input.value && !pendingImage && !pendingFiles.length && !quote && !editingId;
        if (restore) {
          input.value = draft;
          pendingImage = imageForSend;
          pendingFiles = filesForSend;
          quote = sendQuote;
          editingId = editTarget;
          if (pendingImage) showImage();
          renderFileChips();
          updateAttachNote();
          renderQuote();
          autoGrow();
        }
        await renderThread();
        if (error?.offline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
          syncNetwork(false);
          setStatus(restore ? '网络已断开，已恢复输入内容' : '网络已断开，发送失败', 'bad');
        } else {
          setStatus((error.message || '生成失败') + (restore ? '（已恢复输入内容，可重新发送）' : ''));
        }
      }
    } finally {
      if (token === sendSeq) {
        abortController = null;
        setBusy(false);
        setProgress(null);
        if (dialog.open) await renderThread();
      }
    }
  }

  /* ---------- 面板：学习记忆与自动评测 ---------- */
  function openPanel(title, trigger = null) {
    if (!panelTrigger && trigger instanceof HTMLElement) panelTrigger = trigger;
    if (!panelTrigger && document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement)) panelTrigger = document.activeElement;
    $('studioPanel').hidden = false;
    dialog.querySelector('.studio-shell')?.setAttribute('inert', '');
    $('studioPanelTitle').textContent = title;
    const body = $('studioPanelBody');
    body.replaceChildren();
    const skeleton = el('div', 'studio-skeleton');
    skeleton.setAttribute('aria-label', '正在读取…');
    for (let i = 0; i < 4; i++) {
      const row = el('div', 'studio-skeleton-row');
      row.append(el('span', 'studio-skeleton-dot'), el('span', 'studio-skeleton-line'));
      skeleton.append(row);
    }
    body.append(skeleton);
    setTimeout(() => { if (!$('studioPanel').hidden) $('studioPanelClose').focus({ preventScroll: true }); }, 0);
    return body;
  }
  function closePanel() {
    const wasOpen = !$('studioPanel').hidden;
    $('studioPanel').hidden = true;
    dialog.querySelector('.studio-shell')?.removeAttribute('inert');
    $('studioPanelBody').replaceChildren();
    if (wasOpen && panelTrigger?.isConnected) { try { panelTrigger.focus({ preventScroll: true }); } catch { /* ignore */ } }
    panelTrigger = null;
  }

  async function showMemoryPanel() {
    const body = openPanel('记忆与偏好', $('studioMemoryBtn'));
    const paint = async (refreshInsights = false) => {
      let data;
      try { data = await aiMemory(); }
      catch (error) { body.replaceChildren(el('p', 'studio-empty', error.message)); return false; }
      const prefs = data.preferences || {};
      body.replaceChildren();

      const enableLabel = el('label', 'studio-check studio-panel-toggle');
      const enable = document.createElement('input');
      enable.type = 'checkbox';
      enable.checked = data.enabled !== false;
      enable.onchange = async () => {
        try { await aiMemory({ action: 'save', enabled: enable.checked }); await paint(); setStatus(enable.checked ? '已启用记忆与偏好' : '已停用记忆与偏好，回答时不再参考'); }
        catch (error) { setStatus(error.message); }
      };
      enableLabel.append(enable, el('span', '', '启用记忆与偏好（回答时作为参考，可随时关闭或删除）'));
      body.append(enableLabel);

      const prefSection = el('section', 'studio-panel-section');
      prefSection.append(el('h3', '', '回答偏好'));
      const grid = el('div', 'studio-pref-grid');
      const makeSelect = (label, options, value) => {
        const wrap = el('label', '');
        wrap.append(el('span', '', label));
        const select = document.createElement('select');
        select.className = 'filter-input';
        for (const [val, text] of options) select.add(new Option(text, val));
        select.value = value;
        wrap.append(select);
        return { wrap, select };
      };
      const style = makeSelect('回答风格', [['standard', '标准（默认）'], ['concise', '简洁'], ['detailed', '详细'], ['guided', '引导式（先提示思路）']], prefs.style || 'standard');
      const lang = makeSelect('讲解语言', [['zh', '中文（默认）'], ['en', 'English'], ['bilingual', '中英对照']], prefs.language || 'zh');
      const codeLang = makeSelect('首选编程语言', [['', '不限定'], ['cpp', 'C++'], ['python', 'Python']], prefs.codeLanguage || '');
      grid.append(style.wrap, lang.wrap, codeLang.wrap);
      prefSection.append(grid);
      const customLabel = el('label', '');
      customLabel.append(el('span', '', '补充偏好（最多 500 字）'));
      const custom = document.createElement('textarea');
      custom.className = 'stdin';
      custom.rows = 2;
      custom.maxLength = 500;
      custom.placeholder = '例如：讲解时先给思路再给代码；公式用 LaTeX；尽量不用第三方库';
      custom.value = prefs.custom || '';
      customLabel.append(custom);
      prefSection.append(customLabel);
      const autoReadLabel = el('label', 'studio-check');
      const autoRead = document.createElement('input');
      autoRead.type = 'checkbox';
      autoRead.checked = data.autoRead !== false;
      autoRead.onchange = async () => {
        try { await aiMemory({ action: 'save', autoRead: autoRead.checked }); setStatus(autoRead.checked ? '已开启自动读取记忆与偏好' : '已关闭自动读取，回答时不会带入记忆与偏好'); }
        catch (error) { setStatus(error.message); }
      };
      autoReadLabel.append(autoRead, el('span', '', '回答时自动读取记忆与偏好（也可在输入区「已读取」中逐项移除）'));
      const prefActions = el('div', 'studio-panel-actions');
      const savePrefs = el('button', 'btn primary', '保存偏好');
      savePrefs.type = 'button';
      savePrefs.onclick = async () => {
        try {
          savePrefs.disabled = true;
          await aiMemory({ action: 'save', preferences: { style: style.select.value, language: lang.select.value, codeLanguage: codeLang.select.value, custom: custom.value } });
          setStatus('偏好已保存，后续回答将自动参考');
          await paint();
        } catch (error) { setStatus(error.message); }
        finally { savePrefs.disabled = false; }
      };
      prefActions.append(savePrefs);
      prefSection.append(autoReadLabel, prefActions);
      body.append(prefSection);

      // 学情画像：依据练习、错题与复习数据自动统计（只读派生数据，开关跟随「启用记忆与偏好」）
      const insightSection = el('section', 'studio-panel-section');
      insightSection.append(el('h3', '', '学情画像'));
      const insightBox = el('div', 'studio-panel-list');
      insightSection.append(insightBox);
      const insightActions = el('div', 'studio-panel-actions');
      const insightRefresh = el('button', 'btn small', '重新统计');
      insightRefresh.type = 'button';
      insightRefresh.onclick = async () => {
        insightRefresh.disabled = true;
        insightRefresh.textContent = '统计中…';
        try {
          /* paint 内部吞掉异常并返回 false：失败时不能说「已重新统计」 */
          const ok = await paint(true);
          if (ok) setStatus('学情画像已按最新提交重新统计');
          else setStatus('读取记忆与偏好失败，学情画像未更新');
        } catch (error) {
          setStatus(error?.message || '重新统计失败');
          try { insightRefresh.textContent = '重新统计'; insightRefresh.disabled = false; } catch { /* 面板已关闭 */ }
        }
      };
      insightActions.append(insightRefresh);
      insightSection.append(insightActions);
      body.append(insightSection);

      (async () => {
        let insights = null;
        let insightError = false;
        try { insights = await aiMemory({ action: 'insights', ...(refreshInsights ? { refresh: true } : {}) }); }
        catch { insightError = true; /* 拉取失败：与「没有数据」区分开，避免误以为暂无练习记录 */ }
        if (!insightSection.isConnected) return;
        insightBox.replaceChildren();
        const list = (insights && insights.items) || [];
        if (insightError) {
          insightBox.append(el('p', 'studio-empty', '学情画像读取失败，请点击「重新统计」重试。'));
        } else if (insights && insights.enabled === false) {
          insightBox.append(el('p', 'studio-empty', '记忆与偏好已停用，学情画像不会统计也不会注入。'));
        } else if (!list.length) {
          insightBox.append(el('p', 'studio-empty', '暂无练习数据：完成几次提交后，这里会自动总结薄弱专题与复习提醒。'));
        } else {
          for (const item of list) {
            const row = el('div', 'studio-panel-row');
            const info = el('div', 'studio-panel-item');
            info.append(el('span', '', item.text));
            const labels = { overall: '累计', weak: '薄弱', strong: '熟练', mistakes: '错题', review: '复习', recent: '近期' };
            info.append(el('small', 'studio-panel-meta', labels[item.key] || '统计'));
            row.append(info);
            insightBox.append(row);
          }
        }
      })();
      const memSection = el('section', 'studio-panel-section');
      const items = data.items || [];
      const limit = data.limits?.items || 50;
      memSection.append(el('h3', '', '长期记忆（' + items.length + ' / ' + limit + '）'));
      const autoExtractLabel = el('label', 'studio-check');
      const autoExtract = document.createElement('input');
      autoExtract.type = 'checkbox';
      autoExtract.checked = data.autoExtract === true;
      autoExtract.onchange = async () => {
        try { await aiMemory({ action: 'save', autoExtract: autoExtract.checked }); setStatus(autoExtract.checked ? '已开启自动提炼：每轮对话后自动提取值得长期记住的信息' : '已关闭自动提炼，仍可手动添加或从话题提炼'); }
        catch (error) { setStatus(error.message); }
      };
      autoExtractLabel.append(autoExtract, el('span', '', '自动提炼：每轮对话后自动提取值得长期记住的信息（关闭时仍可手动添加或从当前话题提炼）'));
      memSection.append(autoExtractLabel);

      const listBox = el('div', 'studio-panel-list');
      if (!items.length) listBox.append(el('p', 'studio-empty', '还没有记忆条目。可以手动添加，或点击下方「从当前话题提炼」。'));
      for (const item of items) {
        const row = el('div', 'studio-panel-row');
        const info = el('div', 'studio-panel-item');
        info.append(el('span', '', item.text));
        const sourceLabel = item.source === 'auto' ? '自动提炼' : item.source === 'extract' ? '话题提炼' : item.source === 'legacy' ? '旧版学习偏好' : '手动添加';
        info.append(el('small', 'studio-panel-meta', (item.kind === 'preference' ? '偏好' : '记忆') + ' · ' + sourceLabel));
        const remove = el('button', 'btn small', '删除');
        remove.type = 'button';
        remove.onclick = async () => {
          try { await aiMemory({ action: 'save', remove: item.id }); await paint(); }
          catch (error) { setStatus(error.message); }
        };
        row.append(info, remove);
        listBox.append(row);
      }
      memSection.append(listBox);

      const textarea = document.createElement('textarea');
      textarea.className = 'stdin';
      textarea.rows = 2;
      textarea.maxLength = 300;
      textarea.placeholder = '添加一条长期记忆，例如：我在准备蓝桥杯，常用 C++ 与 Python';
      const actions = el('div', 'studio-panel-actions');
      const add = el('button', 'btn primary', '添加记忆');
      add.type = 'button';
      add.onclick = async () => {
        try {
          if (!textarea.value.trim()) { setStatus('请填写要记住的内容'); return; }
          await aiMemory({ action: 'save', add: textarea.value });
          textarea.value = '';
          await paint();
          setStatus('已添加记忆');
        } catch (error) { setStatus(error.message); }
      };
      const extract = el('button', 'btn small', '从当前话题提炼');
      extract.type = 'button';
      extract.disabled = !messages.filter(item => item.role && item.text && !String(item.id).startsWith('pending-')).length;
      extract.onclick = async () => {
        const transcript = messages
          .filter(item => item.role && item.text && !String(item.id).startsWith('pending-'))
          .slice(-12)
          .map(item => (item.role === 'assistant' ? '助手：' : '用户：') + String(item.text).slice(0, 500))
          .join('\n')
          .slice(0, 5000);
        if (transcript.length < 8) { setStatus('当前话题还没有可提炼的对话'); return; }
        extract.disabled = true;
        extract.textContent = '正在提炼…';
        setStatus('正在从当前话题提炼记忆…');
        try {
          const res = await aiMemory({ action: 'extract', text: transcript });
          const candidates = Array.isArray(res.candidates) ? res.candidates : [];
          if (!candidates.length) { setStatus('没有发现新的可长期记住的信息'); return; }
          const chooser = el('div', 'studio-memory-candidates');
          chooser.append(el('small', '', 'AI 提炼出以下候选记忆，请勾选后保存：'));
          const boxes = [];
          for (const candidate of candidates) {
            const label = el('label', 'studio-check');
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.checked = true;
            box.value = candidate;
            label.append(box, el('span', '', candidate));
            chooser.append(label);
            boxes.push(box);
          }
          const saveRow = el('div', 'studio-panel-actions');
          const saveSel = el('button', 'btn primary', '保存所选');
          saveSel.type = 'button';
          saveSel.onclick = async () => {
            const picked = boxes.filter(box => box.checked).map(box => box.value);
            if (!picked.length) { setStatus('请至少勾选一条'); return; }
            try { await aiMemory({ action: 'save', import: picked, source: 'extract' }); setStatus('已保存所选记忆'); await paint(); }
            catch (error) { setStatus(error.message); }
          };
          const skip = el('button', 'btn small', '放弃');
          skip.type = 'button';
          skip.onclick = () => { chooser.remove(); extract.disabled = false; extract.textContent = '从当前话题提炼'; };
          saveRow.append(saveSel, skip);
          chooser.append(saveRow);
          memSection.insertBefore(chooser, actions);
        } catch (error) { setStatus(error.message); }
        finally { extract.disabled = false; extract.textContent = '从当前话题提炼'; }
      };
      const clear = el('button', 'btn small', '清空记忆');
      clear.type = 'button';
      clear.onclick = async () => {
        if (!confirm('清空全部长期记忆？回答偏好不受影响。')) return;
        try { await aiMemory({ action: 'save', clear: true }); await paint(); }
        catch (error) { setStatus(error.message); }
      };
      actions.append(add, extract, clear);
      memSection.append(textarea, actions);
      memSection.append(el('p', 'studio-empty', '记忆与偏好加密保存，仅本人可用；管理员也无法查看明文。'));
      body.append(memSection);

      if (isAdmin()) {
        let schedule = null;
        try { schedule = (await aiWorkspace({ action: 'list' })).schedule || null; } catch { schedule = null; }
        const section = el('section', 'studio-panel-section');
        section.append(el('h3', '', '自动评测计划（管理员）'));
        const intervalLabel = el('label', '', '执行周期');
        const interval = document.createElement('select');
        interval.className = 'filter-input';
        interval.append(new Option('每日', '24'), new Option('每周', '168'));
        interval.value = String(schedule?.interval || 24);
        intervalLabel.append(interval);
        const limitLabel = el('label', '', '每次题量（1～29）');
        const limitInput = document.createElement('input');
        limitInput.className = 'filter-input';
        limitInput.type = 'number';
        limitInput.min = '1'; limitInput.max = '29';
        limitInput.value = String(schedule?.limit || 5);
        limitLabel.append(limitInput);
        const row = el('div', 'studio-panel-actions');
        const enablePlan = el('button', 'btn small', schedule?.enabled ? '更新计划' : '启用自动评测');
        enablePlan.type = 'button';
        enablePlan.onclick = async () => {
          const installed = catalog.filter(item => item && item.id !== 'auto' && item.installed !== false).map(item => item.id).slice(0, 2);
          if (!installed.length) { setStatus('暂无可用于评测的模型'); return; }
          try {
            await aiWorkspace({ action: 'schedule', enabled: true, interval: Number(interval.value), models: installed, limit: Math.max(1, Math.min(29, Number(limitInput.value) || 5)) });
            await paint();
          } catch (error) { setStatus(error.message); }
        };
        const disable = el('button', 'btn small', '关闭计划');
        disable.type = 'button';
        disable.disabled = !schedule?.enabled;
        disable.onclick = async () => {
          try { await aiWorkspace({ action: 'schedule', enabled: false }); await paint(); }
          catch (error) { setStatus(error.message); }
        };
        row.append(enablePlan, disable);
        section.append(intervalLabel, limitLabel, row);
        section.append(el('p', 'studio-empty', schedule?.enabled ? '下次执行：' + new Date(schedule.nextAt).toLocaleString() : '自动评测未启用'));
        body.append(section);
      }
      return true;
    };
    await paint();
  }

  /* ---------- 面板：知识库资料 ---------- */
  async function showSkillsPanel() {
    const body = openPanel('技能库', $('studioSkillsBtn'));
    let data;
    try { data = await aiSkills(); }
    catch (error) { body.replaceChildren(el('p', 'studio-empty', error.message)); return; }
    body.replaceChildren();
    body.append(el('p', 'studio-skill-note', `共 ${data.total || 0} 项技能与扩展。系统会按话题类型与问题内容自动匹配 1～2 项注入，无需手动选择；技能只补充方法，不改变任务要求的输出结构与字数限制。`));
    for (const group of data.categories || []) {
      const section = el('section', 'studio-skill-group');
      section.append(el('h4', 'studio-skill-cat', `${group.name} · ${group.skills.length} 项`));
      const list = el('div', 'studio-panel-list');
      for (const skill of group.skills) {
        const row = el('div', 'studio-panel-row studio-skill-row');
        const info = el('div');
        const titleLine = el('strong', '', skill.name);
        const badge = el('span', 'studio-skill-kind' + (skill.kind === 'extension' ? ' is-extension' : ''), skill.kind === 'extension' ? '扩展' : '核心');
        titleLine.append(' ', badge);
        info.append(titleLine, el('small', '', skill.summary));
        row.append(info);
        list.append(row);
      }
      section.append(list);
      body.append(section);
    }
  }

  async function showKbPanel() {
    const body = openPanel('知识库资料', $('studioKbBtn'));
    editingKbId = '';
    const paint = async () => {
      let documents = [];
      try {
        const res = await knowledgeRequest({ task: 'list' });
        documents = res.documents || [];
      } catch (error) { body.replaceChildren(el('p', 'studio-empty', error.message)); return; }
      body.replaceChildren();
      const form = el('div', 'studio-kb-form');
      const titleInput = document.createElement('input');
      titleInput.className = 'filter-input';
      titleInput.placeholder = '资料名称（教材、讲义、题解或个人笔记）';
      titleInput.maxLength = 120;
      const categoryInput = document.createElement('input');
      categoryInput.className = 'filter-input';
      categoryInput.placeholder = '分类（例如：算法教材、课程讲义）';
      categoryInput.maxLength = 40;
      const textInput = document.createElement('textarea');
      textInput.className = 'stdin';
      textInput.rows = 4;
      textInput.maxLength = 30000;
      textInput.placeholder = '粘贴资料正文，最多 30000 字；也可导入 PDF / DOCX / TXT / MD 文件';
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = '.pdf,.docx,.txt,.md';
      fileInput.onchange = async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        const name = file.name.toLowerCase();
        try {
          if (name.endsWith('.txt') || name.endsWith('.md')) {
            textInput.value = (await file.text()).slice(0, 30000);
            if (!titleInput.value) titleInput.value = file.name.replace(/\.[^.]+$/, '');
          } else if (name.endsWith('.pdf') || name.endsWith('.docx')) {
            if (file.size > 6 * 1024 * 1024) throw Error('文档不能超过 6 MB');
            fileInput.dataset.data = await blobToBase64(file);
            fileInput.dataset.format = name.endsWith('.pdf') ? 'pdf' : 'docx';
            if (!titleInput.value) titleInput.value = file.name.replace(/\.[^.]+$/, '');
            setStatus('已选择文档：' + file.name + '（导入时自动提取文字并建立索引）');
          } else throw Error('仅支持 PDF、DOCX、TXT、MD 文件');
        } catch (error) { setStatus(error.message); }
      };
      let sharedBox = null;
      if (isAdmin()) {
        const sharedLabel = el('label', 'studio-check');
        sharedBox = document.createElement('input');
        sharedBox.type = 'checkbox';
        sharedLabel.append(sharedBox, el('span', '', '发布为全站共享资料'));
        form.append(sharedLabel);
      }
      const actions = el('div', 'studio-panel-actions');
      const save = el('button', 'btn primary', '导入并建立索引');
      save.type = 'button';
      save.onclick = async () => {
        try {
          const payload = { task: 'add', title: titleInput.value.trim(), category: categoryInput.value.trim() || '未分类', shared: !!sharedBox?.checked };
          if (editingKbId) payload.id = editingKbId;
          if (fileInput.dataset.data && (fileInput.dataset.format === 'pdf' || fileInput.dataset.format === 'docx')) {
            payload.file = fileInput.dataset.data;
            payload.format = fileInput.dataset.format;
          } else payload.text = textInput.value;
          save.disabled = true;
          setStatus('正在建立索引…');
          await knowledgeRequest(payload);
          editingKbId = '';
          setStatus('资料已导入并建立索引');
          await paint();
        } catch (error) { setStatus(error.message); save.disabled = false; }
      };
      const cancel = el('button', 'btn small', '清空');
      cancel.type = 'button';
      cancel.onclick = () => { editingKbId = ''; paint(); };
      actions.append(save, cancel);
      form.append(titleInput, categoryInput, textInput, fileInput, actions);
      body.append(form);

      const list = el('div', 'studio-panel-list');
      if (!documents.length) list.append(el('p', 'studio-empty', '还没有资料。'));
      for (const doc of documents) {
        const row = el('div', 'studio-panel-row studio-kb-row');
        const info = el('div');
        info.append(el('strong', '', doc.title), el('small', '', `${doc.shared ? '共享资料' : '个人资料'} · ${doc.category || '未分类'} · ${doc.chunks} 个片段`));
        const tools = el('div', 'studio-kb-tools');
        const view = el('button', 'btn small', '查看');
        view.type = 'button';
        view.onclick = async () => {
          const existing = row.querySelector('pre');
          if (existing) { existing.remove(); return; }
          try {
            const result = await knowledgeRequest({ task: 'get', id: doc.id });
            const pre = document.createElement('pre');
            pre.className = 'studio-kb-preview';
            pre.textContent = result.text;
            row.append(pre);
          } catch (error) { setStatus(error.message); }
        };
        tools.append(view);
        if (doc.editable) {
          const edit = el('button', 'btn small', '编辑');
          edit.type = 'button';
          edit.onclick = async () => {
            try {
              const result = await knowledgeRequest({ task: 'get', id: doc.id });
              editingKbId = doc.id;
              titleInput.value = doc.title;
              categoryInput.value = doc.category || '';
              textInput.value = result.text;
              fileInput.value = '';
              delete fileInput.dataset.data;
              if (sharedBox) sharedBox.checked = !!doc.shared;
              setStatus('正在编辑资料：' + doc.title);
            } catch (error) { setStatus(error.message); }
          };
          const remove = el('button', 'btn small', '移除');
          remove.type = 'button';
          remove.onclick = async () => {
            if (!confirm(`移除资料「${doc.title}」及其索引？`)) return;
            try {
              await knowledgeRequest({ task: 'remove', id: doc.id });
              if (editingKbId === doc.id) editingKbId = '';
              await paint();
            } catch (error) { setStatus(error.message); }
          };
          tools.append(edit, remove);
        }
        row.append(info, tools);
        list.append(row);
      }
      body.append(list);
    };
    await paint();
  }

  /* ---------- 事件绑定 ---------- */
  $('studioNew').onclick = () => { if (!blockedByBusy()) showWelcome(); };
  $('studioSearch').oninput = () => { queueMessageSearch(); };
  $('studioSearchClear').onclick = () => { clearTimeout(searchTimer); messageHits = null; $('studioSearch').value = ''; renderTopics(); $('studioSearch').focus(); };
  $('studioTopicSearch').oninput = () => {
    const field = $('studioTopicSearch');
    $('studioTopicSearchClear').hidden = !field.value;
    if (field.value.trim()) welcomeGroup = '';
    renderTopicGroups();
  };
  $('studioTopicSearchClear').onclick = () => { $('studioTopicSearch').value = ''; $('studioTopicSearchClear').hidden = true; welcomeGroup = ''; renderTopicGroups(); $('studioTopicSearch').focus(); };
  function setSideOpen(open) {
    side.classList.toggle('is-open', !!open);
    dialog.classList.toggle('is-side-open', !!open);
    const menuButton = $('studioMenuBtn');
    if (menuButton) menuButton.setAttribute('aria-expanded', String(!!open));
  }
  function closeMoreMenu() {
    const menu = $('studioMoreMenu');
    if (menu) menu.hidden = true;
    const button = $('studioMoreBtn');
    if (button) button.setAttribute('aria-expanded', 'false');
  }
  $('studioMenuBtn').onclick = () => setSideOpen(!side.classList.contains('is-open'));
  $('studioSideClose').onclick = () => setSideOpen(false);
  $('studioSideScrim').onclick = () => setSideOpen(false);
  $('studioMoreBtn').onclick = event => {
    event.stopPropagation();
    const menu = $('studioMoreMenu');
    const open = menu.hidden;
    menu.hidden = !open;
    $('studioMoreBtn').setAttribute('aria-expanded', String(open));
    if (open) {
      const first = [...menu.querySelectorAll('button')].find(button => !button.hidden);
      if (first) setTimeout(() => first.focus({ preventScroll: true }), 0);
    }
  };
  $('studioMoreMenu').addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...$('studioMoreMenu').querySelectorAll('button')].filter(button => !button.hidden);
    if (!items.length) return;
    const at = items.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  });
  $('studioRenameBtn').onclick = () => { closeMoreMenu(); retitleCurrent(); };
  $('studioCompressBtn').onclick = () => { closeMoreMenu(); compressCurrent(6); };
  $('studioUncompressBtn').onclick = () => { closeMoreMenu(); uncompressCurrent(); };
  const scrollBtn = $('studioScrollBtn');
  function updateScrollBtn() {
    if (!scrollBtn) return;
    const distance = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    const away = distance > 140;
    const show = away && messages.length > 0 && !$('studioChat').hidden;
    scrollBtn.hidden = !show;
    scrollBtn.classList.toggle('has-new', away && busy);
    scrollBtn.title = away && busy ? '有新内容 · 滚动到底部' : '滚动到底部';
  }
  thread.addEventListener('scroll', () => {
    autoScroll = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 120;
    updateScrollBtn();
  }, { passive: true });
  if (scrollBtn) scrollBtn.onclick = () => { autoScroll = true; thread.scrollTo({ top: thread.scrollHeight, behavior: 'smooth' }); setTimeout(updateScrollBtn, 360); };
  $('studioClose').onclick = () => dialog.close();
  $('studioNetCheck').onclick = () => {
    syncNetwork(false);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) setStatus('仍处于离线状态，请检查网络连接', 'bad');
    else { setStatus('网络正常，可继续提问', 'ok'); requestAnimationFrame(() => input.focus()); }
  };
  document.addEventListener('app-network', () => syncNetwork(true));
  document.addEventListener('app-slow', event => {
    if (!dialog.open || !busy) return;
    if (String(event?.detail?.path || '').includes('/chat')) setStatus('网络较慢，正在等待模型响应，请稍候…', 'busy');
  });
  $('studioPanelClose').onclick = closePanel;
  $('studioPanel').addEventListener('click', event => { if (event.target === $('studioPanel')) closePanel(); });

  $('studioTaskSelect').onchange = () => {
    const next = $('studioTaskSelect').value;
    if (!TOPICS[next]) return;
    task = next;
    if (messages.length) {
      setStatus(`已切换为「${topicLabel(task)}」，后续消息将按新类型回答`);
      applyTaskUi();
      refreshContext();
    } else {
      applyTaskUi();
      renderThread();
      refreshContext();
    }
  };

  $('studioParamsBtn').onclick = () => {
    const box = $('studioParams');
    box.hidden = !box.hidden;
    $('studioParamsBtn').setAttribute('aria-expanded', String(!box.hidden));
  };
  $('studioProviderBtn').onclick = () => {
    closeMoreMenu();
    if (!providerDialog.open) providerDialog.showModal();
    loadProviderInfo();
  };
  pd('spClose').onclick = () => providerDialog.close();
  providerDialog.addEventListener('click', event => { if (event.target === providerDialog) providerDialog.close(); });
  pd('spModels').addEventListener('input', () => syncDefaultOptions());
  pd('spKey').addEventListener('input', () => { if (pd('spKey').value.trim()) providerClearKey = false; });
  pd('spClearKey').onclick = () => {
    providerClearKey = true;
    pd('spKey').value = '';
    pd('spKey').placeholder = '保存后清除已保存的密钥';
    pd('spKeyHint').textContent = '保存后将清除已保存的密钥';
    pd('spClearKey').hidden = true;
  };
  pd('spFetch').onclick = fetchProviderModelsFromForm;
  pd('spTest').onclick = testProviderFromForm;
  pd('spSave').onclick = saveProvider;
  pd('spRemove').onclick = removeProvider;

  for (const id of ['studioModel', 'studioStrength', 'studioTemp', 'studioMaxTokens', 'studioContext', 'studioThinking']) {
    $(id).addEventListener('change', () => {
      try { params = readParamsFromInputs(); saveParams(); updateHeader(); } catch (error) { setStatus(error.message); }
      updateUsage();
    });
  }
  $('studioUseKnowledge').addEventListener('change', () => {
    try { params = readParamsFromInputs(); saveParams(); updateHeader(); } catch (error) { setStatus(error.message); }
    refreshContext();
  });
  $('studioSummaryOnly')?.addEventListener('change', async () => {
    summaryOnly = $('studioSummaryOnly').checked;
    if (chatMeta) chatMeta = { ...chatMeta, settings: { ...(chatMeta.settings || {}), summaryOnly } };
    if (chatId) {
      try { await chatRequest({ action: 'summary-mode', id: chatId, summaryOnly }); }
      catch (error) { setStatus('保存附件摘要选项失败：' + error.message); return; }
    }
    setStatus(summaryOnly ? '后续追问仅带入附件摘要（摘要缺失时回退原文摘录）' : '后续追问同时带入附件摘要与原文摘录（最多 600 字）', 'ok');
  });

  $('studioAutoCtx').addEventListener('change', () => {
    ctxPrefs.auto = $('studioAutoCtx').checked;
    saveCtxPrefs();
    renderContext();
  });

  async function toggleArchive() {
    closeMoreMenu();
    if (!chatId) return;
    const archived = !(chatMeta?.archived);
    try {
      await chatRequest({ action: 'archive', id: chatId, archived });
      if (chatMeta) chatMeta.archived = archived;
      updateHeader();
      await refreshChats();
      setStatus(archived ? '话题已归档，可在左侧「已归档」中查看或恢复' : '话题已取消归档');
    } catch (error) { setStatus(error.message); }
  }
  $('studioArchiveBtn').onclick = toggleArchive;
  $('studioExportBtn').onclick = () => { closeMoreMenu(); exportChat(null).catch(error => setStatus(error.message)); };
  $('studioDeleteBtn').onclick = async () => {
    closeMoreMenu();
    if (!chatId) return;
    if (!confirm('删除当前话题及其全部消息？此操作不可恢复。')) return;
    try {
      await chatRequest({ action: 'remove', id: chatId });
      showWelcome();
      await refreshChats();
      setStatus('话题已删除');
    } catch (error) { setStatus(error.message); }
  };

  $('studioQuoteClear').onclick = () => { quote = null; renderQuote(); };
  $('studioRefBtn').onclick = () => { if ($('studioRefPicker').hidden) openRefPicker(); else closeRefPicker(); };
  $('studioRefClose').onclick = closeRefPicker;
  $('studioRefSearch').oninput = renderRefList;

  $('studioSend').onclick = () => run();
  $('studioStop').onclick = () => { if (abortController) abortController.abort(); };
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); run(); }
  });
  $('studioUsagePill').onclick = event => {
    event.stopPropagation();
    const pop = $('studioUsagePop');
    const open = pop.hidden;
    pop.hidden = !open;
    $('studioUsagePill').setAttribute('aria-expanded', String(open));
    if (open) updateUsage();
  };
  dialog.addEventListener('click', event => {
    if (!event.target.closest || !event.target.closest('.studio-usage-wrap')) {
      $('studioUsagePop').hidden = true;
      $('studioUsagePill').setAttribute('aria-expanded', 'false');
    }
  });
  input.addEventListener('input', () => {
    autoGrow();
    updateUsage();
    if (input.value.endsWith('@')) {
      const before = input.value.slice(0, -1);
      if (!before || /\s$/.test(before)) {
        input.value = before;
        autoGrow();
        openRefPicker();
      }
    }
  });

  $('studioImageBtn').onclick = () => $('studioImageFile').click();
  $('studioImageFile').onchange = async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = await jpegBase64(file);
      pendingImage = { data, name: file.name.slice(0, 40) };
      showImage();
    } catch (error) { setStatus(error.message); }
    finally { event.target.value = ''; }
  };
  $('studioImageClear').onclick = () => clearImage();

  $('studioDocBtn').onclick = () => $('studioDocFile').click();
  $('studioDocFile').onchange = async event => {
    const selected = [...(event.target.files || [])];
    if (!selected.length) return;
    const room = 3 - pendingFiles.length;
    if (room <= 0) { setStatus('最多同时添加 3 个文件'); event.target.value = ''; return; }
    if (selected.length > room) setStatus(`最多同时添加 3 个文件，已选取前 ${room} 个`);
    for (const file of selected.slice(0, room)) {
      try {
        if (file.type.startsWith('image/')) throw Error('图片请点击「图片」按钮添加');
        if (file.size > 6 * 1024 * 1024) throw Error(`「${file.name}」超过 6 MB 限制`);
        const name = file.name || 'file';
        const format = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
        const data = await blobToBase64(file);
        pendingFiles.push({ data, format, name: name.slice(0, 120), size: file.size });
      } catch (error) { setStatus(error.message); }
    }
    renderFileChips();
    updateAttachNote();
    event.target.value = '';
  };

  $('studioVoiceBtn').onclick = async () => {
    if (!allowed() || busy) return;
    if (recorder?.state === 'recording') { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = event => chunks.push(event.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        $('studioVoiceLabel').textContent = '语音';
        $('studioVoiceBtn').classList.remove('is-recording');
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size > 8 * 1024 * 1024) throw Error('录音过长');
          setStatus('正在转写语音…');
          const data = await p1Request({ task: 'speech', precision: 'turbo', file: await blobToBase64(blob) });
          const transcript = String(data.answer || '').trim();
          if (transcript) { input.value = (input.value ? input.value + '\n' : '') + transcript; autoGrow(); }
          setStatus(transcript ? '语音已转写，可继续编辑后发送' : '未识别到有效语音');
        } catch (error) { setStatus(error.message); }
        finally { recorder = null; }
      };
      recorder.start();
      $('studioVoiceLabel').textContent = '停止录音';
      $('studioVoiceBtn').classList.add('is-recording');
      setTimeout(() => { if (recorder?.state === 'recording') recorder.stop(); }, 30000);
    } catch (error) { setStatus('无法使用麦克风：' + error.message); }
  };

  $('studioFavBtn').onclick = () => showFavPanel();
  $('studioMemoryBtn').onclick = () => showMemoryPanel();
  $('studioKbBtn').onclick = () => showKbPanel();
  $('studioSkillsBtn').onclick = () => showSkillsPanel();

  dialog.addEventListener('click', event => {
    if (!event.target.closest || !event.target.closest('.studio-more-wrap')) closeMoreMenu();
    if (event.target === dialog) closeTopicMenu();
  });
  window.addEventListener('keydown', event => {
    if (!dialog.open || providerDialog.open) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!$('studioWelcome').hidden) { $('studioTopicSearch').focus(); $('studioTopicSearch').select(); }
      else { if (window.innerWidth <= 960) setSideOpen(true); $('studioSearch').focus(); $('studioSearch').select(); }
      return;
    }
    if (event.key !== 'Escape') return;
    if (!$('studioPanel').hidden) { event.preventDefault(); event.stopPropagation(); closePanel(); return; }
    if (!$('studioRefPicker').hidden) { event.preventDefault(); event.stopPropagation(); closeRefPicker(); $('studioRefBtn').focus(); return; }
    if (!$('studioMoreMenu').hidden) { event.preventDefault(); event.stopPropagation(); closeMoreMenu(); $('studioMoreBtn').focus(); return; }
    if (topicMenu) { event.preventDefault(); event.stopPropagation(); const anchor = topicMenuAnchor; closeTopicMenu(); if (anchor?.isConnected) anchor.focus(); return; }
    if (!$('studioUsagePop').hidden) { event.preventDefault(); event.stopPropagation(); $('studioUsagePop').hidden = true; $('studioUsagePill').setAttribute('aria-expanded', 'false'); $('studioUsagePill').focus(); return; }
    if (side.classList.contains('is-open') && window.innerWidth <= 960) { event.preventDefault(); event.stopPropagation(); setSideOpen(false); $('studioMenuBtn').focus(); }
  }, true);
  window.addEventListener('resize', () => {
    if (autoScroll && !$('studioChat').hidden) { thread.scrollTop = thread.scrollHeight; updateScrollBtn(); }
  });
  dialog.addEventListener('close', () => {
    if (providerDialog.open) providerDialog.close();
    document.documentElement.classList.remove('studio-open');
    sendSeq++;
    if (abortController) abortController.abort();
    if (recorder?.state === 'recording') recorder.stop();
    setBusy(false);
    setProgress(null);
    closeRefPicker();
    closeTopicMenu();
    closePanel();
    closeMoreMenu();
    setSideOpen(false);
  });

  /* ---------- 个人 API 设置 ---------- */
  function setProviderStatus(text, tone = '') {
    const node = pd('spStatus');
    if (!node) return;
    node.textContent = text || '';
    node.className = 'sp-status' + (tone ? ' is-' + tone : '');
  }
  function parseModels(text) {
    return [...new Set(String(text || '').split(/[,，\n\r]+/).map(item => item.trim()).filter(Boolean))];
  }
  function syncDefaultOptions(preferred = '') {
    const names = parseModels(pd('spModels').value);
    const select = pd('spDefault');
    const current = preferred || select.value || '';
    select.replaceChildren();
    if (!names.length) { select.add(new Option('（请先填写模型列表）', '')); return; }
    for (const name of names) select.add(new Option(name, name));
    select.value = names.includes(current) ? current : names[0];
  }
  function renderProviderForm() {
    const info = providerInfo || {};
    const allowed = info.allowed !== false;
    pd('spBlocked').hidden = allowed;
    pd('spForm').hidden = !allowed;
    if (!allowed) return;
    const config = info.config || {};
    const presets = Array.isArray(info.presets) ? info.presets : [];
    const presetSelect = pd('spPreset');
    presetSelect.replaceChildren();
    for (const preset of presets) presetSelect.add(new Option(preset.label, preset.id));
    presetSelect.value = presets.some(preset => preset.id === config.preset) ? config.preset : (presets[0]?.id || 'custom');
    pd('spBaseUrl').value = config.baseUrl || '';
    pd('spModels').value = (config.models || []).join(', ');
    pd('spKey').value = '';
    pd('spKey').placeholder = config.hasKey ? `已保存（${config.keyHint || '已隐藏'}），留空保持不变` : 'sk-...';
    pd('spKeyHint').textContent = config.hasKey ? `当前密钥：${config.keyHint || '已加密保存'}` : '尚未配置密钥';
    pd('spClearKey').hidden = !config.hasKey;
    pd('spEnabled').checked = config.configured ? config.enabled !== false : true;
    pd('spRemove').hidden = !config.configured;
    providerClearKey = false;
    providerFetched = [];
    pd('spModelPick').hidden = true;
    pd('spModelPick').replaceChildren();
    syncDefaultOptions(config.defaultModel || '');
    presetSelect.onchange = () => {
      const preset = presets.find(item => item.id === presetSelect.value);
      if (!preset) return;
      if (preset.baseUrl) pd('spBaseUrl').value = preset.baseUrl;
      if (Array.isArray(preset.models) && preset.models.length) {
        pd('spModels').value = preset.models.join(', ');
        syncDefaultOptions(preset.models[0]);
      }
      providerFetched = [];
      pd('spModelPick').hidden = true;
      pd('spModelPick').replaceChildren();
    };
  }
  async function loadProviderInfo() {
    setProviderStatus('正在读取个人 API 配置…');
    try {
      providerInfo = await userAiProvider();
      renderProviderForm();
      setProviderStatus('');
    } catch (error) {
      setProviderStatus('读取失败：' + error.message, 'bad');
    }
  }
  function renderProviderModelPick() {
    const box = pd('spModelPick');
    box.replaceChildren();
    box.hidden = !providerFetched.length;
    if (!providerFetched.length) return;
    const current = new Set(parseModels(pd('spModels').value));
    const grid = document.createElement('div');
    grid.className = 'sp-model-grid';
    for (const name of providerFetched.slice(0, 60)) {
      const label = document.createElement('label');
      label.className = 'sp-model-option';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = current.has(name);
      check.onchange = () => {
        const selected = new Set(parseModels(pd('spModels').value));
        if (check.checked) selected.add(name); else selected.delete(name);
        pd('spModels').value = [...selected].join(', ');
        syncDefaultOptions();
      };
      label.append(check, el('span', '', name));
      grid.append(label);
    }
    box.append(grid);
  }
  async function fetchProviderModelsFromForm() {
    const apiKey = pd('spKey').value.trim();
    if (!apiKey && (providerClearKey || !providerInfo?.config?.hasKey)) { setProviderStatus('请先填写 API Key', 'bad'); return; }
    setProviderStatus('正在获取模型列表…');
    const button = pd('spFetch');
    button.disabled = true;
    try {
      const result = await userAiProvider({ action: 'models', preset: pd('spPreset').value, baseUrl: pd('spBaseUrl').value.trim(), ...(apiKey ? { apiKey } : {}) });
      providerFetched = Array.isArray(result.models) ? result.models : [];
      renderProviderModelPick();
      setProviderStatus(`已获取 ${providerFetched.length} 个模型，请勾选要使用的模型。`, 'ok');
    } catch (error) {
      setProviderStatus('获取模型列表失败：' + error.message, 'bad');
    } finally { button.disabled = false; }
  }
  async function testProviderFromForm() {
    const apiKey = pd('spKey').value.trim();
    if (!apiKey && (providerClearKey || !providerInfo?.config?.hasKey)) { setProviderStatus('请先填写 API Key', 'bad'); return; }
    const model = pd('spDefault').value || parseModels(pd('spModels').value)[0];
    if (!model) { setProviderStatus('请先填写模型列表', 'bad'); return; }
    setProviderStatus('正在测试连接…');
    const button = pd('spTest');
    button.disabled = true;
    try {
      const result = await userAiProvider({ action: 'test', preset: pd('spPreset').value, baseUrl: pd('spBaseUrl').value.trim(), model, ...(apiKey ? { apiKey } : {}) });
      setProviderStatus(`连接成功 · ${result.model || model} · ${result.ms}ms`, 'ok');
    } catch (error) {
      setProviderStatus('测试失败：' + error.message, 'bad');
    } finally { button.disabled = false; }
  }
  async function saveProvider() {
    if (providerBusy) return;
    const names = parseModels(pd('spModels').value);
    if (!names.length) { setProviderStatus('请至少填写 1 个模型', 'bad'); return; }
    const apiKey = pd('spKey').value.trim();
    const config = {
      preset: pd('spPreset').value,
      baseUrl: pd('spBaseUrl').value.trim(),
      models: names,
      defaultModel: pd('spDefault').value || names[0],
      enabled: pd('spEnabled').checked,
    };
    if (apiKey) config.apiKey = apiKey;
    if (providerClearKey) config.clearKey = true;
    providerBusy = true;
    setProviderStatus('正在保存…');
    const button = pd('spSave');
    button.disabled = true;
    try {
      const result = await userAiProvider({ action: 'save', config });
      providerClearKey = false;
      providerInfo = { ...(providerInfo || {}), config: result.config };
      modelsLoaded = false;
      await ensureModels(true);
      setProviderStatus('已保存，模型目录已更新。', 'ok');
      setStatus('个人 API 配置已保存');
      renderProviderForm();
    } catch (error) {
      setProviderStatus('保存失败：' + error.message, 'bad');
    } finally { providerBusy = false; button.disabled = false; }
  }
  async function removeProvider() {
    if (providerBusy) return;
    if (!confirm('移除已保存的个人 API 配置？移除后自动调度将恢复使用平台模型。')) return;
    providerBusy = true;
    setProviderStatus('正在移除…');
    try {
      await userAiProvider({ action: 'remove' });
      providerClearKey = false;
      modelsLoaded = false;
      await ensureModels(true);
      await loadProviderInfo();
      setProviderStatus('已移除个人 API 配置。', 'ok');
      setStatus('已移除个人 API 配置');
    } catch (error) {
      setProviderStatus('移除失败：' + error.message, 'bad');
    } finally { providerBusy = false; }
  }

  /* ---------- 对外接口 ---------- */
  function close() { if (providerDialog.open) providerDialog.close(); if (dialog.open) dialog.close(); }

  async function open(options = {}) {
    if (!allowed()) return;
    closeTopicMenu();
    if (!dialog.open) dialog.showModal();
    document.documentElement.classList.add('studio-open');
    syncNetwork(false);
    fillTaskSelect();
    applyParamsToInputs();
    updateHeader();
    if (options.task && TOPICS[options.task]) {
      /* 指定功能进入：同步创建话题，避免界面先闪出欢迎页或旧话题 */
      startNewTopic(options.task, { prefill: options.prefill || '', page: options.page || null });
      await ensureModels();
      applyParamsToInputs();
      updateHeader();
      refreshChats().then(renderRefs).catch(() => {});
      return;
    }
    await ensureModels();
    applyParamsToInputs();
    await refreshChats();
    const findChat = id => [...chats, ...archivedChats].find(item => item.id === id);
    if (options.chatId && findChat(options.chatId)) {
      await loadChat(options.chatId);
      return;
    }
    if (options.newChat) { showWelcome(); return; }
    const last = (() => { try { return localStorage.getItem('pyexam_ai_last') || ''; } catch { return ''; } })();
    if (last && findChat(last)) await loadChat(last);
    else showWelcome();
  }

  attachBalance(dialog, { full: false, section: $('studioBalance'), mini: true });
  syncNetwork(false);
  fillTaskSelect();
  renderTopicGroups();
  renderWelcomeRecent();
  renderParamsExtra();
  applyParamsToInputs();
  renderContext();
  renderRefs();

  document.addEventListener('ai-studio:open', event => {
    open(event.detail && typeof event.detail === 'object' ? event.detail : {}).catch(() => {});
  });

  return { open, close, dialog };
}
