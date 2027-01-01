/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
export function createAiRoutes($ctx) {
  const { path, judge, loadQuestions, broadcastQuotaChange, getMode, isExamActiveFor, runMaintenanceJudge, sendJson, readBody, audit } = $ctx;
  return async function aiRoutes(req, res, url, parts, route, method, action) {
    {

  if(route==='ai-workspace'&&method==='POST'){
    if(req.user.role!=='admin'&&await isExamActiveFor(req.user.id))return sendJson(res,403,{error:'考试期间暂停 AI 工作台'});
    const {workspace}=await import('../ai-workspace.js');return sendJson(res,200,await workspace(req.user,await readBody(req)));
  }

  if(route==='ai-memory' && (method==='GET'||method==='POST')){
    if(req.user.role!=='admin'&&await isExamActiveFor(req.user.id))return sendJson(res,403,{error:'考试期间暂停 AI 记忆与偏好'});
    const mod=await import('../ai-memory.js');
    try{
      if(method==='GET')return sendJson(res,200,await mod.getMemory(req.user));
      const body=await readBody(req);
      const action=String(body?.action||'save');
      if(action==='extract'){
        const {withQuotaTurn}=await import('../ai-usage.js');
        return sendJson(res,200,await withQuotaTurn(req.user,()=>mod.extractMemory(req.user,body)));
      }
      if(action==='insights'){
        const {insightsFor}=await import('../ai-insight.js');
        return sendJson(res,200,await insightsFor(req.user,{refresh:body?.refresh===true}));
      }
      return sendJson(res,200,await mod.saveMemory(req.user,body));
    }catch(error){
      return sendJson(res,error.status||400,{error:error.message||'操作失败'});
    }
  }

  if(route==='knowledge' && method==='POST'){
    const locked=async()=>req.user.role!=='admin'&&(await getMode(req.user.id)).mode==='exam';
    if(await locked())return sendJson(res,403,{error:'考试期间暂停知识库'});
    const body=await readBody(req);
    const {knowledge}=await import('../knowledge.js');
    const {checkQuota,withQuotaTurn}=await import('../ai-usage.js');
    const {willUsePersonal}=await import('../ai-engine.js');
    const [status,result]=body?.task==='ask'?await withQuotaTurn(req.user,async()=>{
      if(!willUsePersonal(req.user,body?.model)){const quota=await checkQuota(req.user);if(!quota.ok)return [429,{error:quota.error}];}
      return knowledge(req.user,body);
    }):await knowledge(req.user,body);
    const scopeText=doc=>doc?.scope==='classes'?`指定班级 ${Array.isArray(doc.classIds)?doc.classIds.length:0} 个`:'全校共享';
    if(req.user.role==='admin'&&body?.task==='add'&&body.shared===true)
      audit(req,'knowledge.shared.save',result.document?.id||'',`索引片段 ${result.document?.chunks||0}`,status===200);
    if(req.user.role==='admin'&&body?.task==='add'&&body.id)
      audit(req,'knowledge.update',result.document?.id||String(body.id||'').slice(0,100),
        status===200?`v${result.document?.version||1} · ${scopeText(result.document)}${result.document?.term?' · '+result.document.term:''}`:`更新失败：${String(result?.error||'').slice(0,100)}`,status===200);
    if(req.user.role==='admin'&&body?.task==='withdraw')
      audit(req,'knowledge.withdraw',String(body.id||'').slice(0,100),status===200?'已撤回共享资料':`撤回失败：${String(result?.error||'').slice(0,100)}`,status===200);
    if(req.user.role==='admin'&&body?.task==='restore')
      audit(req,'knowledge.restore',String(body.id||'').slice(0,100),status===200?'恢复共享资料':`恢复失败：${String(result?.error||'').slice(0,100)}`,status===200);
    if(req.user.role==='admin'&&body?.task==='rollback')
      audit(req,'knowledge.rollback',result.document?.id||String(body.id||'').slice(0,100),
        status===200?`恢复为 v${body.version||''} → 新版本 v${result.document?.version||''}`:`回滚失败：${String(result?.error||'').slice(0,100)}`,status===200);
    if(req.user.role==='admin'&&body?.task==='remove')
      audit(req,'knowledge.remove',String(body.id||'').slice(0,100),'移除资料',status===200);
    if(await locked())return sendJson(res,403,{error:'考试期间暂停知识库'});
    return sendJson(res,status,result);
  }

  if(route==='ai-landing' && method==='POST'){
    if(req.user.role!=='admin')return sendJson(res,403,{error:'仅管理员可用'});
    const body=await readBody(req);
    try{
      const {aiLanding}=await import('../ai-landing.js');
      const [status,payload]=await aiLanding(req.user,body||{});
      const action=String(body?.action||'');
      if(action==='save'){
        audit(req,'question.ai.save',status===200?`${payload.id} ${String(payload.title||'').slice(0,40)}`:'AI 命题',
          status===200?`未发布草稿 · ${payload.tests} 个测试点`:`保存失败：${String(payload?.error||'').slice(0,120)}`,status===200);
      }else if(action==='proof-apply'){
        audit(req,'question.ai.applyProof',payload.id||String(body?.token||'').slice(0, 8),
          status===200?`更新字段：${(payload.fields||[]).join(', ')}`:`失败：${String(payload?.error||'').slice(0,120)}`,status===200);
      }else if(action==='tests'){
        audit(req,'question.ai.validate','Python',JSON.stringify({ok:!!payload?.validation?.ok,total:payload?.tests?.length||0}),status===200&&!!payload?.validation?.ok);
      }
      return sendJson(res,status,payload);
    }catch(error){
      return sendJson(res,error.status||503,{error:error.message||'命题落地失败'});
    }
  }

  if(route==='chat' && method==='POST'){
    const locked=async()=>req.user.role!=='admin'&&(await getMode(req.user.id)).mode==='exam';
    if(await locked())return sendJson(res,403,{error:'考试期间暂停 AI 对话'});
    const body=await readBody(req);
    const {chat}=await import('../chat.js');
    const {withQuotaTurn}=await import('../ai-usage.js');
    const needsTurn=body?.action==='ask'||(body?.action==='file-summary'&&body?.op==='regenerate');
    const [status,result]=needsTurn?await withQuotaTurn(req.user,()=>chat(req.user,body)):await chat(req.user,body);
    if(await locked())return sendJson(res,403,{error:'考试期间暂停 AI 对话'});
    return sendJson(res,status,result);
  }

  if(route==='chat-stream' && method==='POST'){
    const locked=async()=>req.user.role!=='admin'&&(await getMode(req.user.id)).mode==='exam';
    if(await locked())return sendJson(res,403,{error:'考试期间暂停 AI 对话'});
    const body=await readBody(req);
    const {chatStream}=await import('../chat.js');
    const {withQuotaTurn}=await import('../ai-usage.js');
    await withQuotaTurn(req.user,()=>chatStream(req.user,body,res));
    return;
  }

  if(route==='ai-skills' && method==='GET'){
    const {skillCatalog}=await import('../ai-skills.js');
    return sendJson(res,200,skillCatalog());
  }

  if(route==='ai-prompts' && method==='POST'){
    if(req.user.role!=='admin')return sendJson(res,403,{error:'仅管理员可用'});
    const body=await readBody(req);
    const action=String(body?.action||'list');
    const {promptCatalog,previewPrompt}=await import('../tutor.js');
    const {promptOverrides}=await import('../ai-engine.js');
    if(action==='list'){
      return sendJson(res,200,{prompts:promptCatalog().map(item=>({...item,override:promptOverrides()[item.task]||''})),overrides:promptOverrides()});
    }
    if(action==='preview'||action==='test'){
      const task=String(body.task||'');
      const material=typeof body.material==='string'&&body.material.trim()?body.material.trim():'示例题面：给定长度为 n 的整数序列，求所有子段的最大和。输入第一行 n，第二行 n 个整数。';
      if(typeof body.override==='string'&&body.override.trim().length>1200)return sendJson(res,400,{error:'任务指令最多 1200 字'});
      const strengthName=['light','standard','deep'].includes(body.strength)?body.strength:'standard';
      const preview=previewPrompt(task,material.slice(0,4000),true,{strength:strengthName,background:body.background,instruction:typeof body.override==='string'?body.override:undefined});
      if(!preview)return sendJson(res,400,{error:'请选择有效任务并填写不超过 4000 字的材料'});
      if(action==='preview')return sendJson(res,200,{...preview,strength:strengthName});
      const {infer,aiStatus,willUsePersonal,isPersonalModelId}=await import('../ai-engine.js');
      if(task==='generate')return sendJson(res,400,{error:'生成类任务不支持试跑'});
      const {strengthOf}=await import('../ai-context.js');
      const model=typeof body.model==='string'&&body.model.trim()?body.model.trim():'auto';
      if(model&&model!=='auto'){
        const entry=(aiStatus('admin',req.user).catalog||[]).find(item=>item.id===model);
        if(!entry||entry.installed===false)return sendJson(res,400,{error:'所选模型未安装或不可用'});
      }
      let temperature;
      if(body.temperature!==undefined&&body.temperature!==null&&body.temperature!==''){
        temperature=Number(body.temperature);
        if(!Number.isFinite(temperature)||temperature<0||temperature>1)return sendJson(res,400,{error:'温度需为 0～1 之间的数字'});
      }
      let maxTokens=strengthOf(strengthName).maxTokens||600;
      if(body.maxTokens!==undefined&&body.maxTokens!==null&&body.maxTokens!==''){
        maxTokens=Number(body.maxTokens);
        if(!Number.isFinite(maxTokens)||maxTokens<64||maxTokens>8192)return sendJson(res,400,{error:'最大 Token 需为 64～8192 之间的整数'});
        maxTokens=Math.round(maxTokens);
      }
      const [status,result]=await infer(preview.kind,{task:'prompt-test:'+task,prompt:preview.prompt,maxTokens,...(temperature!==undefined?{temperature}:{}),...(model&&model!=='auto'?{model}:{}),...(req.user?{user:req.user}:{})});
      if(status!==200)return sendJson(res,status,result);
      const answer=String(result.answer||'');
      const actualModel=result.model||(model==='auto'?'':model);
      const {recordUsage}=await import('../ai-usage.js');
      await recordUsage(req.user,{task:'prompt-test:'+task,model:actualModel,inputText:preview.prompt,outputText:answer,billable:!willUsePersonal(req.user,model==='auto'?null:model)&&!isPersonalModelId(actualModel)}).catch(()=>{});
      return sendJson(res,200,{...preview,strength:strengthName,answer,model:actualModel,maxTokens,temperature:temperature??null});
    }
    return sendJson(res,400,{error:'请选择提示词操作'});
  }

  if(route==='p1' && method==='POST'){
    const locked=async()=>req.user.role!=='admin'&&(await getMode(req.user.id)).mode==='exam';
    if(await locked())return sendJson(res,403,{error:'考试期间暂停 AI 学习工具'});
    const body=await readBody(req);
    const {checkQuota,recordUsage,withQuotaTurn}=await import('../ai-usage.js');
    const {willUsePersonal,isPersonalModelId}=await import('../ai-engine.js');
    const personalTurn=['learning-path','structure'].includes(body?.task)&&willUsePersonal(req.user,null);
    return withQuotaTurn(req.user,async()=>{
      if(!personalTurn){
        const quota=await checkQuota(req.user);
        if(!quota.ok)return sendJson(res,429,{error:quota.error});
      }
      const {p1}=await import('../p1.js');
      const [status,result]=await p1(req.user,body);
      if(status===200)await recordUsage(req.user,{task:'p1:'+String(body?.task||''),model:result?.model||'',inputText:body?.task==='learning-path'?JSON.stringify({profile:result.profile,path:result.path}):String(body?.text||''),outputText:result?.advice||(body?.task==='voice'?'':String(result?.answer||'')),billable:!personalTurn&&!isPersonalModelId(result?.model)}).catch(()=>{});
      if(req.user.role==='admin'&&body?.task==='anomaly')
        audit(req,'exam.ai.anomaly',String(body.examId||'').slice(0,100),`分析 ${result.rows?.length||0} 人`,status===200);
      if(await locked())return sendJson(res,403,{error:'考试期间暂停 AI 学习工具'});
      return sendJson(res,status,result);
    });
  }


  if(route==='ai-providers' && method==='POST'){
    if(req.user.role!=='admin')return sendJson(res,403,{error:'仅管理员可用'});
    const body=await readBody(req);
    const {fetchProviderModels,testProvider}=await import('../ai-providers.js');
    const {adminProviderCredentials}=await import('../ai-engine.js');
    const creds=adminProviderCredentials(body||{});
    try{
      if(body?.action==='models'){
        const models=await fetchProviderModels({baseUrl:creds.baseUrl,apiKey:creds.apiKey,admin:true});
        return sendJson(res,200,{models});
      }
      if(body?.action==='test'){
        const model=String(body.model||creds.defaultModel||'').trim();
        if(!model)return sendJson(res,400,{error:'请先选择要测试的模型'});
        const result=await testProvider({baseUrl:creds.baseUrl,apiKey:creds.apiKey,model,admin:true});
        audit(req,'ai.provider.test',String(body.providerId||'custom').slice(0,40),model.slice(0,80),true);
        return sendJson(res,200,result);
      }
      return sendJson(res,400,{error:'无效操作'});
    }catch(error){
      return sendJson(res,error.status||400,{error:error.message||'操作失败'});
    }
  }

  if(route==='user' && parts[1]==='ai-provider'){
    const {allowUserKeys}=await import('../ai-engine.js');
    const {publicUserProvider,getUserProvider,saveUserProvider,removeUserProvider,fetchProviderModels,testProvider,PRESETS}=await import('../ai-providers.js');
    const allowed=allowUserKeys(req.user);
    if(method==='GET'){
      return sendJson(res,200,{allowed,presets:PRESETS,config:publicUserProvider(req.user.id,allowed)});
    }
    if(method==='POST'){
      if(!allowed)return sendJson(res,403,{error:'管理员已关闭个人 API Key 功能'});
      const body=await readBody(req);
      const action=String(body?.action||'');
      const existing=getUserProvider(req.user.id);
      try{
        if(action==='save'){
          const saved=saveUserProvider(req.user.id,body.config||{},existing,{admin:req.user.role==='admin'});
          audit(req,'ai.provider.save','personal',String(saved.defaultModel||'').slice(0,80),true);
          return sendJson(res,200,{ok:true,config:publicUserProvider(req.user.id,true)});
        }
        if(action==='remove'){
          removeUserProvider(req.user.id);
          audit(req,'ai.provider.remove','personal','',true);
          return sendJson(res,200,{ok:true,config:publicUserProvider(req.user.id,true)});
        }
        if(action==='models'||action==='test'){
          const apiKey=typeof body.apiKey==='string'&&body.apiKey.trim()?body.apiKey.trim():(existing?.apiKey||'');
          const baseUrl=String(body.baseUrl||'').trim()||existing?.baseUrl||'';
          if(!apiKey)return sendJson(res,400,{error:'请先填写 API Key'});
          if(action==='models'){
            const models=await fetchProviderModels({baseUrl,apiKey,admin:req.user.role==='admin'});
            return sendJson(res,200,{models});
          }
          const model=String(body.model||existing?.defaultModel||existing?.models?.[0]||'').trim();
          if(!model)return sendJson(res,400,{error:'请先选择要测试的模型'});
          const result=await testProvider({baseUrl,apiKey,model,admin:req.user.role==='admin'});
          return sendJson(res,200,result);
        }
        return sendJson(res,400,{error:'无效操作'});
      }catch(error){
        return sendJson(res,error.status||400,{error:error.message||'操作失败'});
      }
    }
    return sendJson(res,405,{error:'不支持的请求方法'});
  }

  if(route==='ai-management' && (method==='GET'||method==='POST')){
    if(req.user.role!=='admin')return sendJson(res,403,{error:'仅管理员可用'});
    const {aiManagement,manageAI,refreshAIResources}=await import('../ai-engine.js');
    if(method==='GET'){await refreshAIResources();return sendJson(res,200,aiManagement());}
    const body=await readBody(req);
    const [status,result]=await manageAI(body);
    if(status===200&&body.action==='save')broadcastQuotaChange();
    audit(req,'ai.manage',String(body.action||''),'AI 模型管理',status===200);
    return sendJson(res,status,result);
  }

  if(route==='ai-usage-detail' && method==='GET'){
    const {userUsageDetail}=await import('../ai-usage.js');
    return sendJson(res,200,await userUsageDetail(req.user));
  }

  if(route==='ai-quota' && method==='GET'){
    const {quotaInfo}=await import('../ai-usage.js');
    return sendJson(res,200,await quotaInfo(req.user));
  }

  if(route==='tutor-status' && method==='GET'){
    const {aiStatus,refreshAIResources}=await import('../ai-engine.js');
    if(req.user.role==='admin')await refreshAIResources();
    const {quotaInfo}=await import('../ai-usage.js');
    return sendJson(res,200,{...aiStatus(req.user.role,req.user),quota:await quotaInfo(req.user)});
  }

  if(route==='tutor-validate' && method==='POST'){
    if(req.user.role!=='admin')return sendJson(res,403,{error:'仅管理员可用'});
    const {reference,wrong,tests}=await readBody(req);
    if(![reference,wrong].every(c=>typeof c==='string'&&c.trim()&&c.length<=16000)||
      reference.trim()===wrong.trim()||!Array.isArray(tests)||tests.length<2||tests.length>12||
      tests.some(t=>![t?.input,t?.expected].every(s=>typeof s==='string'&&s.length<=4096))||
      new Set(tests.map(t=>t.input.trim())).size<2)
      return sendJson(res,400,{error:'需要两份不同的 Python 程序及 2～12 组有效测试，至少两种输入'});
    const check=code=>runMaintenanceJudge(()=>judge(code,tests,{language:'python',dockerOnly:true,timeoutMs:2000}));
    const good=await check(reference);
    const bad=await check(wrong);
    const ok=good.all&&bad.cases.some(c=>c.status==='WA')&&bad.cases.every(c=>['AC','WA'].includes(c.status));
    audit(req,'question.ai.validate','Python',JSON.stringify({total:tests.length,ok}),ok);
    return sendJson(res,200,{ok,reference:good.cases.map(c=>c.status),wrong:bad.cases.map(c=>c.status)});
  }


  if(route==='tutor' && method==='POST'){
    const admin=req.user.role==='admin';
    const locked=async()=>!admin && (await getMode(req.user.id)).mode==='exam';
    if(await locked())return sendJson(res,403,{error:'考试期间暂停助教'});
    const body=await readBody(req);
    const {checkQuota,recordUsage,withQuotaTurn}=await import('../ai-usage.js');
    const {willUsePersonal,isPersonalModelId}=await import('../ai-engine.js');
    const personalTurn=!['ocr','mark','batch'].includes(body?.task)&&willUsePersonal(req.user,body?.model);
    return withQuotaTurn(req.user,async()=>{
      if(!personalTurn){
        const quota=await checkQuota(req.user);
        if(!quota.ok)return sendJson(res,429,{error:quota.error});
      }
      const {tutor,tutorStream}=await import('../tutor.js');
      if(body?.stream===true && !['photo','handwriting','screenshot','ocr','mark','batch'].includes(body.task)){
        await tutorStream(req.user,body,res,admin);
        return;
      }
      const [status,result]=await tutor(body,admin,req.user);
      if(await locked())return sendJson(res,403,{error:'考试期间暂停助教'});
      const {explanationInput='',explanationOutput='',...payload}=result;
      if(status===200)await recordUsage(req.user,{task:String(body?.task||''),model:result?.model||'',inputText:String(body?.material||'').slice(0,4000)+explanationInput,outputText:String(result?.answer||'')+explanationOutput,billable:!personalTurn&&!isPersonalModelId(result?.model)}).catch(()=>{});
      return sendJson(res,status,payload);
    });
  }


  if(route==='question-ai' && method==='POST'){
    const admin=req.user.role==='admin';
    if(!admin && (await getMode(req.user.id)).mode==='exam') return sendJson(res,403,{error:'考试期间暂停智能搜题'});
    const {queries}=await readBody(req);
    if(!Array.isArray(queries)||!queries.length||queries.length>(admin?32:1)||
        queries.some(q=>typeof q!=='string'||!q.trim()||q.length>500))
      return sendJson(res,400,{error:'请提供 1～500 字的查询内容'});
    const pool=(await loadQuestions()).filter(q=>admin||q.published!==false);
    const {searchQuestions}=await import('../question-ai.js');
    const results=await searchQuestions(pool,queries);
    if(!admin && (await getMode(req.user.id)).mode==='exam') return sendJson(res,403,{error:'考试期间暂停智能搜题'});
    return sendJson(res,200,{results});
  }
    }
  };
}
