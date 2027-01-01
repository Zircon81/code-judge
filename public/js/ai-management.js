import {mountQuotaAdmin} from './ai-quota-admin.js';
import {aiManagement,aiPrompts,adminAIUsage,adminAIDashboard,adminAIEvalBatchAction,adminExportAIEvalBatches,aiProviderAction} from './api.js';
import {renderTutorMarkdown} from './tutor-markdown.js';

const STRATEGY_LABELS={balanced:'智能平衡',quality:'质量优先',fast:'响应优先'};
const MODEL_LABELS={advanced:'Qwen3.5-9B',vision:'OCR + 文本模型','deepseek-coder-v2':'DeepSeek-Coder-V2-Lite-Instruct'};
const PROMPT_STRENGTHS={light:{label:'简洁',maxTokens:700},standard:{label:'标准',maxTokens:1200},deep:{label:'深入',maxTokens:3000}};
const TASK_LABELS={
  free:'自由对话',hint:'分级提示',debug:'报错诊断',cost:'复杂度分析',test:'边界用例',explain:'代码推演','code-review':'AI 代码评审',
  review:'错因复习',quiz:'知识自测',learn:'概念讲解',lesson:'课堂教案',proof:'题面校对',draft:'原创命题',
  assignment:'分层作业',rubric:'评分细则',report:'学情分析',complete:'光标补全',refactor:'选区重构',
  translate:'语言翻译',photo:'拍照识题',handwriting:'手写代码转录',screenshot:'截图报错分析',ocr:'中文文字识别',
  generate:'生成参考解',batch:'批量识题',mark:'水印增强识别','exam-summary':'考后学情报告','knowledge:ask':'知识库问答',
  assistant:'通用回答',coder:'代码推理',vision:'视觉识别',rag:'知识检索','rag-embed':'知识库向量索引','rag-rank':'知识库语义重排',
  speech:'语音转文字','speech-turbo':'高精度语音转文字',voice:'中文朗读',document:'文档识题与导入',knowledge:'知识掌握度预测',
  anomaly:'考试异常分析',mastery:'学习能力画像','learning-path':'个性化学习路径',structure:'文档结构化整理',
  'chat-summary':'对话上下文摘要','class-draft':'分层作业生成',workspace:'AI 工作台任务',p1:'AI 学习工具',
  collaborate:'多模型协作',structured:'AI 结构化输出',benchmark:'模型基准评测',memory:'智能记忆',
  advanced:'高级文本推理','deepseek-coder-v2':'编程专用推理',
};
function taskLabel(name){
  const text=String(name||'');
  if(text.startsWith('prompt-test:'))return '提示词试跑 · '+(TASK_LABELS[text.slice(12)]||'其他任务');
  if(text.startsWith('p1:'))return 'AI 工具 · '+(TASK_LABELS[text.slice(3)]||'其他');
  if(text.startsWith('class-draft:'))return '分层作业生成';
  return TASK_LABELS[text]||'其他 AI 任务';
}
const KIND_LABELS={assistant:'通用回答',coder:'代码推理',vision:'视觉识别',ocr:'OCR 识别',rag:'知识检索',p1:'学习工具',speech:'语音转写','speech-turbo':'高精度语音转写',voice:'语音合成',document:'文档解析',knowledge:'知识追踪',anomaly:'行为异常检测',fast:'快速文本模型',advanced:'高级文本模型','deepseek-coder-v2':'编程专用模型'};
const ACTIVITY_MODELS={ocr:'RapidOCR（PP-OCRv6）',rag:'Qwen3 Embedding / BGE Reranker',speech:'Whisper Large-v3-turbo','speech-turbo':'Whisper Large-v3-turbo',voice:'Piper Huayan',document:'本地文档解析',knowledge:'DKT 知识追踪',anomaly:'Isolation Forest',p1:'本地学习模型'};
const STATUS_LABELS={200:'成功',400:'请求无效',401:'未登录',403:'无权访问',404:'资源不存在',409:'请求冲突',413:'材料过大',422:'内容无效',429:'请求繁忙',499:'已取消',500:'服务异常',503:'推理失败',504:'处理超时'};

const GROUP_LABELS={learning:'学习辅导',teaching:'教师备课',coding:'代码辅助',visual:'视觉识别',special:'特殊'};
const FIELDS={context:'上下文长度（Token）',temperature:'生成温度',maxTokens:'最大生成 Token',threads:'推理线程数',reserve:'显存预留（MB）',cache:'提示缓存（MB）',gpuIdle:'GPU 空闲释放（秒）',cpuIdle:'CPU 空闲释放（秒）',ragIdle:'检索空闲释放（秒）'};
const SEARCH_FIELDS={searchRounds:'普通检索轮数（1～5）',searchDeepRounds:'深入检索轮数（1～6）',searchSources:'普通最多来源（3～12）',searchDeepSources:'深入最多来源（3～16）',searchReadPages:'普通阅读网页数（1～8）',searchDeepReadPages:'深入阅读网页数（1～10）',thinkingLow:'思考预算占比 · 低（%）',thinkingMedium:'思考预算占比 · 中（%）',thinkingHigh:'思考预算占比 · 高（%）'};
const ICONS={
  models:'<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  config:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  prompts:'<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  usage:'<path d="M4 20h16M7 20v-6M12 20V5M17 20v-9"/>',
  quota:'<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 10h8M8 14h5"/>',
  activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  providers:'<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><rect x="8" y="8" width="8" height="8" rx="2"/><path d="M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
};

export function mountAIManagement(){
  const root=document.getElementById('aiManagement');
  if(!root||root.dataset.mounted==='1')return;
  root.dataset.mounted='1';
  const tabs=[['models','模型与调度'],['providers','外部 API'],['config','参数配置'],['prompts','提示词'],['usage','用量'],['quota','额度管理'],['activity','最近请求']];
  root.innerHTML=`
    <header class="ai-head">
      <div class="ai-head-title">
        <h3>AI 模型管理</h3>
        <div id="aiManageStatus" class="ai-status-chips" role="status" aria-live="polite"><span class="ai-chip">正在读取模型状态…</span></div>
      </div>
      <button class="btn small" id="aiManageRefresh" type="button">刷新</button>
    </header>
    <p id="aiManageNotice" class="ai-notice" role="status" hidden></p>
    <nav class="ai-tabs" role="tablist" aria-label="AI 管理分区">
      ${tabs.map(([id,label])=>`<button type="button" class="ai-tab" role="tab" data-ai-tab="${id}" aria-pressed="${id==='models'}" aria-selected="${id==='models'}" tabindex="${id==='models'?0:-1}"><svg aria-hidden="true" viewBox="0 0 24 24">${ICONS[id]}</svg>${label}</button>`).join('')}
    </nav>
    <section data-ai-panel="models" class="ai-panel" role="tabpanel">
      <div class="ai-subhead"><h4>本地模型清单</h4><small>本地推理组件、安装情况与当前加载状态</small></div>
      <div id="aiInventory" class="ai-inventory"><div class="ai-skel"></div><div class="ai-skel"></div><div class="ai-skel"></div></div>
      <div class="ai-manage-actions">
        <button class="btn small" id="aiPrewarm" type="button">预热全部模型</button>
        <button class="btn small" id="aiRelease" type="button">释放空闲模型</button>
        <small class="ai-hint">释放后下次调用按需重新加载；预热在模型空闲时后台执行。</small>
      </div>
    </section>
    <section data-ai-panel="providers" class="ai-panel" role="tabpanel" hidden>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>外部 API 服务商</h4><small>OpenAI 兼容协议（Base URL + API Key）；密钥加密保存，仅显示掩码</small></div>
        <p class="ai-hint">配置并保存后，外部模型会加入模型目录：可在「参数配置」中指定为高级 / 快速 / 编程模型，也可在「学生可选模型」中勾选开放；外部调用失败会自动回退本地模型。</p>
        <div id="aiProviderList" class="ai-provider-list"><p class="ai-empty">正在读取外部 API 配置…</p></div>
      </section>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>添加外部 API 服务商</h4><small>先选预设并填写 API Key，可自动拉取模型列表</small></div>
        <div class="ai-config-grid">
          <label class="ai-field"><span>服务商预设</span><select id="aiProviderPreset" class="filter-input"></select></label>
          <label class="ai-field"><span>显示名称</span><input id="aiProviderLabel" class="filter-input" maxlength="40" placeholder="例如 DeepSeek 主账号" autocomplete="off"></label>
          <label class="ai-field"><span>API 地址（Base URL）</span><input id="aiProviderBaseUrl" class="filter-input" maxlength="220" placeholder="https://api.deepseek.com/v1" autocomplete="off"></label>
          <label class="ai-field"><span>API Key</span><input id="aiProviderKey" class="filter-input" type="password" maxlength="300" placeholder="sk-..." autocomplete="off"></label>
        </div>
        <div class="ai-model-add">
          <input class="filter-input" id="aiProviderModels" placeholder="模型标识（逗号分隔，如 deepseek-chat, deepseek-reasoner）" aria-label="模型标识列表" autocomplete="off">
          <button class="btn small" id="aiProviderFetch" type="button">从服务商获取模型</button>
        </div>
        <div id="aiProviderFetchBox" class="ai-provider-fetch" hidden></div>
        <p class="ai-hint" id="aiProviderAddHint">拉取模型后可勾选要添加的模型并标记是否支持图片输入；无法拉取时可直接手动填写模型标识。API Key 不会回显，保存配置后生效。</p>
        <div class="ai-manage-actions">
          <button class="btn primary" id="aiProviderAdd" type="button">添加服务商</button>
        </div>
      </section>
      <div class="ai-manage-actions ai-config-actions">
        <button id="aiSaveProviders" class="btn primary" type="button" disabled>保存外部 API 配置</button>
        <span id="aiProviderDirty" class="ai-chip ai-chip--warn" hidden>有未保存的修改</span>
      </div>
    </section>
    <section data-ai-panel="config" class="ai-panel" role="tabpanel" hidden>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>调度与资源</h4><small>决定模型驻留、显存占用与空闲释放</small></div>
        <div class="ai-config-grid" id="aiConfigFields"><p class="ai-empty">正在读取配置…</p></div>
      </section>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>自定义系统提示词</h4><small>追加在平台预置背景之后，最多 2000 字</small></div>
        <textarea id="aiSystemPrompt" class="filter-input ai-textarea" rows="3" maxlength="2000" placeholder="可选：补充课程要求、术语偏好或禁止事项；留空则只用内置平台背景"></textarea>
      </section>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>深度思考与联网搜索</h4><small>思考预算占比、检索轮数与多轮多角度验证</small></div>
        <div class="ai-config-grid" id="aiSearchFields"></div>
        <label class="ai-check-line"><input type="checkbox" id="aiSearchMedia"> 启用多模态检索（识别并优先返回视频、图片、音频等来源）</label>
        <label class="ai-check-line"><input type="checkbox" id="aiSearchVerify"> 启用多角度验证（多角度查询、跨站点交叉核对，并提示来源分歧）</label>
        <label class="ai-field"><span>自定义检索与鉴别要求（可选，最多 600 字）</span><textarea id="aiSearchHint" class="filter-input ai-textarea" rows="2" maxlength="600" placeholder="例如：优先近三年官方文档；视频来源需标注平台；对存在争议的结论列出不同观点"></textarea></label>
        <p class="ai-hint">「深入检索」会在深度思考、深入强度或用户选择深入检索时启用；多模态来源只检索公开页面及其元信息，不下载受版权保护的音视频内容。</p>
      </section>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>本地模型目录</h4><small>将 GGUF 文件放入 tools/local-ai 后登记，可在 AI 对话中选择</small></div>
        <label class="ai-field"><span>自动调度高级文本模型</span><select id="aiPrimaryTextModel" class="filter-input"></select></label>
        <div class="ai-config-grid ai-config-grid--3">
          <label class="ai-field"><span>快速解释模型</span><select id="aiSpeedTextModel" class="filter-input"></select></label>
          <label class="ai-field"><span>编程专用模型</span><select id="aiCodingModel" class="filter-input"></select></label>
          <fieldset class="ai-field"><legend>编程专用自动路由</legend><label><input type="checkbox" data-ai-code-task="complete"> 代码补全</label><label><input type="checkbox" data-ai-code-task="refactor"> 局部重构</label><label><input type="checkbox" data-ai-code-task="translate"> 语言翻译</label></fieldset>
        </div><p class="ai-hint">结构化输出、长输入、深入推理及复杂代码优先高级模型。快速模型仅承担已验证的任务。</p>
        <div id="aiCustomModelList" class="ai-custom-list"><p class="ai-empty">正在读取配置…</p></div>
        <div class="ai-model-add">
          <input class="filter-input" id="aiModelId" placeholder="标识，如 qwen3-14b" maxlength="24" aria-label="模型标识">
          <input class="filter-input" id="aiModelLabel" placeholder="显示名称，如 Qwen3-14B" maxlength="40" aria-label="显示名称">
          <input class="filter-input" id="aiModelFile" placeholder="文件名，如 qwen3-14b-q4.gguf" maxlength="80" aria-label="模型文件名">
          <button class="btn small" id="aiModelAdd" type="button">添加模型</button>
        </div>
      </section>
      <section class="ai-subcard"><div class="ai-subhead"><h4>模型上下文长度</h4><small>单次请求可覆盖默认值，切换长度时重新加载模型</small></div><div class="ai-config-grid" id="aiModelContexts"></div></section>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>访问与配额</h4><small>设置双周期 Token 与调用次数上限，管理员不受限</small></div>
        <label class="ai-check-line"><input type="checkbox" id="aiAllowDeep"> 允许学生与教师设置深度思考</label>
        <label class="ai-check-line"><input type="checkbox" id="aiAllowSearch"> 允许学生与教师使用智能搜索（本地知识库）</label>
        <label class="ai-check-line"><input type="checkbox" id="aiAllowWeb"> 允许联网搜索（自动提取当前问题的关键词，发送至公开搜索服务）</label>
        <label class="ai-check-line"><input type="checkbox" id="aiAllowTrace"> 允许学生与教师选择展示过程摘要（额外生成说明，计入用量）</label>
        <label class="ai-check-line"><input type="checkbox" id="aiAllowUserKeys" checked> <span>允许学生与教师配置个人 API Key（使用个人 Key 不消耗平台额度，但仍记录用量统计）</span></label>
        <fieldset class="ai-field ai-student-models">
          <legend>学生可选模型<em id="aiStudentModelsSummary">正在读取模型清单…</em></legend>
          <div id="aiStudentModels" class="ai-model-picks" role="group" aria-label="学生可选模型"></div>
          <small class="ai-hint">自动调度始终开放；未安装的模型可先勾选，安装并完成预热后学生即可选用，最多选择 24 个（含自动调度）。外部 API 模型需先在「外部 API」页签配置并保存。</small>
        </fieldset>
        <div class="ai-config-grid">
          <label class="ai-field"><span>5 小时调用次数（0 = 不限）</span><input id="aiFiveHourRequests" class="filter-input" type="number" min="0" max="5000"></label><label class="ai-field"><span>每周调用次数（0 = 不限）</span><input id="aiWeeklyRequests" class="filter-input" type="number" min="0" max="5000"></label>
          <label class="ai-field"><span>5 小时 Token 额度（0 = 不限）</span><input id="aiFiveHourTokens" class="filter-input" type="number" min="0" max="5000000"></label><label class="ai-field"><span>每周 Token 额度（0 = 不限）</span><input id="aiWeeklyTokens" class="filter-input" type="number" min="0" max="5000000"></label>
        </div>
      </section>
      <div class="ai-manage-actions ai-config-actions">
        <button id="aiSave" class="btn primary" type="button" disabled>保存配置</button>
        <button id="aiDefaults" class="btn small" type="button">恢复默认值</button>
        <span id="aiConfigDirty" class="ai-chip ai-chip--warn" hidden>有未保存的修改</span>
      </div>
    </section>
    <section data-ai-panel="prompts" class="ai-panel" role="tabpanel" hidden>
      <div class="ai-prompt-layout">
        <section class="ai-subcard ai-prompt-editor">
          <div class="ai-subhead"><h4>任务提示词</h4><span id="aiPromptBadges" class="ai-badges"></span></div>
          <label class="ai-field"><span>任务</span><select id="aiPromptTask" class="filter-input"></select></label>
          <div class="ai-prompt-params" role="group" aria-label="试跑参数">
            <label class="ai-field"><span>试跑模型</span><select id="aiPromptRunModel" class="filter-input"><option value="auto">自动调度</option></select></label>
            <label class="ai-field"><span>回答强度<em id="aiPromptStrengthHint">≤1200 Token</em></span><select id="aiPromptStrength" class="filter-input"><option value="light">简洁 · 只给要点</option><option value="standard" selected>标准 · 讲解与步骤</option><option value="deep">深入 · 推导与扩展</option></select></label>
            <label class="ai-field"><span>温度（0～1）</span><input id="aiPromptTemperature" class="filter-input" type="number" min="0" max="1" step="0.05" inputmode="decimal" placeholder="默认"></label>
            <label class="ai-field"><span>最大 Token（64～8192）</span><input id="aiPromptMaxTokens" class="filter-input" type="number" min="64" max="8192" step="64" inputmode="numeric" placeholder="默认 1200"></label>
          </div>
          <p class="ai-hint" id="aiPromptParamHint">强度同时影响「渲染预览」的提示词与「试跑」；模型、温度与最大 Token 只作用于试跑，留空使用默认值。</p>
          <details class="ai-default-box" id="aiPromptDefaultBox" hidden>
            <summary>查看默认指令</summary>
            <pre id="aiPromptDefault"></pre>
          </details>
          <label class="ai-field">
            <span>任务指令（覆盖默认，最多 1200 字）<em id="aiPromptCount">0 / 1200</em></span>
            <textarea id="aiPromptText" class="filter-input ai-textarea" rows="7" maxlength="1200" placeholder="留空表示使用默认指令；在此输入可直接覆盖该任务的默认指令。"></textarea>
          </label>
          <label class="ai-field">
            <span>测试材料（预览 / 试跑用，留空使用示例题面）</span>
            <textarea id="aiPromptMaterial" class="filter-input" rows="2" maxlength="4000" placeholder="可粘贴一段题面、代码或学情统计"></textarea>
          </label>
          <div class="ai-manage-actions">
            <button class="btn primary" id="aiPromptSave" type="button" disabled>保存覆盖</button>
            <button class="btn small" id="aiPromptReset" type="button" disabled>恢复默认</button>
            <button class="btn small" id="aiPromptPreview" type="button" disabled>渲染预览</button>
            <button class="btn small" id="aiPromptTest" type="button" disabled>试跑</button>
          </div>
          <p class="ai-inline-status" id="aiPromptStatus" role="status">正在读取提示词任务…</p>
        </section>
        <div class="ai-prompt-side">
          <section class="ai-subcard">
            <div class="ai-subhead">
              <h4>渲染预览</h4>
              <span class="ai-badges"><span id="aiPromptTokens" class="ai-chip" hidden></span><button class="btn small" id="aiPromptCopy" type="button" hidden>复制</button></span>
            </div>
            <pre id="aiPromptPreviewBox" class="ai-code-box" hidden></pre>
            <p class="ai-empty" id="aiPromptPreviewEmpty">点击「渲染预览」查看完整提示词与 Token 估算。</p>
          </section>
          <section class="ai-subcard">
            <div class="ai-subhead">
              <h4>本地试跑结果</h4>
              <span class="ai-badges"><span id="aiPromptModel" class="ai-chip" hidden></span><button class="btn small" id="aiPromptAnswerCopy" type="button" hidden>复制</button></span>
            </div>
            <div id="aiPromptAnswer" class="ai-code-box is-answer" hidden></div>
            <p class="ai-empty" id="aiPromptAnswerEmpty">点击「试跑」让本地模型按当前指令回答一次。</p>
          </section>
        </div>
      </div>
      <section class="ai-subcard">
        <div class="ai-subhead"><h4>历史版本</h4><small>保存覆盖后自动留档，可一键还原</small></div>
        <div id="aiPromptHistory"><p class="ai-empty">正在读取历史版本…</p></div>
      </section>
    </section>
    <section data-ai-panel="usage" class="ai-panel" role="tabpanel" hidden><div id="aiUsage" class="ai-usage"></div></section>
    <section data-ai-panel="quota" class="ai-panel" role="tabpanel" hidden><div id="aiQuotaAdmin"></div></section>
    <section data-ai-panel="activity" class="ai-panel" role="tabpanel" hidden><div id="aiActivity" class="ai-activity"></div></section>`;

  const $=id=>document.getElementById(id);
  const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined&&text!==null)node.textContent=String(text);return node;};
  const fmt=value=>Number(value||0).toLocaleString('zh-CN');

  let data=null,busy=false,testing=false,fetching=false,dirty=false,lastConfig='';
  let customModels=[],prompts=[],promptLoaded=false,currentPromptTask='';
  let promptAnswerRaw='';
  let currentTab='models',panelOpen=false,timer=null,noticeTimer=null;
  let accessCatalog=[],accessCatalogSig='';
  let providers=[],providerPresets=[],providerFetchModels=[],providerPresetVision=new Set();

  function notice(text,tone='ok'){
    clearTimeout(noticeTimer);
    const box=$('aiManageNotice');
    box.hidden=!text;box.textContent=text||'';box.className='ai-notice'+(text&&tone?' is-'+tone:'');
    if(text&&tone!=='bad')noticeTimer=setTimeout(()=>{box.hidden=true;},8000);
  }
  function setPromptStatus(text,tone=''){
    const box=$('aiPromptStatus');
    box.textContent=text||'';box.className='ai-inline-status'+(tone&&text?' is-'+tone:'');
  }
  function markDirty(value){
    dirty=value;
    const chip=$('aiConfigDirty');
    if(chip)chip.hidden=!dirty;
    const providerChip=$('aiProviderDirty');
    if(providerChip)providerChip.hidden=!dirty;
  }

  /* ---------- 分区切换 ---------- */
  function promptLabel(task){
    const item=prompts.find(entry=>entry.task===task);
    return item?.label||task;
  }
  function currentPrompt(){return prompts.find(item=>item.task===$('aiPromptTask').value)||null;}

  /* ---------- 提示词试跑参数（模型 / 强度 / 温度 / 最大 Token） ---------- */
  let promptModelLabels={auto:'自动调度',...MODEL_LABELS};
  let promptModelSig='';
  function modelLabelOf(id){const text=String(id||'');if(text.startsWith('byok:'))return '个人 API · '+text.slice(5);return promptModelLabels[id]||MODEL_LABELS[id]||text||'-';}
  function syncPromptParamHints(){
    const conf=data?.config||{};
    const strength=PROMPT_STRENGTHS[$('aiPromptStrength')?.value]||PROMPT_STRENGTHS.standard;
    const hint=$('aiPromptStrengthHint');if(hint)hint.textContent=`≤${strength.maxTokens} Token`;
    const temp=$('aiPromptTemperature');if(temp)temp.placeholder=Number.isFinite(conf.temperature)?`默认 ${conf.temperature}`:'默认';
    const max=$('aiPromptMaxTokens');if(max)max.placeholder=`默认 ${strength.maxTokens}`;
  }
  function fillPromptModelOptions(catalog){
    const select=$('aiPromptRunModel');if(!select)return;
    const list=Array.isArray(catalog)&&catalog.length?catalog:[{id:'auto',label:'自动调度',installed:true},...Object.entries(MODEL_LABELS).map(([id,label])=>({id,label,installed:true}))];
    const sig=JSON.stringify(list.map(item=>[item.id,item.label,item.installed===false,!!item.custom]));
    if(promptModelSig!==sig){
      promptModelSig=sig;
      const previous=select.value||'auto';
      select.replaceChildren();
      promptModelLabels={auto:'自动调度'};
      for(const item of list){
        const id=String(item.id||'');
        const label=id==='auto'?'自动调度':(item.label||id);
        promptModelLabels[id]=label;
        const option=new Option(label+(item.installed===false?' · 未安装':''),id);
        option.disabled=id!=='auto'&&item.installed===false;
        select.append(option);
      }
      select.value=[...select.options].some(option=>option.value===previous&&!option.disabled)?previous:'auto';
    }
    syncPromptParamHints();
  }
  function readPromptParams(){
    const strength=$('aiPromptStrength')?.value||'standard';
    const params={strength:PROMPT_STRENGTHS[strength]?strength:'standard'};
    const model=$('aiPromptRunModel')?.value||'auto';
    if(model&&model!=='auto')params.model=model;
    const tempRaw=($('aiPromptTemperature')?.value||'').trim();
    if(tempRaw!==''){
      const temperature=Number(tempRaw);
      if(!Number.isFinite(temperature)||temperature<0||temperature>1)throw Error('温度需为 0～1 之间的数字');
      params.temperature=temperature;
    }
    const maxRaw=($('aiPromptMaxTokens')?.value||'').trim();
    if(maxRaw!==''){
      const maxTokens=Number(maxRaw);
      if(!Number.isFinite(maxTokens)||!Number.isInteger(maxTokens)||maxTokens<64||maxTokens>8192)throw Error('最大 Token 需为 64～8192 之间的整数');
      params.maxTokens=maxTokens;
    }
    return params;
  }

  function syncPromptButtons(){
    const item=currentPrompt();
    const editable=!!item?.editable;
    const lock=busy||testing;
    const set=(id,disabled)=>{const button=$(id);if(button)button.disabled=disabled;};
    set('aiPromptSave',lock||!editable);
    set('aiPromptReset',lock||!editable||!item?.override);
    set('aiPromptPreview',lock||!editable);
    set('aiPromptTest',lock||!editable||item?.task==='generate');
    if($('aiPromptTask'))$('aiPromptTask').disabled=lock;
    if($('aiPromptText'))$('aiPromptText').disabled=lock||!editable;
    for(const id of ['aiPromptRunModel','aiPromptStrength','aiPromptTemperature','aiPromptMaxTokens']){
      const field=$(id);if(field)field.disabled=lock;
    }
  }

  function updateButtons(){
    const st=data?.status||{};
    const queue=Object.values(st.queue||{}).reduce((a,b)=>a+b,0);
    const blocked=busy||!data||!!data.warming||!!st.processing||queue>0;
    for(const id of ['aiSave','aiSaveProviders','aiPrewarm','aiRelease']){
      const button=$(id);if(button)button.disabled=blocked;
    }
    if($('aiManageRefresh'))$('aiManageRefresh').disabled=busy||fetching;
    syncPromptButtons();
  }

  const loadQuotaAdmin=mountQuotaAdmin(root.querySelector('#aiQuotaAdmin'));
  function showTab(tab){
    const changed=tab!==currentTab;
    currentTab=tab;
    if(changed)notice('');
    for(const panel of root.querySelectorAll('[data-ai-panel]'))panel.hidden=panel.dataset.aiPanel!==tab;
    for(const button of root.querySelectorAll('[data-ai-tab]')){
      const active=button.dataset.aiTab===tab;
      button.setAttribute('aria-pressed',String(active));
      button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
    }
    if(tab==='prompts')loadPrompts();
    else if(tab==='usage')loadUsage();
    else if(tab==='quota')loadQuotaAdmin();
    else if(panelOpen&&!data)refresh();
  }
  for(const button of root.querySelectorAll('[data-ai-tab]')){
    button.onclick=()=>showTab(button.dataset.aiTab);
    button.onkeydown=event=>{
      if(event.key!=='ArrowRight'&&event.key!=='ArrowLeft')return;
      event.preventDefault();
      const list=[...root.querySelectorAll('[data-ai-tab]')];
      const next=list[(list.indexOf(button)+(event.key==='ArrowRight'?1:-1)+list.length)%list.length];
      showTab(next.dataset.aiTab);next.focus();
    };
  }

  /* ---------- 状态与模型清单 ---------- */
  function modelTone(model){
    if(!model.installed)return ['off','未安装'];
    const state=String(model.state||'待加载');
    if(state==='待加载')return ['idle',state];
    if(/失败|错误/.test(state))return ['bad',state];
    if(/就绪|已预热/.test(state))return ['ok',state];
    return ['busy',state];
  }

  function renderStatus(next){
    const target=$('aiManageStatus');target.replaceChildren();
    const st=next.status||{};
    const queue=Object.values(st.queue||{}).reduce((a,b)=>a+b,0);
    const chips=[
      ['模型状态',next.warming?'正在预热':(st.processing?'正在推理':'待命'),next.warming||st.processing?'busy':'ok'],
      ['驻留模型',st.active?(st.catalog?.find(model=>model.id===st.active)?.label||MODEL_LABELS[st.active]||st.active):'无',''],
      ['显存',st.gpuMemory?((st.gpuMemory.used/1024).toFixed(1)+' / '+(st.gpuMemory.total/1024).toFixed(1)+' GiB'):'未检测',''],
      ['排队',String(queue),''],
      ['生成加速',st.acceleration||'常规',''],
      ['可用内存',`${st.memoryFreeGiB??'-'} GiB`,''],
      ['调度策略',STRATEGY_LABELS[next.config?.strategy]||next.config?.strategy||'-',''],
    ];
    for(const [label,value,tone] of chips){
      const chip=el('span','ai-chip'+(tone?' ai-chip--'+tone:''));
      chip.append(el('em','',label),el('b','',value));
      target.append(chip);
    }
    target.setAttribute('aria-label',chips.map(([label,value])=>`${label} ${value}`).join('，'));
  }

  function renderInventory(inventory){
    const list=$('aiInventory');list.replaceChildren();
    if(!inventory.length){list.append(el('p','ai-empty','未发现本地模型组件'));return;}
    for(const model of inventory){
      const [tone,stateText]=modelTone(model);
      const row=el('article','ai-model-row');
      row.dataset.state=tone;
      const top=el('div','ai-model-top');
      top.append(el('strong','',model.name),el('span','ai-pill is-'+tone,stateText));
      const meta=el('div','ai-model-meta');
      meta.append(el('span','',model.purpose||'本地模型'),el('span','ai-model-size',model.installed?`${(model.bytes/1048576).toFixed(1)} MB`:'未安装'));
      row.append(top,meta);
      list.append(row);
    }
  }

  function renderActivity(recent){
    const list=$('aiActivity');list.replaceChildren();
    if(!recent.length){list.append(el('p','ai-empty','暂无推理请求记录'));return;}
    list.append(el('p','ai-activity-caption','最近 '+recent.length+' 条请求 · 跨服务重启保留'));
    for(const item of recent){
      const ok=item.status===200,cancelled=item.status===499||item.status===429;
      const tone=ok?'is-ok':cancelled?'is-warn':'is-bad';
      const row=el('div','ai-activity-row');
      const dot=el('span','ai-dot '+tone);dot.setAttribute('aria-hidden','true');
      const main=el('div','ai-activity-main');
      const task=taskLabel(item.task||item.kind),kind=KIND_LABELS[item.kind]||'模型推理';
      const model=item.modelLabel||(item.model==='rag'&&item.task==='rag-embed'?'Qwen3 Embedding':item.model==='rag'&&item.task==='rag-rank'?'BGE Reranker':ACTIVITY_MODELS[item.model])||(item.model?(promptModelLabels[item.model]||MODEL_LABELS[item.model]||'未登记模型'):'未完成模型调用');
      const stamp=new Date(item.at).toLocaleString('zh-CN',{hour12:false});
      main.append(el('strong','',task+' · '+model),el('small','',`${stamp} · ${kind} · ${(item.ms/1000).toFixed(2)} 秒${item.reason?' · '+item.reason:''}`));
      const status=el('span','ai-pill '+tone,STATUS_LABELS[item.status]||'请求失败');status.title='状态码 '+item.status;
      row.append(dot,main,status);list.append(row);
    }
  }

  /* ---------- 参数配置 ---------- */
  function field(labelText,input){
    const label=el('label','ai-field');
    label.append(el('span','',labelText),input);
    return label;
  }

  function routingModelGroups(){
    const groups=[['本地模型',[{id:'advanced',label:'Qwen3.5-9B'},...customModels.map(model=>({id:model.id,label:model.label}))]]];
    const external=(data?.status?.catalog||[]).filter(item=>item&&item.external);
    if(external.length)groups.push(['外部 API 模型',external.map(item=>({id:item.id,label:item.label+(item.installed===false?' · 未就绪':'')}))]);
    return groups;
  }
  function fillRoutingSelect(select,{empty=false,selected=''}={}){
    select.replaceChildren();
    if(empty)select.add(new Option('关闭专用调度',''));
    for(const [label,items] of routingModelGroups()){
      if(!items.length)continue;
      const group=document.createElement('optgroup');group.label=label;
      for(const item of items)group.append(new Option(item.label,item.id));
      select.append(group);
    }
    if(selected&&![...select.options].some(option=>option.value===selected)){
      const group=document.createElement('optgroup');group.label='已配置';
      group.append(new Option(selected,selected));select.append(group);
    }
    select.value=[...select.options].some(option=>option.value===selected)?selected:(empty?'':'advanced');
  }
  function renderCustomModels(){
    const list=$('aiCustomModelList');list.replaceChildren();
    const primary=$('aiPrimaryTextModel');const selectedPrimary=primary.value||'advanced';
    fillRoutingSelect(primary,{selected:selectedPrimary});
    primary.onchange=()=>markDirty(true);
    for(const id of ['aiSpeedTextModel','aiCodingModel']){
      const select=$(id),value=select.value||'';
      fillRoutingSelect(select,{empty:true,selected:value});
      select.onchange=()=>markDirty(true);
    }
    if(!customModels.length){list.append(el('p','ai-empty','暂无其他本地模型'));return;}
    customModels.forEach((model,index)=>{
      const row=el('div','ai-custom-row');
      const info=el('div','ai-custom-info');
      info.append(el('strong','',model.label),el('small','',`${model.id} · ${model.file}`));
      const remove=el('button','btn small','移除');remove.type='button';
      remove.onclick=()=>{customModels.splice(index,1);markDirty(true);renderCustomModels();};
      row.append(info);if(model.id!=='deepseek-coder-v2')row.append(remove);list.append(row);
    });
  }

  /* ---------- 学生可选模型（勾选式，不再手填逗号串） ---------- */
  function accessModelList(catalog){
    const source=Array.isArray(catalog)&&catalog.length?catalog:[
      {id:'auto',label:'自动调度',installed:true},
      ...Object.entries(MODEL_LABELS).map(([id,label])=>({id,label,installed:true})),
    ];
    const list=[];
    const seen=new Set();
    for(const item of source){
      const id=String(item?.id||'');
      if(!id||seen.has(id))continue;
      seen.add(id);
      list.push(item);
    }
    if(!seen.has('auto'))list.unshift({id:'auto',label:'自动调度',installed:true});
    return list;
  }
  function selectedStudentModels(){
    const picker=$('aiStudentModels');
    if(!picker||!picker.children.length)return null;
    const list=['auto'];
    for(const box of picker.querySelectorAll('input[data-student-model]:checked')){
      const id=box.dataset.studentModel;
      if(id&&id!=='auto'&&!list.includes(id))list.push(id);
    }
    return list;
  }
  function currentAccessSelection(){
    return selectedStudentModels()||[...new Set(['auto',...(data?.config?.access?.studentModels||[])].map(String))];
  }
  function syncStudentModelSummary(){
    const picker=$('aiStudentModels'),summary=$('aiStudentModelsSummary');
    if(!picker||!summary)return;
    const labels=['自动调度'];
    for(const box of picker.querySelectorAll('input[data-student-model]:checked')){
      const id=box.dataset.studentModel;
      if(!id||id==='auto')continue;
      const name=box.dataset.modelLabel||modelLabelOf(id);
      if(!labels.includes(name))labels.push(name);
    }
    summary.textContent=`已选 ${labels.length} 个 · ${labels.join('、')}`;
  }
  function renderStudentModelPicker(selected){
    const picker=$('aiStudentModels');if(!picker)return;
    const wanted=new Set((selected||[]).map(String));wanted.add('auto');
    const list=accessModelList(accessCatalog);
    picker.replaceChildren();
    for(const item of list){
      const id=String(item.id||'');
      const label=id==='auto'?'自动调度':(item.label||modelLabelOf(id));
      const wrap=el('label','ai-model-pick'+(id==='auto'?' is-fixed':''));
      const box=el('input');box.type='checkbox';
      if(id==='auto'){
        box.checked=true;box.disabled=true;box.setAttribute('aria-label','自动调度（始终开放）');
      }else{
        box.dataset.studentModel=id;box.dataset.modelLabel=label;
        box.checked=wanted.has(id);
        box.setAttribute('aria-label',label+(item.installed===false?'（未安装）':''));
      }
      wrap.append(box,el('span','ai-model-pick-name',label));

      if(item.installed===false)wrap.append(el('em','ai-model-pick-tag','未安装'));
      else if(item.external)wrap.append(el('em','ai-model-pick-tag','外部 API'));
      wrap.classList.toggle('is-checked',box.checked);
      picker.append(wrap);
    }
    syncStudentModelSummary();
  }

  /* ---------- 外部 API 服务商配置（后台共享） ---------- */
  function presetById(id){return providerPresets.find(preset=>preset.id===id)||{id:'custom',label:'自定义（OpenAI 兼容）',baseUrl:'',models:[],vision:[]};}
  function parseModelNames(text){return [...new Set(String(text||'').split(/[,，\n\r]+/).map(name=>name.trim()).filter(Boolean))];}
  function fillProviderPresetOptions(){
    const select=$('aiProviderPreset');if(!select||!providerPresets.length)return;
    const previous=select.value;
    select.replaceChildren();
    for(const preset of providerPresets)select.add(new Option(preset.label,preset.id));
    select.value=[...select.options].some(option=>option.value===previous)?previous:'deepseek';
    const apply=()=>{
      const preset=presetById(select.value);
      if($('aiProviderBaseUrl'))$('aiProviderBaseUrl').value=preset.baseUrl||'';
      if($('aiProviderModels'))$('aiProviderModels').value=(preset.models||[]).join(', ');
      providerPresetVision=new Set(preset.vision||[]);
      providerFetchModels=[];const box=$('aiProviderFetchBox');if(box){box.hidden=true;box.replaceChildren();}
    };
    select.onchange=apply;
    if(!previous)apply();
  }
  function syncFetchedModels(){
    const box=$('aiProviderFetchBox'),input=$('aiProviderModels');if(!box||!input)return;
    const names=[...box.querySelectorAll('input[data-fetch-model]:checked')].map(item=>item.dataset.fetchModel);
    input.value=names.join(', ');
  }
  function fetchedVisionSet(){
    const set=new Set();const box=$('aiProviderFetchBox');
    if(box)for(const item of box.querySelectorAll('input[data-fetch-vision]:checked'))set.add(item.dataset.fetchVision);
    return set;
  }
  function renderProviderFetch(){
    const box=$('aiProviderFetchBox');if(!box)return;
    box.replaceChildren();box.hidden=!providerFetchModels.length;
    if(!providerFetchModels.length)return;
    const head=el('div','ai-provider-fetch-head');
    head.append(el('strong','',`服务商返回 ${providerFetchModels.length} 个模型（最多显示 80 个，其余可手动填写）`));
    const clear=el('button','btn small','清空选择');clear.type='button';
    clear.onclick=()=>{for(const input of box.querySelectorAll('input[data-fetch-model],input[data-fetch-vision]'))input.checked=false;syncFetchedModels();};
    head.append(clear);box.append(head);
    const grid=el('div','ai-provider-fetch-grid');
    const presetVision=providerPresetVision;
    for(const name of providerFetchModels.slice(0,80)){
      const row=el('div','ai-provider-fetch-row');
      const pick=el('label','ai-provider-fetch-pick');
      const check=el('input');check.type='checkbox';check.dataset.fetchModel=name;
      const vision=el('input');vision.type='checkbox';vision.dataset.fetchVision=name;vision.checked=presetVision.has(name);
      check.onchange=()=>{if(!check.checked)vision.checked=false;syncFetchedModels();};
      vision.onchange=()=>{if(vision.checked&&!check.checked)check.checked=true;syncFetchedModels();};
      pick.append(check,el('span','',name));
      const visionLabel=el('label','ai-provider-fetch-vision');visionLabel.append(vision,el('span','','图片'));
      row.append(pick,visionLabel);grid.append(row);
    }
    box.append(grid);syncFetchedModels();
  }
  function renderProviders(){
    const host=$('aiProviderList');if(!host)return;
    host.replaceChildren();
    if(!providers.length){host.append(el('p','ai-empty','尚未配置外部 API 服务商。可在下方添加 DeepSeek、通义千问、Kimi、智谱、OpenAI、硅基流动等兼容服务。'));return;}
    providers.forEach((provider,index)=>{
      const card=el('article','ai-provider-card');
      const head=el('div','ai-provider-head');
      const title=el('div','ai-provider-title');
      title.append(el('strong','',provider.label||'外部 API'),el('small','',presetById(provider.preset).label+(provider.id?' · '+provider.id:'')));
      const actions=el('div','ai-provider-actions');
      const enabledLabel=el('label','ai-check-inline');
      const enabledBox=el('input');enabledBox.type='checkbox';enabledBox.checked=provider.enabled!==false;
      enabledBox.onchange=()=>{provider.enabled=enabledBox.checked;markDirty(true);};
      enabledLabel.append(enabledBox,el('span','','启用'));
      const remove=el('button','btn small','删除服务商');remove.type='button';
      remove.onclick=()=>{providers.splice(index,1);markDirty(true);renderProviders();};
      actions.append(enabledLabel,remove);head.append(title,actions);card.append(head);

      const grid=el('div','ai-config-grid');
      const labelInput=el('input','filter-input');labelInput.value=provider.label||'';labelInput.maxLength=40;labelInput.autocomplete='off';
      labelInput.oninput=()=>{provider.label=labelInput.value;markDirty(true);};
      grid.append(field('显示名称',labelInput));
      const baseInput=el('input','filter-input');baseInput.value=provider.baseUrl||'';baseInput.maxLength=220;baseInput.autocomplete='off';
      baseInput.oninput=()=>{provider.baseUrl=baseInput.value;markDirty(true);};
      grid.append(field('API 地址（Base URL）',baseInput));
      const keyInput=el('input','filter-input');keyInput.type='password';keyInput.maxLength=300;keyInput.autocomplete='off';
      keyInput.value=provider.apiKey||'';
      keyInput.placeholder=provider.hasKey&&!provider.clearKey?`已配置（${provider.keyHint||'已保存'}），留空保持不变`:'请输入 API Key';
      keyInput.oninput=()=>{provider.apiKey=keyInput.value;if(keyInput.value.trim())provider.clearKey=false;markDirty(true);};
      grid.append(field('API Key',keyInput));
      const modelInput=el('input','filter-input');modelInput.value=(provider.models||[]).map(model=>model.name).join(', ');modelInput.autocomplete='off';
      const visionInput=el('input','filter-input');visionInput.value=(provider.models||[]).filter(model=>model.vision).map(model=>model.name).join(', ');visionInput.autocomplete='off';
      const syncModels=()=>{
        const names=parseModelNames(modelInput.value);
        const vision=new Set(parseModelNames(visionInput.value));
        provider.models=names.map(name=>({name,label:name,vision:vision.has(name)}));
        markDirty(true);
      };
      modelInput.oninput=syncModels;visionInput.oninput=syncModels;
      grid.append(field('模型标识（逗号分隔）',modelInput),field('支持图片输入的模型（逗号分隔）',visionInput));
      card.append(grid);

      const keyRow=el('div','ai-provider-keyline');
      const keyState=el('small','',provider.hasKey&&!provider.clearKey?`密钥已加密保存（${provider.keyHint||'已保存'}）`:'尚未配置密钥');
      const clear=el('button','btn small','清除已保存的密钥');clear.type='button';
      clear.hidden=!(provider.hasKey&&!provider.clearKey);
      clear.onclick=()=>{provider.clearKey=true;provider.apiKey='';provider.hasKey=false;keyInput.value='';keyInput.placeholder='请输入新的 API Key';keyState.textContent='保存后将清除已保存的密钥';clear.hidden=true;markDirty(true);};
      keyRow.append(keyState,clear);card.append(keyRow);

      const testRow=el('div','ai-provider-testline');
      const testBtn=el('button','btn small','测试连接');testBtn.type='button';
      const status=el('small','ai-provider-test'+(provider.testTone?' is-'+provider.testTone:''),provider.testStatus||'');
      testBtn.onclick=async()=>{
        const first=(provider.models||[])[0];
        if(!first){status.textContent='请先填写至少一个模型';status.className='ai-provider-test is-bad';return;}
        if(provider.clearKey&&!String(provider.apiKey||'').trim()){status.textContent='请先填写新的 API Key';status.className='ai-provider-test is-bad';return;}
        testBtn.disabled=true;status.textContent='正在测试连接…';status.className='ai-provider-test';
        try{
          const payload={action:'test',providerId:provider.id,preset:provider.preset,baseUrl:baseInput.value.trim(),model:first.name};
          if(String(provider.apiKey||'').trim())payload.apiKey=provider.apiKey.trim();
          const result=await aiProviderAction(payload);
          provider.testStatus=`连接成功 · ${result.model||first.name} · ${result.ms}ms`;provider.testTone='ok';
        }catch(error){
          provider.testStatus='测试失败：'+error.message;provider.testTone='bad';
        }
        status.textContent=provider.testStatus;status.className='ai-provider-test'+(provider.testTone?' is-'+provider.testTone:'');
        testBtn.disabled=false;
      };
      testRow.append(testBtn,status);card.append(testRow);
      host.append(card);
    });
  }
  function providersForSave(){
    return providers.map(provider=>{
      const out={id:provider.id,preset:provider.preset,label:String(provider.label||'').trim(),baseUrl:String(provider.baseUrl||'').trim(),enabled:provider.enabled!==false,models:(provider.models||[]).map(model=>({name:model.name,label:model.label||model.name,vision:!!model.vision}))};
      if(typeof provider.apiKey==='string'&&provider.apiKey.trim())out.apiKey=provider.apiKey.trim();
      if(provider.clearKey===true)out.clearKey=true;
      return out;
    });
  }

  function fillConfig(config){
    const target=$('aiConfigFields');target.replaceChildren();
    const strategy=el('select','filter-input');strategy.name='strategy';
    for(const [value,label] of [['balanced','智能平衡 · 驻留复用'],['quality','质量优先 · 高级文本'],['fast','响应优先 · 快速文本']])strategy.add(new Option(label,value));
    strategy.value=config.strategy||'balanced';
    target.append(field('调度策略',strategy));
    const thinking=el('select','filter-input');thinking.name='thinking';for(const [value,label] of [['auto','自动'],['off','关闭'],['low','低'],['medium','中'],['high','高']])thinking.add(new Option(label,value));thinking.value=config.thinking||'auto';target.append(field('默认思考强度',thinking));

    const warm=el('select','filter-input');warm.name='warm';
    warm.add(new Option('启动自动预热','true'));warm.add(new Option('按需加载','false'));
    warm.value=String(config.warm??true);
    target.append(field('启动策略',warm));
    const kv=el('select','filter-input');kv.name='textKV';
    kv.add(new Option('自动 · 默认精度','auto'));kv.add(new Option('Q8 · 降低文本显存占用','q8_0'));
    kv.value=config.textKV||'auto';target.append(field('文本模型 KV 缓存',kv));

    for(const [key,label] of Object.entries(FIELDS)){
      const input=el('input','filter-input');input.type='number';input.name=key;
      const [min,max]=(data?.ranges?.[key])||[0,key==='temperature'?1:999999];
      input.min=String(min);input.max=String(max);input.step=key==='temperature'?'.05':'1';
      input.value=config[key]??min;
      target.append(field(label,input));
    }
    for(const input of target.querySelectorAll('input,select')){
      input.oninput=()=>markDirty(true);
      input.onchange=()=>markDirty(true);
    }
    const searchTarget=$('aiSearchFields');searchTarget.replaceChildren();
    for(const [key,label] of Object.entries(SEARCH_FIELDS)){
      const input=el('input','filter-input');input.type='number';input.name=key;
      const [min,max]=(data?.ranges?.[key])||[0,999];
      input.min=String(min);input.max=String(max);input.step='1';
      input.value=config[key]??min;
      input.oninput=()=>markDirty(true);input.onchange=()=>markDirty(true);
      searchTarget.append(field(label,input));
    }
    $('aiSearchMedia').checked=config.searchMedia!==false;
    $('aiSearchVerify').checked=config.searchVerify!==false;
    $('aiSearchHint').value=config.searchHint||'';

    $('aiSystemPrompt').value=config.systemPrompt||'';
    const access=config.access||{studentModels:['auto','advanced'],allowUserKeys:true,fiveHourRequests:40,fiveHourTokens:60000,weeklyRequests:300,weeklyTokens:450000};
    $('aiAllowDeep').checked=access.allowDeep!==false;
    $('aiAllowSearch').checked=access.allowSearch===true;
    $('aiAllowWeb').checked=access.allowWeb===true;
    $('aiAllowWeb').disabled=!$('aiAllowSearch').checked;
    $('aiAllowTrace').checked=access.allowTrace===true;
    if($('aiAllowUserKeys'))$('aiAllowUserKeys').checked=access.allowUserKeys!==false;
    providers=(config.externalProviders||[]).map(provider=>({...provider,models:(provider.models||[]).map(model=>({...model})),apiKey:'',clearKey:false,testStatus:'',testTone:''}));
    if(Array.isArray(data?.presets)&&data.presets.length&&!providerPresets.length){providerPresets=data.presets;fillProviderPresetOptions();}
    renderProviders();
    renderStudentModelPicker(access.studentModels||['auto']);
    for(const [key,value] of Object.entries({fiveHourRequests:40,fiveHourTokens:60000,weeklyRequests:300,weeklyTokens:450000})) $('ai'+key[0].toUpperCase()+key.slice(1)).value=access[key]??value;
    customModels=[...(config.customModels||[])].map(model=>({...model}));
    const contexts=$('aiModelContexts');contexts.replaceChildren();
    for(const model of [{id:'advanced',label:'Qwen3.5-9B'},...customModels]){
      const select=el('select','filter-input');select.dataset.contextModel=model.id;select.add(new Option('继承全局',''));
      for(const size of [4096,6144,8192,12288,16384])select.add(new Option(size/1024+'K Token',String(size)));
      select.value=config.modelContexts?.[model.id]??'';select.onchange=()=>markDirty(true);contexts.append(field(model.label,select));
    }
    renderCustomModels();
    $('aiPrimaryTextModel').value=config.primaryTextModel||'advanced';
    $('aiSpeedTextModel').value=config.speedTextModel||'';
    $('aiCodingModel').value=config.codingModel||'';
    for(const box of document.querySelectorAll('[data-ai-code-task]')){box.checked=(config.codingTasks||[]).includes(box.dataset.aiCodeTask);box.onchange=()=>markDirty(true);}
  }

  for(const id of ['aiSystemPrompt','aiSearchHint','aiFiveHourRequests','aiFiveHourTokens','aiWeeklyRequests','aiWeeklyTokens']){
    const input=$(id);
    input.oninput=()=>markDirty(true);
  }
  for(const id of ['aiSearchMedia','aiSearchVerify'])$(id).onchange=()=>markDirty(true);
  $('aiStudentModels').addEventListener('change',event=>{
    const input=event.target.closest('input[data-student-model]');
    if(!input)return;
    const checked=$('aiStudentModels').querySelectorAll('input[data-student-model]:checked');
    if(checked.length>23){
      input.checked=false;
      notice('学生可选模型最多 24 个（含自动调度）','bad');
      return;
    }
    input.closest('.ai-model-pick')?.classList.toggle('is-checked',input.checked);
    syncStudentModelSummary();
    markDirty(true);
  });
  $('aiModelAdd').onclick=()=>{
    const id=$('aiModelId').value.trim().toLowerCase(),label=$('aiModelLabel').value.trim(),file=$('aiModelFile').value.trim();
    if(!/^[a-z][a-z0-9-]{1,23}$/.test(id)){notice('模型标识需以小写字母开头，仅含小写字母、数字或连字符（2～24 位）','bad');return;}
    if(customModels.some(model=>model.id===id)){notice('模型标识已存在','bad');return;}
    if(!label||!file){notice('请填写显示名称与模型文件名','bad');return;}
    customModels.push({id,label,file});
    $('aiModelId').value=$('aiModelLabel').value=$('aiModelFile').value='';
    markDirty(true);renderCustomModels();
  };
  $('aiDefaults').onclick=()=>{
    if(!data)return;
    fillConfig({...data.defaults,externalProviders:(data.config?.externalProviders||[]),access:{...(data.defaults.access||{}),allowUserKeys:data.config?.access?.allowUserKeys!==false}});
    markDirty(true);
  };
  function saveConfig(){
    if(!data||busy)return;
    const config={};
    for(const input of [...$('aiConfigFields').querySelectorAll('[name]'),...$('aiSearchFields').querySelectorAll('[name]')]){
      if(input.name==='strategy'||input.name==='textKV'||input.name==='thinking')config[input.name]=input.value;
      else if(input.name==='warm')config[input.name]=input.value==='true';
      else{
        if(!input.checkValidity()){input.reportValidity();return;}
        config[input.name]=Number(input.value);
      }
    }
    for(const id of ['aiFiveHourRequests','aiFiveHourTokens','aiWeeklyRequests','aiWeeklyTokens']){
      const input=$(id);
      if(!input.checkValidity()){input.reportValidity();return;}
    }
    config.systemPrompt=($('aiSystemPrompt').value||'').trim();
    config.searchMedia=$('aiSearchMedia').checked;
    config.searchVerify=$('aiSearchVerify').checked;
    config.searchHint=($('aiSearchHint').value||'').trim();
    config.customModels=customModels.map(model=>({...model}));
    config.modelContexts=Object.fromEntries([...$('aiModelContexts').querySelectorAll('select')].filter(s=>s.value&&['advanced',...config.customModels.map(model=>model.id)].includes(s.dataset.contextModel)).map(s=>[s.dataset.contextModel,Number(s.value)]));
    config.primaryTextModel=$('aiPrimaryTextModel').value||'advanced';
    config.speedTextModel=$('aiSpeedTextModel').value;
    config.codingModel=$('aiCodingModel').value;
    config.codingTasks=[...document.querySelectorAll('[data-ai-code-task]:checked')].map(box=>box.dataset.aiCodeTask);
    const pickedModels=selectedStudentModels();
    config.access={
      studentModels:pickedModels&&pickedModels.length?pickedModels:['auto'],
      allowDeep:$('aiAllowDeep').checked,
      allowSearch:$('aiAllowSearch').checked,
      allowWeb:$('aiAllowSearch').checked&&$('aiAllowWeb').checked,
      allowTrace:$('aiAllowTrace').checked,
      allowUserKeys:$('aiAllowUserKeys')?$('aiAllowUserKeys').checked:true,
      fiveHourRequests:Number($('aiFiveHourRequests').value||0),
      fiveHourTokens:Number($('aiFiveHourTokens').value||0),
      weeklyRequests:Number($('aiWeeklyRequests').value||0),
      weeklyTokens:Number($('aiWeeklyTokens').value||0),
    };
    config.externalProviders=providersForSave();
    config.promptOverrides={...(data.config?.promptOverrides||{})};
    config.promptHistory=Array.isArray(data.config?.promptHistory)?data.config.promptHistory:[];
    act({action:'save',config},'配置已保存，空闲模型已释放，下一次调用使用新参数。');
  }
  $('aiSave').onclick=saveConfig;
  $('aiSaveProviders').onclick=saveConfig;
  for(const id of ['aiAllowDeep','aiAllowSearch','aiAllowWeb','aiAllowTrace'])$(id).onchange=()=>{
    $('aiAllowWeb').disabled=!$('aiAllowSearch').checked;
    markDirty(true);
  };
  if($('aiAllowUserKeys'))$('aiAllowUserKeys').onchange=()=>markDirty(true);
  $('aiProviderFetch').onclick=async()=>{
    const preset=$('aiProviderPreset').value;
    const baseUrl=$('aiProviderBaseUrl').value.trim();
    const apiKey=$('aiProviderKey').value.trim();
    if(!apiKey){notice('请先填写 API Key，再获取模型列表','bad');return;}
    const button=$('aiProviderFetch');button.disabled=true;notice('');
    try{
      const result=await aiProviderAction({action:'models',preset,baseUrl,apiKey});
      providerFetchModels=Array.isArray(result.models)?result.models:[];
      renderProviderFetch();
      notice(`已获取 ${providerFetchModels.length} 个模型，请勾选要添加的模型`,'ok');
    }catch(error){
      notice('获取模型列表失败：'+error.message,'bad');
    }finally{button.disabled=false;}
  };
  $('aiProviderAdd').onclick=()=>{
    const preset=$('aiProviderPreset').value;
    const label=$('aiProviderLabel').value.trim()||presetById(preset).label;
    const baseUrl=$('aiProviderBaseUrl').value.trim();
    const apiKey=$('aiProviderKey').value.trim();
    if(!baseUrl){notice('请填写 API 地址（Base URL）','bad');return;}
    if(!apiKey){notice('请填写 API Key','bad');return;}
    const names=parseModelNames($('aiProviderModels').value);
    if(!names.length){notice('请填写或从服务商获取至少一个模型标识','bad');return;}
    const vision=new Set(fetchedVisionSet());
    for(const name of names)if(providerPresetVision.has(name))vision.add(name);
    const id='p-'+Math.random().toString(36).slice(2,8);
    providers.push({id,preset,label,baseUrl,apiKey,hasKey:false,keyHint:'',enabled:true,models:names.map(name=>({name,label:name,vision:vision.has(name)})),clearKey:false,testStatus:'',testTone:''});
    $('aiProviderLabel').value='';$('aiProviderKey').value='';$('aiProviderModels').value='';
    providerFetchModels=[];const box=$('aiProviderFetchBox');if(box){box.hidden=true;box.replaceChildren();}
    markDirty(true);renderProviders();
    notice('已添加到列表，请点击「保存外部 API 配置」使其生效','ok');
  };

  /* ---------- 提示词工作台 ---------- */
  async function loadPrompts(force=false){
    if(promptLoaded&&!force){renderPromptHistory();return;}
    if(!force&&!prompts.length)setPromptStatus('正在读取提示词任务…');
    try{
      const res=await aiPrompts({action:'list'});
      prompts=res.prompts||[];
      const select=$('aiPromptTask');
      const previous=select.value||currentPromptTask;
      select.replaceChildren();
      for(const [group,label] of Object.entries(GROUP_LABELS)){
        const items=prompts.filter(item=>item.group===group);
        if(!items.length)continue;
        const og=document.createElement('optgroup');og.label=label;
        for(const item of items)og.append(new Option(item.label+(item.override?' · 已覆盖':''),item.task));
        select.append(og);
      }
      if(previous&&prompts.some(item=>item.task===previous))select.value=previous;
      promptLoaded=true;
      renderPrompt();
    }catch(error){
      setPromptStatus('读取提示词任务失败：'+error.message,'bad');
      syncPromptButtons();
    }
  }

  function resetPromptPreview(){
    const box=$('aiPromptPreviewBox');box.hidden=true;box.textContent='';
    $('aiPromptPreviewEmpty').hidden=false;
    $('aiPromptTokens').hidden=true;$('aiPromptCopy').hidden=true;
    const answer=$('aiPromptAnswer');answer.hidden=true;answer.textContent='';answer.classList.remove('tutor-rich');promptAnswerRaw='';
    $('aiPromptAnswerEmpty').hidden=false;$('aiPromptModel').hidden=true;$('aiPromptAnswerCopy').hidden=true;
  }

  function updatePromptCount(){
    const length=($('aiPromptText').value||'').length;
    $('aiPromptCount').textContent=`${length} / 1200`;
  }

  function renderPrompt(){
    const item=currentPrompt();
    if(!item){syncPromptButtons();return;}
    currentPromptTask=item.task;
    const text=$('aiPromptText');
    text.value=item.override||'';
    text.placeholder=item.editable?'留空表示使用默认指令；在此输入可直接覆盖该任务的默认指令。':'该任务由服务端固定拼装，不支持覆盖。';
    const defaultBox=$('aiPromptDefaultBox');
    defaultBox.hidden=!item.default;
    $('aiPromptDefault').textContent=item.default||'';
    defaultBox.open=false;
    const badges=$('aiPromptBadges');badges.replaceChildren();
    badges.append(el('span','ai-chip',GROUP_LABELS[item.group]||item.group||'任务'));
    if(!item.editable)badges.append(el('span','ai-chip ai-chip--muted','不支持覆盖'));
    else if(item.override)badges.append(el('span','ai-chip ai-chip--warn','已覆盖默认'));
    else badges.append(el('span','ai-chip ai-chip--ok','使用默认指令'));
    resetPromptPreview();
    updatePromptCount();
    setPromptStatus(item.editable?(item.override?'当前使用自定义指令；清空后保存即恢复默认。':'当前使用默认指令；修改后保存即可覆盖。'):'该任务由服务端固定拼装，不支持覆盖。');
    renderPromptHistory();
    syncPromptButtons();
  }

  function renderPromptHistory(){
    const list=$('aiPromptHistory');if(!list)return;list.replaceChildren();
    const history=Array.isArray(data?.config?.promptHistory)?data.config.promptHistory:[];
    if(!history.length){list.append(el('p','ai-empty','暂无历史版本；保存覆盖或还原后会自动留档。'));return;}
    for(const entry of history){
      const row=el('div','ai-history-row');
      const main=el('div','ai-history-main');
      const tasks=Object.keys(entry.overrides||{});
      const label=tasks.length?tasks.map(task=>promptLabel(task)).join('、'):'（无覆盖）';
      main.append(el('strong','',new Date(entry.at).toLocaleString()),el('small','',`覆盖 ${tasks.length} 项：${label}`));
      const restore=el('button','btn small','还原到此版本');restore.type='button';restore.disabled=busy||testing;
      restore.onclick=()=>saveOverrides({...(entry.overrides||{})},'已还原到历史版本');
      row.append(main,restore);list.append(row);
    }
  }

  async function saveOverrides(overrides,okText){
    if(busy||testing||!data)return;
    busy=true;syncPromptButtons();
    try{
      const next=await aiManagement({action:'save',config:{...data.config,promptOverrides:overrides}});
      data=next;markDirty(false);lastConfig='';render(next);promptLoaded=false;
      await loadPrompts(true);
      setPromptStatus(okText||'已保存并记入历史版本','ok');
      notice(okText||'提示词已保存','ok');
    }catch(error){
      setPromptStatus(error.message,'bad');
      notice(error.message,'bad');
    }finally{busy=false;syncPromptButtons();}
  }

  $('aiPromptTask').onchange=()=>renderPrompt();
  $('aiPromptText').oninput=()=>updatePromptCount();
  $('aiPromptStrength').onchange=()=>syncPromptParamHints();
  $('aiPromptSave').onclick=()=>{
    const item=currentPrompt();if(!item||!data)return;
    const text=($('aiPromptText').value||'').trim();
    const overrides={...(data.config?.promptOverrides||{})};
    if(text)overrides[item.task]=text;else delete overrides[item.task];
    saveOverrides(overrides);
  };
  $('aiPromptReset').onclick=()=>{
    const item=currentPrompt();if(!item||!data)return;
    const overrides={...(data.config?.promptOverrides||{})};
    delete overrides[item.task];
    $('aiPromptText').value='';
    updatePromptCount();
    saveOverrides(overrides,'已恢复默认指令');
  };
  $('aiPromptPreview').onclick=async()=>{
    const item=currentPrompt();if(!item)return;
    const material=($('aiPromptMaterial').value||'').trim();
    let params;
    try{params=readPromptParams();}catch(error){setPromptStatus(error.message,'bad');return;}
    setPromptStatus('正在渲染预览…');
    try{
      const res=await aiPrompts({action:'preview',task:item.task,material:material||undefined,override:($('aiPromptText').value||'').trim()||undefined,strength:params.strength});
      const strength=PROMPT_STRENGTHS[params.strength]||PROMPT_STRENGTHS.standard;
      const box=$('aiPromptPreviewBox');
      box.hidden=false;box.textContent=res.prompt||'';
      $('aiPromptPreviewEmpty').hidden=true;
      const tokens=$('aiPromptTokens');tokens.hidden=false;tokens.textContent=`≈ ${res.tokens} Token · ${res.kind==='coder'?'代码模型':'通用模型'} · 强度 ${strength.label}`;
      $('aiPromptCopy').hidden=false;
      setPromptStatus(`已生成渲染预览（回答强度：${strength.label}），可核对最终提示词与 Token 估算。`);
    }catch(error){setPromptStatus(error.message,'bad');}
  };
  $('aiPromptTest').onclick=async()=>{
    const item=currentPrompt();if(!item)return;
    let params;
    try{params=readPromptParams();}catch(error){setPromptStatus(error.message,'bad');return;}
    testing=true;syncPromptButtons();
    const strength=PROMPT_STRENGTHS[params.strength]||PROMPT_STRENGTHS.standard;
    setPromptStatus(`正在本地试跑模型（强度：${strength.label}${params.model?' · 模型：'+modelLabelOf(params.model):''}）…`);
    try{
      const material=($('aiPromptMaterial').value||'').trim();
      const res=await aiPrompts({action:'test',task:item.task,material:material||undefined,override:($('aiPromptText').value||'').trim()||undefined,...params});
      if(res.prompt){
        const box=$('aiPromptPreviewBox');
        box.hidden=false;box.textContent=res.prompt;
        $('aiPromptPreviewEmpty').hidden=true;
        const tokens=$('aiPromptTokens');tokens.hidden=false;tokens.textContent=`≈ ${res.tokens} Token · ${res.kind==='coder'?'代码模型':'通用模型'} · 强度 ${strength.label}`;
        $('aiPromptCopy').hidden=false;
      }
      const answer=$('aiPromptAnswer');
      const raw=String(res.answer||'（模型返回为空）');
      promptAnswerRaw=raw;
      answer.hidden=false;answer.classList.remove('tutor-rich');answer.textContent=raw;
      try{
        const html=await renderTutorMarkdown(raw);
        if($('aiPromptAnswer')===answer){answer.innerHTML=html;answer.classList.add('tutor-rich');}
      }catch(error){console.warn('AI markdown render failed',error);}
      $('aiPromptAnswerEmpty').hidden=true;
      const model=$('aiPromptModel');
      model.hidden=false;model.textContent=res.model?modelLabelOf(res.model):'本地模型';
      $('aiPromptAnswerCopy').hidden=false;
      const detail=[`模型 ${res.model?modelLabelOf(res.model):'-'}`,`强度 ${strength.label}`,`最大 Token ${res.maxTokens||params.maxTokens||strength.maxTokens}`];
      if(Number.isFinite(res.temperature))detail.push(`温度 ${res.temperature}`);
      setPromptStatus('试跑完成 · '+detail.join(' · '),'ok');
    }catch(error){setPromptStatus(error.message,'bad');}
    finally{testing=false;syncPromptButtons();}
  };

  async function copyText(text,button){
    try{await navigator.clipboard.writeText(text);}
    catch{
      const field=document.createElement('textarea');
      field.value=text;field.style.position='fixed';field.style.opacity='0';
      document.body.append(field);field.select();
      try{document.execCommand('copy');}catch{/* 忽略 */ }
      field.remove();
    }
    const old=button.textContent;
    button.textContent='已复制';
    setTimeout(()=>{if(button.textContent==='已复制')button.textContent=old;},1500);
  }
  $('aiPromptCopy').onclick=()=>copyText($('aiPromptPreviewBox').textContent||'',$('aiPromptCopy'));
  $('aiPromptAnswerCopy').onclick=()=>copyText(promptAnswerRaw||$('aiPromptAnswer').textContent||'',$('aiPromptAnswerCopy'));

  /* ---------- 用量 ---------- */
  async function loadUsage(){
    const target=$('aiUsage');
    target.replaceChildren(el('p','ai-empty','正在读取调用与评测看板…'));
    try{renderUsage(await adminAIDashboard());}
    catch(error){
      try{renderUsage(await adminAIUsage());}
      catch{target.replaceChildren(el('p','ai-empty is-bad','读取失败：'+error.message));}
    }
  }
  function subhead(title,detail){
    const head=el('div','ai-subhead');
    head.append(el('h4','',title));
    if(detail)head.append(el('small','',detail));
    return head;
  }

  function renderUsage(usage){
    const target=$('aiUsage');target.replaceChildren();
    const board=usage.usage||null;
    const data=board||usage;
    const today=data.today||{};
    const days=Array.isArray(data.days)?data.days:[];
    const rules=data.rules||{};
    const topUsers=Array.isArray(today.topUsers)?today.topUsers:[];
    const weekRequests=days.reduce((sum,day)=>sum+Number(day.requests||0),0);
    const rangeDays=Number(board?.rangeDays)||days.length||7;
    const activity=usage.activity||{samples:0,success:0,failed:0,cancelled:0,successRate:null,avgMs:null,p95Ms:null,slow:0,models:[],failures:[],recent:[]};
    const evaluation=usage.evaluation||{models:[],aux:{}};
    const totals=board?.totals||{requests:weekRequests,days:days.length};

    const metrics=el('div','ai-metrics');
    const metricItems=[
      ['今日调用',fmt(today.requests||0),'次'],
      ['今日 Token',fmt(today.tokens||0),''],
      ['今日活跃用户',topUsers.length||0,'人'],
      [board?`近 ${rangeDays} 日调用`:'近 7 日调用',fmt(totals.requests),'次'],
      ['请求成功率',activity.successRate==null?'—':activity.successRate+'%',activity.samples?`${activity.success}/${activity.samples} 次`:'暂无样本'],
      ['平均响应',activity.avgMs==null?'—':(activity.avgMs/1000).toFixed(1)+' s',activity.samples?`P95 ${((activity.p95Ms||0)/1000).toFixed(1)} s`:''],
    ];
    for(const [label,value,unit] of metricItems){
      const card=el('div','ai-metric');
      const valueRow=el('strong','',value);
      if(unit)valueRow.append(el('small','',unit));
      card.append(el('span','',label),valueRow);
      metrics.append(card);
    }
    target.append(metrics);

    const warningList=Array.isArray(usage.warnings)?usage.warnings:[];
    if(warningList.length){
      const alertBox=el('div','ai-alert-list');alertBox.setAttribute('role','status');
      for(const item of warningList){
        const row=el('div','ai-alert '+(item.level==='bad'?'is-bad':'is-warn'));
        row.append(el('strong','',item.title||'预警'),el('span','',item.detail||''));
        alertBox.append(row);
      }
      target.append(alertBox);
    }else if(activity.samples){
      const alertBox=el('div','ai-alert-list');
      alertBox.append(el('div','ai-alert is-ok','运行正常 · 未触发失败率、慢请求或配额预警'));
      target.append(alertBox);
    }

    const quota=el('div','ai-quota');
    quota.append(el('span','ai-chip',`5 小时 ${fmt(rules.fiveHourRequests)} 次 · ${fmt(rules.fiveHourTokens)} Token`),el('span','ai-chip',`每周 ${fmt(rules.weeklyRequests)} 次 · ${fmt(rules.weeklyTokens)} Token`));
    quota.append(el('span','ai-chip','可选模型 '+(Array.isArray(rules.studentModels)&&rules.studentModels.length?rules.studentModels.map(id=>modelLabelOf(id)).join(' / '):'仅自动调度')));
    quota.append(el('span','ai-chip ai-chip--muted','管理员不受配额限制'));
    if(usage.quota?.alerts?.length)quota.append(el('span','ai-chip ai-chip--warn',`配额预警 ${usage.quota.total} 人`));
    target.append(quota);

    const grid=el('div','ai-usage-grid');

    /* 调用趋势 + 每日明细 + 调用质量 */
    const trendCard=el('section','ai-subcard');
    trendCard.append(subhead('调用趋势与质量',`最近 ${rangeDays} 天 · 每日调用次数${activity.slow?` · 慢请求 ${activity.slow} 次（≥${Math.round((activity.slowThresholdMs||15000)/1000)} 秒）`:''}`));
    const trendDays=(board?.days||days.slice().reverse()).map(day=>({date:day.date,requests:Number(day.requests)||0,tokens:Number(day.tokens)||0,usersCount:Number(day.usersCount)||0,percent:Number.isFinite(Number(day.percent))?Number(day.percent):null}));
    if(trendDays.length){
      const maxReq=Math.max(...trendDays.map(day=>day.requests),1);
      const chart=el('ol','ai-trend');chart.setAttribute('aria-label','每日调用次数趋势');
      for(const day of trendDays){
        const item=el('li','ai-trend-col');
        const pct=day.percent!=null?day.percent:Math.round(day.requests/maxReq*100);
        const height=day.requests?Math.max(4,pct):2;
        item.title=`${day.date}：${fmt(day.requests)} 次 · ${fmt(day.tokens)} Token`;
        item.setAttribute('aria-label',item.title);
        const bar=el('div','ai-trend-bar');const fill=el('i');
        fill.style.height=height+'%';
        if(!day.requests)fill.classList.add('is-empty');
        bar.append(fill);item.append(bar);
        const label=String(day.date||'').slice(5);
        item.append(el('span','ai-trend-date',label));
        chart.append(item);
      }
      trendCard.append(chart);
      const details=el('details','ai-trend-details');
      const summary=el('summary','','查看每日明细表');
      const wrap=el('div','ai-table-wrap');
      const table=el('table','data-table');
      const thead=el('thead'),headRow=el('tr');
      for(const title of ['日期','调用','Token','活跃用户']){const th=el('th','',title);th.scope='col';headRow.append(th);}
      thead.append(headRow);
      const tbody=el('tbody');
      for(const day of [...trendDays].reverse()){
        const tr=el('tr');
        for(const value of [day.date,fmt(day.requests),fmt(day.tokens),fmt(day.usersCount||0)])tr.append(el('td','',value));
        tbody.append(tr);
      }
      table.append(thead,tbody);wrap.append(table);details.append(summary,wrap);
      trendCard.append(details);
    }else trendCard.append(el('p','ai-empty','近期暂无调用记录'));

    const quality=el('div','ai-quality');
    for(const [label,value,tone] of [['成功',activity.success||0,'is-ok'],['取消/限流',activity.cancelled||0,'is-warn'],['失败',activity.failed||0,activity.failed?'is-bad':'is-ok'],['慢请求',activity.slow||0,activity.slow?'is-warn':'is-ok']]){
      const chip=el('span','ai-pill '+(tone||''));
      chip.append(el('strong','',fmt(value)),' '+label);
      quality.append(chip);
    }
    trendCard.append(quality);
    if(Array.isArray(activity.models)&&activity.models.length){
      const wrap=el('div','ai-table-wrap ai-dash-table');
      const table=el('table','data-table');
      const thead=el('thead'),headRow=el('tr');
      for(const title of ['模型','调用','成功率','平均响应','慢请求']){const th=el('th','',title);th.scope='col';headRow.append(th);}
      thead.append(headRow);
      const tbody=el('tbody');
      for(const row of activity.models){
        const tr=el('tr');
        tr.append(el('td','',row.label||modelLabelOf(row.model)),el('td','',fmt(row.calls)),el('td','',row.successRate==null?'—':row.successRate+'%'),el('td','',row.avgMs==null?'—':(row.avgMs/1000).toFixed(1)+' s'),el('td','',fmt(row.slow||0)));
        tbody.append(tr);
      }
      table.append(thead,tbody);wrap.append(table);trendCard.append(wrap);
    }
    if(Array.isArray(activity.failures)&&activity.failures.length){
      const failBox=el('div','ai-fail-list');
      failBox.append(el('small','ai-fail-title','最近失败请求（可稍后重试）'));
      for(const item of activity.failures.slice(0,5)){
        const row=el('div','ai-fail-row');
        const when=new Date(item.at).toLocaleString('zh-CN',{hour12:false});
        row.append(el('strong','',taskLabel(item.task||item.kind)),el('small','',`${when} · ${item.modelLabel||modelLabelOf(item.model)} · ${STATUS_LABELS[item.status]||'状态 '+item.status}${item.reason?' · '+item.reason:''}`));
        failBox.append(row);
      }
      trendCard.append(failBox);
    }
    grid.append(trendCard);

    /* 今日用户用量 */
    const userCard=el('section','ai-subcard');
    userCard.append(subhead('今日用户用量','按调用次数排序'));
    if(topUsers.length){
      const list=el('div','ai-rank-list');
      const max=Math.max(...topUsers.map(user=>Number(user.requests||0)),1);
      topUsers.forEach((user,index)=>{
        const row=el('div','ai-rank-row');
        const rank=el('span','ai-rank-no',String(index+1));
        const main=el('div','ai-rank-main');
        main.append(el('strong','',user.name||user.id||'未知用户'));
        const bar=el('div','ai-rank-bar');const fill=el('i');
        fill.style.width=Math.max(4,Math.round(Number(user.requests||0)/max*100))+'%';
        bar.append(fill);main.append(bar);
        const value=el('span','ai-rank-val');
        value.append(el('b','',fmt(user.requests)),` 次 · ${fmt(user.tokens)} Token`);
        row.append(rank,main,value);list.append(row);
      });
      userCard.append(list);
    }else userCard.append(el('p','ai-empty','今日暂无用户调用记录'));
    grid.append(userCard);
    target.append(grid);

    /* 任务与模型分布 */
    const distCard=el('section','ai-subcard');
    distCard.append(subhead('任务与模型分布','按今日调用次数汇总'));
    const dist=el('div','ai-dist');
    const models=Object.entries(today.models||{}).sort((a,b)=>b[1]-a[1]);
    const tasks=Object.entries(today.tasks||{}).sort((a,b)=>b[1]-a[1]);
    if(!models.length&&!tasks.length)dist.append(el('span','ai-chip ai-chip--muted','今日暂无分布数据'));
    for(const [name,count] of models){
      const chip=el('span','ai-chip');chip.append(el('em','',modelLabelOf(name)),el('b','',`${count} 次`));dist.append(chip);
    }
    for(const [name,count] of tasks){
      const chip=el('span','ai-chip ai-chip--muted');chip.append(el('em','',taskLabel(name)),el('b','',`${count} 次`));dist.append(chip);
    }
    distCard.append(dist);
    if(board&&Array.isArray(board.tasks)&&board.tasks.length){
      const rankCard=el('section','ai-subcard');
      rankCard.append(subhead('区间任务排行',`近 ${rangeDays} 日累计调用`));
      const maxTask=Math.max(...board.tasks.map(item=>item.count),1);
      const list=el('div','ai-rank-list');
      for(const item of board.tasks.slice(0,6)){
        const row=el('div','ai-rank-row ai-rank-row--task');
        const main=el('div','ai-rank-main');
        main.append(el('strong','',taskLabel(item.key)));
        const bar=el('div','ai-rank-bar');const fill=el('i');
        fill.style.width=Math.max(4,Math.round(item.count/maxTask*100))+'%';
        bar.append(fill);main.append(bar);
        const value=el('span','ai-rank-val');
        value.append(el('b','',fmt(item.count)),' 次');
        row.append(main,value);
        list.append(row);
      }
      rankCard.append(list);
      target.append(rankCard);
    }
    target.append(distCard);

    /* 模型评测对比 */
    const evalCard=el('section','ai-subcard ai-eval-card');
    const evalAt=evaluation.at?new Date(evaluation.at).toLocaleString('zh-CN',{hour12:false}):'';
    evalCard.append(subhead('模型评测对比',evalAt?`来源：tools/eval 报告 · 最近评测 ${evalAt}`:'来源：tools/eval 报告'));
    const evalModels=Array.isArray(evaluation.models)?evaluation.models:[];
    if(evalModels.length){
      const currentModels=evalModels.filter(model=>model.current);
      const historyModels=evalModels.filter(model=>!model.current);
      const buildEvalTable=rows=>{
        const wrap=el('div','ai-table-wrap ai-eval-table');
        const table=el('table','data-table');
        const thead=el('thead'),headRow=el('tr');
        for(const title of ['模型','基准均分','达标率','平均响应','生成校验','专项编程','项目生成','冷加载','显存']){const th=el('th','',title);th.scope='col';headRow.append(th);}
        thead.append(headRow);
        const tbody=el('tbody');
        for(const row of rows){
          const tr=el('tr');
          const nameCell=el('td','');
          nameCell.append(el('strong','',row.label||row.model));
          if(row.current)nameCell.append(el('span','ai-eval-badge is-current','当前'));
          else nameCell.append(el('span','ai-eval-badge','历史'));
          tr.append(nameCell);
          tr.append(el('td','',row.benchmark?`${row.benchmark.score}`:'—'));
          tr.append(el('td','',row.benchmark?(Math.round((row.benchmark.passRate||0)*100)+'%'):'—'));
          const avg=(row.benchmark?.avgMs??null);
          tr.append(el('td','',avg==null?'—':(avg/1000).toFixed(1)+' s'));
          tr.append(el('td','',row.generate?(row.generate.passed?'通过':'未通过')+(row.generate.ms?` · ${(row.generate.ms/1000).toFixed(1)} s`:''):'—'));
          tr.append(el('td','',row.specialist?`${row.specialist.passed} / ${row.specialist.total}`:'—'));
          tr.append(el('td','',row.project?`${row.project.passed} / ${row.project.total}`:'—'));
          tr.append(el('td','',row.loadMs==null?'—':(row.loadMs/1000).toFixed(1)+' s'));
          tr.append(el('td','',row.gpuMiB==null?'—':(row.gpuMiB/1024).toFixed(1)+' GiB'));
          tbody.append(tr);
        }
        table.append(thead,tbody);wrap.append(table);
        return wrap;
      };
      if(currentModels.length){
        evalCard.append(el('p','ai-hint','当前已安装模型的评测结果：'));
        evalCard.append(buildEvalTable(currentModels));
      }else{
        evalCard.append(el('p','ai-empty','当前已安装模型暂无评测记录；可查看下方历史模型报告。'));
      }
      if(historyModels.length){
        const details=el('details','ai-eval-history');
        details.append(el('summary','',`历史模型评测（${historyModels.length} 个，已移除或未安装）`));
        details.append(buildEvalTable(historyModels));
        evalCard.append(details);
      }
      evalCard.append(el('p','ai-hint','评分来自 tools/eval/ai-tutor 的基准与专项报告，仅代表对应评测时间的结果；重新评测可通过 AI 工作台「模型评测」或任务中心执行。'));
    }else evalCard.append(el('p','ai-empty','暂未找到评测报告（tools/eval）；可先运行评测脚本或到 AI 工作台「模型评测」评测后刷新。'));
    const aux=evaluation.aux||{};
    const auxRow=el('div','ai-eval-aux');
    if(aux.rag)auxRow.append(el('span','ai-chip',`RAG 召回@5 ${Math.round((aux.rag.recallAt5||0)*100)}% · ${aux.rag.count} 题 · 平均排名 ${aux.rag.meanRank}`));
    if(aux.mm)auxRow.append(el('span','ai-chip',`文档识题均分 ${aux.mm.mean} · 样例通过率 ${Math.round((aux.mm.samplePassRate||0)*100)}% · ${aux.mm.samples} 份`));
    if(aux.limits)auxRow.append(el('span','ai-chip',`限制校准 ${aux.limits.questions} 题 · ${aux.limits.at?new Date(aux.limits.at).toLocaleDateString('zh-CN'):''}`));
    if(auxRow.childElementCount)evalCard.append(auxRow);
    target.append(evalCard);

    /* 评测批次归档：独立数据文件、批次对比与导出 */
    const batchBoard=usage.batches||{items:[],total:0};
    const batchItems=Array.isArray(batchBoard.items)?batchBoard.items:[];
    const batchCard=el('section','ai-subcard ai-batch-card');
    const batchHead=el('div','ai-batch-head');
    batchHead.append(subhead('评测批次归档',batchItems.length?`独立数据文件 · 展示最近 ${batchItems.length} / ${batchBoard.total||batchItems.length} 个批次`:'任务中心的模型评测完成后自动归档到独立数据文件'));
    const batchTools=el('div','ai-batch-tools');
    const importBtn=el('button','btn small','导入旧评测报告');importBtn.type='button';
    importBtn.onclick=async()=>{
      importBtn.disabled=true;
      try{
        const result=await adminAIEvalBatchAction({action:'import-legacy'});
        notice(`已导入 ${result.imported} 个批次`+(result.skipped?`，跳过重复 ${result.skipped} 个`:''),'ok');
        await loadUsage();
      }catch(error){notice('导入失败：'+error.message,'bad');}
      finally{importBtn.disabled=false;}
    };
    const exportJsonBtn=el('button','btn small','导出 JSON');exportJsonBtn.type='button';
    exportJsonBtn.onclick=async()=>{try{await adminExportAIEvalBatches('json');notice('已导出评测批次 JSON','ok');}catch(error){notice('导出失败：'+error.message,'bad');}};
    const exportCsvBtn=el('button','btn small','导出 CSV');exportCsvBtn.type='button';
    exportCsvBtn.onclick=async()=>{try{await adminExportAIEvalBatches('csv');notice('已导出评测批次 CSV','ok');}catch(error){notice('导出失败：'+error.message,'bad');}};
    batchTools.append(importBtn,exportJsonBtn,exportCsvBtn);
    batchHead.append(batchTools);
    batchCard.append(batchHead);
    const sourceLabels={'task-center':'任务中心','tools/eval':'旧评测报告',api:'接口归档',manual:'手工归档'};
    const kindLabels={benchmark:'基准评测',specialist:'专项编程',project:'项目生成',generate:'生成校验',rag:'知识检索',mm:'文档识题',mixed:'混合评测',manual:'手工归档'};
    const timeText=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?'—':date.toLocaleString('zh-CN',{hour12:false});};
    const rateText=value=>value==null?'—':(Math.round(Number(value)*1000)/10)+'%';
    const msText=value=>value==null?'—':fmt(value);
    if(!batchItems.length){
      batchCard.append(el('p','ai-empty','暂无归档批次。可在 AI 工作台「模型评测」完成任务后自动写入，或点击「导入旧评测报告」归档 tools/eval 现有结果。'));
    }else{
      const ordered=batchItems.slice().reverse();
      if(batchItems.length>=2){
        const compareBox=el('div','ai-batch-compare-box');
        const compareHead=el('div','ai-batch-compare-head');
        compareHead.append(el('strong','','批次对比'),el('small','','选择基准与对比批次，按评测时间对比模型表现'));
        compareBox.append(compareHead);
        const controls=el('div','ai-batch-controls');
        const baseLabel=el('label','ai-batch-select','基准批次');
        const baseSelect=el('select','filter-input');baseSelect.id='aiBatchBase';
        const cmpLabel=el('label','ai-batch-select','对比批次');
        const cmpSelect=el('select','filter-input');cmpSelect.id='aiBatchCompare';
        for(const batch of ordered){
          const text=timeText(batch.at)+' · '+batch.label;
          baseSelect.append(new Option(text,batch.id));
          cmpSelect.append(new Option(text,batch.id));
        }
        baseSelect.value=(batchItems[1]||batchItems[0]).id;
        cmpSelect.value=batchItems[0].id;
        baseLabel.append(baseSelect);cmpLabel.append(cmpSelect);
        controls.append(baseLabel,cmpLabel);
        compareBox.append(controls);
        const compareResult=el('div','ai-batch-compare-result');
        const renderCompare=()=>{
          compareResult.replaceChildren();
          const base=batchItems.find(item=>item.id===baseSelect.value);
          const other=batchItems.find(item=>item.id===cmpSelect.value);
          if(!base||!other||base.id===other.id){
            compareResult.append(el('p','ai-hint',base&&other?'请选择两个不同的批次进行对比。':'请选择基准与对比批次。'));
            return;
          }
          const ids=[];const seen=new Set();
          for(const item of [...(base.models||[]),...(other.models||[])]){
            if(!item?.model||seen.has(item.model))continue;
            seen.add(item.model);ids.push(item.model);
          }
          const wrap=el('div','ai-table-wrap');
          const table=el('table','data-table');
          const thead=el('thead'),headRow=el('tr');
          for(const title of ['模型','基准均分','对比均分','均分差','基准达标率','对比达标率','达标率差(百分点)','耗时变化(ms)']){
            const th=el('th','',title);th.scope='col';headRow.append(th);
          }
          thead.append(headRow);
          const tbody=el('tbody');
          for(const id of ids){
            const a=(base.models||[]).find(item=>item.model===id)||{};
            const b=(other.models||[]).find(item=>item.model===id)||{};
            const scoreDelta=a.meanScore==null||b.meanScore==null?null:Math.round((b.meanScore-a.meanScore)*10)/10;
            const rateDelta=a.passRate==null||b.passRate==null?null:Math.round((b.passRate-a.passRate)*1000)/10;
            const timeDelta=a.avgMs==null||b.avgMs==null?null:Math.round(b.avgMs-a.avgMs);
            const deltaClass=value=>value==null?'':value>0?' is-up':value<0?' is-down':'';
            const deltaText=(value,digits=1,unit='')=>{
              if(value==null)return '—';
              const rounded=Number(value.toFixed(digits));
              return (rounded>0?'+':'')+rounded+unit;
            };
            const tr=el('tr');
            tr.append(
              el('td','',a.label||b.label||modelLabelOf(id)),
              el('td','',a.meanScore==null?'—':String(a.meanScore)),
              el('td','',b.meanScore==null?'—':String(b.meanScore)),
              el('td','ai-batch-delta'+deltaClass(scoreDelta),deltaText(scoreDelta)),
              el('td','',rateText(a.passRate)),
              el('td','',rateText(b.passRate)),
              el('td','ai-batch-delta'+deltaClass(rateDelta),deltaText(rateDelta)),
              el('td','ai-batch-delta'+deltaClass(timeDelta==null?null:(timeDelta>0?-1:timeDelta<0?1:0)),timeDelta==null?'—':(timeDelta>0?'+':'')+fmt(timeDelta))
            );
            tbody.append(tr);
          }
          table.append(thead,tbody);wrap.append(table);
          compareResult.append(wrap);
          compareResult.append(el('p','ai-hint',`基准：${base.label}（${timeText(base.at)}） · 对比：${other.label}（${timeText(other.at)}） · 达标率差以百分点计`));
        };
        baseSelect.onchange=renderCompare;cmpSelect.onchange=renderCompare;
        compareBox.append(compareResult);
        renderCompare();
        batchCard.append(compareBox);
      }
      const batchWrap=el('div','ai-table-wrap ai-batch-table');
      const batchTable=el('table','data-table');
      const batchThead=el('thead'),batchHeadRow=el('tr');
      for(const title of ['评测时间','来源','类型','批次名称','模型','用例数','均分','达标率(%)','平均耗时(ms)']){
        const th=el('th','',title);th.scope='col';batchHeadRow.append(th);
      }
      batchThead.append(batchHeadRow);
      const batchTbody=el('tbody');
      for(const batch of batchItems){
        for(const item of batch.models||[]){
          const tr=el('tr');
          tr.append(
            el('td','',timeText(batch.at)),
            el('td','',sourceLabels[batch.source]||batch.source||'—'),
            el('td','',kindLabels[batch.kind]||batch.kind||'—'),
            el('td','',batch.label||'—'),
            el('td','',item.label||modelLabelOf(item.model)),
            el('td','',fmt(item.cases||0)),
            el('td','',item.meanScore==null?'—':String(item.meanScore)),
            el('td','',rateText(item.passRate)),
            el('td','',msText(item.avgMs))
          );
          batchTbody.append(tr);
        }
      }
      batchTable.append(batchThead,batchTbody);batchWrap.append(batchTable);
      batchCard.append(batchWrap);
      if((batchBoard.total||0)>(batchItems.length||0))batchCard.append(el('p','ai-hint',`仅展示最近 ${batchItems.length} 个批次，共 ${batchBoard.total} 个；可通过接口按条件查询或导出。`));
    }
    target.append(batchCard);
  }

  /* ---------- 刷新与可见性同步 ---------- */
  function showLoading(){
    const inventory=$('aiInventory');
    if(inventory){inventory.replaceChildren();for(let i=0;i<3;i++)inventory.append(el('div','ai-skel'));}
    const activity=$('aiActivity');
    if(activity){activity.replaceChildren();for(let i=0;i<2;i++)activity.append(el('div','ai-skel'));}
  }
  function renderLoadError(message){
    const status=$('aiManageStatus');
    status.replaceChildren(el('span','ai-chip ai-chip--bad','读取失败：'+message));
    $('aiInventory')?.replaceChildren(el('p','ai-empty is-bad','模型状态读取失败，请点击右上角「刷新」重试'));
    $('aiActivity')?.replaceChildren(el('p','ai-empty','暂无数据'));
  }

  function render(next){
    data=next;
    /* 脏标记以 dirty 状态为唯一依据：保存成功或服务端配置刷新后一律隐藏，避免残留提示 */
    const dirtyChip=$('aiConfigDirty');
    if(dirtyChip)dirtyChip.hidden=!dirty;
    renderStatus(next);
    renderInventory(next.inventory||[]);
    fillPromptModelOptions(next.status?.catalog||[]);
    renderActivity(next.recent||[]);
    const catalog=Array.isArray(next.status?.catalog)?next.status.catalog:[];
    const catalogSig=JSON.stringify(catalog.map(item=>[item.id,item.label,item.custom===true,item.installed!==false]));
    if(catalogSig!==accessCatalogSig){
      accessCatalog=catalog;accessCatalogSig=catalogSig;
      renderStudentModelPicker(currentAccessSelection());
    }
    const fingerprint=JSON.stringify(next.config);
    if(!dirty&&fingerprint!==lastConfig){
      lastConfig=fingerprint;
      fillConfig(next.config);
    }
    if(promptLoaded)renderPromptHistory();
    updateButtons();
  }

  async function refresh({silent=false}={}){
    if(fetching)return;
    fetching=true;
    if(!silent&&!data)showLoading();
    updateButtons();
    try{
      render(await aiManagement());
    }catch(error){
      if(data)notice('刷新失败：'+error.message,'bad');
      else renderLoadError(error.message);
    }finally{
      fetching=false;
      updateButtons();
    }
  }

  async function act(body,okMessage){
    if(busy)return;
    busy=true;updateButtons();
    try{
      const next=await aiManagement(body);
      markDirty(false);lastConfig='';render(next);
      notice(okMessage||'操作已完成','ok');
    }catch(error){notice(error.message,'bad');}
    finally{
      busy=false;
      await refresh({silent:true});
    }
  }

  $('aiManageRefresh').onclick=()=>{
    notice('');
    refresh();
    if(currentTab==='usage')loadUsage();
  };
  $('aiPrewarm').onclick=()=>act({action:'warm'},'已启动后台预热，完成后状态会自动更新。');
  $('aiRelease').onclick=()=>act({action:'release'},'空闲模型已释放，下一次调用将按需重新加载。');

  /*
   * 后台导航用 history.replaceState 改地址，不会触发 hashchange 事件，
   * 因此不能只依赖 hashchange 判断是否进入「系统状态」；这里直接观察
   * 本面板所属视图的 hidden 属性，切入视图时立即加载，离开时停止轮询。
   */
  const section=root.closest('[data-view]');
  function syncPanel(){
    const open=!section||!section.hidden;
    if(open===panelOpen)return;
    panelOpen=open;
    clearInterval(timer);timer=null;
    if(!panelOpen)return;
    refresh();
    timer=setInterval(()=>{
      if(panelOpen&&!busy&&!testing&&!document.hidden)refresh({silent:true});
    },5000);
  }
  if(section&&typeof MutationObserver!=='undefined'){
    new MutationObserver(syncPanel).observe(section,{attributes:true,attributeFilter:['hidden']});
  }
  window.addEventListener('hashchange',syncPanel);
  showTab('models');
  syncPanel();
}
