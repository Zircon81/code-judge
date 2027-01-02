/**
 * 由 server/index.js 的 handleApi 按领域拆分而来。
 * 路由匹配顺序、错误文案、状态码与响应封装保持与拆分前一致；共享依赖经 $ctx 注入。
 */
import { BACKUP, DATA_DIR } from '../../config.js';
import { encryptSnapshot } from '../../backup.js';
import { requireDanger } from '../../admin-guard.js';

export function createAdminSystemRoutes($ctx) {
  const { https, path, stat, statfs, judge, resourceHistory, readJudgeStatus, exportSubmissions, exportSubmissionsSealed, buildSnapshot, verifySnapshot, restoreSnapshotOnline, beginDrain, beginSwap, finishReload, abort, recoveryPhase, lastRecovery, inFlight, listUsers, ROOT, SERVER_STARTED_AT, HOST, sendJson, sendDownload, readBody, audit, submissionsFormat, notesFormat } = $ctx;
  return async function adminSystemRoutes(req, res, url, parts, route, method, action) {
    {

    /*
     * 系统状态：/api/admin/system
     *
     * 后台以前只能从启动日志里猜「服务在什么状态」——
     * 而那行日志早被刷没了。这里把运维真正会看的几项列出来。
     */
    if (action === 'judge-status' && method === 'GET') {
      return sendJson(res, 200, await readJudgeStatus());
    }


    if (action === 'system' && method === 'GET') {
      const { readdir, stat: st } = await import('node:fs/promises');

      const dataDir = DATA_DIR;

      /*
       * 各文件的体积。
       *
       * 分成两类，因为它们回答的是不同问题：
       *
       *   用户数据（账号/提交/考试/草稿…）—— 会随使用增长，**就是备份的内容**
       *   题库基准（questions / topics / solutions）—— 构建产物，固定大小
       *
       * 混在一起统计的话，`solutions.json` 那 400 多 KB 会盖住一切，
       * 面板上写「总计 500 KB」而备份只有几十 KB，看起来像备份漏了东西。
       */
      const BENCH = new Set(['questions.json', 'topics.json', 'solutions.json']);

      const userFiles = [];
      const benchFiles = [];
      let userBytes = 0;
      let benchBytes = 0;

      try {
        for (const name of await readdir(dataDir)) {
          /* 只统计 JSON。`.key` 是密钥，几十字节，列在「数据体积」里没有意义 */
          if (!/\.(json|sqlite|sqlite-wal)$/.test(name)) continue;
          try {
            const info = await st(path.join(dataDir, name));
            const item = { name, bytes: info.size, mtime: info.mtimeMs };

            if (BENCH.has(name)) {
              benchFiles.push(item);
              benchBytes += info.size;
            } else {
              userFiles.push(item);
              userBytes += info.size;
            }
          } catch { /* 单个文件读不到就跳过 */ }
        }
      } catch { /* 目录读不到，下面按空处理 */ }

      userFiles.sort((a, b) => b.bytes - a.bytes);
      benchFiles.sort((a, b) => b.bytes - a.bytes);

      const mem = process.memoryUsage();

      return sendJson(res, 200, {
        run: {
          submissionsFormat,
          notesFormat,
          startedAt: SERVER_STARTED_AT,
          uptimeMs: Date.now() - SERVER_STARTED_AT,
          nodeVersion: process.version,
          /* RSS 是进程实际占的物理内存，比 heapUsed 更能说明机器压力 */
          memMb: Math.round(mem.rss / 1024 / 1024),
          heapMb: Math.round(mem.heapUsed / 1024 / 1024),
          pid: process.pid,
          host: `${process.env.HOST || 'lan'}`,
          https: String(process.env.HTTPS || '1') !== '0',
        },
        judge: await readJudgeStatus(),
        resources: { history: resourceHistory, disk: await statfs(dataDir).then(info=>({total:info.blocks*info.bsize,free:info.bavail*info.bsize})).catch(()=>null) },
        data: {
          dir: dataDir,
          /* 用户数据：会增长、也是备份的内容 */
          totalBytes: userBytes,
          files: userFiles,
          /* 题库基准：固定大小，单独列出来但不参与「总计」 */
          benchBytes,
          benchFiles,
        },
      });
    }


    /*
     * 数据备份：/api/admin/backup?mode=daily|full
     *
     *   daily（默认） 仅用户数据。文件小，用于带走学生数据
     *   full          整站快照：题库、参考解、提交、考试、班级、作业与全部用户数据
     *
     * 两种模式都不含密钥文件。快照只记录密钥指纹，恢复前据此判断
     * 「当前目录里的密钥是否就是备份时的那一套」——不匹配时已加密的
     * 源码将无法解开。密钥需单独保管，详见 README 的密钥管理一节。
     */
    if(action==='ai-quota'&&(method==='GET'||method==='POST')){
      const {userQuotaList,userUsageDetail,configureUserQuota}=await import('../../ai-usage.js');
      const users=await listUsers();
      if(method==='GET'&&!parts[2])return sendJson(res,200,await userQuotaList(users));
      const target=users.find(user=>user.id===parts[2]);
      if(!target)return sendJson(res,404,{error:'用户不存在'});
      if(method==='GET')return sendJson(res,200,await userUsageDetail(target));
      const body=await readBody(req);
      const quota=await configureUserQuota(target,body);
      audit(req,body.action==='reset'?'ai.quota.reset':'ai.quota.configure',target.id,JSON.stringify(body.action==='reset'?{period:body.period}:{overrides:body.overrides}),true);
      return sendJson(res,200,quota);
    }

    if (action === 'ai-usage' && method === 'GET') {
      const { usageSummary } = await import('../../ai-usage.js');
      return sendJson(res, 200, await usageSummary(7));
    }

    if (action === 'ai-dashboard' && method === 'GET') {
      const { aiDashboard } = await import('../../ai-dashboard.js');
      const days = Number(url.searchParams.get('days'));
      return sendJson(res, 200, await aiDashboard({ days: Number.isFinite(days) && days > 0 ? days : 14 }));
    }

    /*
     * AI 评测批次（阶段 9.3）。
     *   GET  /api/admin/ai-eval-batches?model=&kind=&from=&to=&limit=
     *   GET  /api/admin/ai-eval-batches/export?format=csv|json&ids=a,b
     *   POST /api/admin/ai-eval-batches  { action: 'archive' | 'import-legacy' | 'compare', ... }
     */
    if (action === 'ai-eval-batches') {
      const mod = await import('../../ai-eval-batches.js');
      try {
        if (parts[2] === 'export' && method === 'GET') {
          const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
          const ids = String(url.searchParams.get('ids') || '').split(',').map(value => value.trim()).filter(Boolean);
          const file = await mod.batchesExport({ ids, format });
          audit(req, 'ai.eval.export', `${file.count} 行`, `${format.toUpperCase()} 导出评测批次`, true);
          return sendDownload(res, file.filename, Buffer.from(file.text, 'utf8'), file.mime);
        }
        if (method === 'GET') {
          const limit = Number(url.searchParams.get('limit'));
          return sendJson(res, 200, await mod.listBatches({
            limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
            model: String(url.searchParams.get('model') || ''),
            kind: String(url.searchParams.get('kind') || ''),
            from: String(url.searchParams.get('from') || ''),
            to: String(url.searchParams.get('to') || ''),
          }));
        }
        if (method === 'POST') {
          const body = await readBody(req);
          const act = String(body?.action || 'archive');
          if (act === 'import-legacy') {
            const result = await mod.importLegacyReports({ user: req.user });
            audit(req, 'ai.eval.import', `导入 ${result.imported} 个批次`,
              `跳过重复 ${result.skipped} 个 · 当前共 ${result.total} 个`, true);
            return sendJson(res, 200, result);
          }
          if (act === 'archive') {
            const result = await mod.archiveBatch(body?.batch || body, { user: req.user, source: 'api' });
            if (!result.duplicate) {
              audit(req, 'ai.eval.archive', `${result.batch.id} ${result.batch.label}`,
                `${result.batch.models.length} 个模型 · ${result.batch.kind}`, true);
            }
            return sendJson(res, 200, result);
          }
          if (act === 'compare') {
            return sendJson(res, 200, await mod.compareBatches(body?.ids || []));
          }
          return sendJson(res, 400, { error: '未知的评测批次操作' });
        }
        return sendJson(res, 405, { error: '不支持的请求方法' });
      } catch (error) {
        return sendJson(res, error.status || 400, { error: error.message || '评测批次操作失败' });
      }
    }

    if (action === 'exam-summary' && method === 'POST') {
      const body = await readBody(req);
      const { examSummary } = await import('../../ai-teaching.js');
      const [status, result] = await examSummary(req.user, body?.examId, body);
      return sendJson(res, status, result);
    }

    if (action === 'class-draft' && method === 'POST') {
      const body = await readBody(req);
      const { classDraft } = await import('../../ai-teaching.js');
      const [status, result] = await classDraft(req.user, body);
      return sendJson(res, status, result);
    }

    if (action === 'backup' && method === 'GET') {
      const mode = url.searchParams.get('mode') === 'full' ? 'full' : 'daily';

      let snapshot;
      try {
        snapshot = await buildSnapshot(mode, { exportSubmissions: exportSubmissionsSealed });
      } catch (err) {
        return sendJson(res, 500, { error: '生成备份失败：' + err.message });
      }

      audit(req, 'data.backup',
        `${Object.keys(snapshot.files).length} 个文件`,
        mode === 'full' ? '整站快照' : '日常导出');

      /* 默认整包加密导出（vault 密钥派生）；?encrypted=0 显式关闭仅用于兼容/调试 */
      const encryptedParam = url.searchParams.get('encrypted');
      const encrypted = encryptedParam === '1' || (encryptedParam !== '0' && BACKUP.encryptDownload);
      const exported = encrypted ? encryptSnapshot(snapshot) : snapshot;

      /*
       * 文件名规则：pyexam-<种类>-<yyyymmdd>-<HHmm>.json
       *
       * 三点考量：
       *
       *   种类   daily 与 snapshot 必须能从名字直接区分 ——
       *          两者用途不同（前者带走学生数据，后者在空目录重建整站），
       *          混在一起存档，真要恢复时得逐个打开看格式才知道拿的是哪份。
       *
       *   时分   同一天多次导出不互相覆盖。之前只到日期，
       *          上午存一份、下午再存一份，后一份静默取代前一份。
       *
       *   时区   用本地时间拼，不用 toISOString() ——
       *          后者是 UTC，UTC+8 在凌晨 8 点之前导出会被标成前一天。
       */
      const d = new Date();
      const p2 = n => String(n).padStart(2, '0');
      const stamp = `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}`
        + `-${p2(d.getHours())}${p2(d.getMinutes())}`;
      const name = (mode === 'full'
        ? `code-judge-snapshot-${stamp}`
        : `code-judge-daily-${stamp}`) + (encrypted ? '-enc' : '') + '.json';

      return sendDownload(res, name,
        Buffer.from(JSON.stringify(exported, null, 2), 'utf8'),
        'application/json; charset=utf-8');
    }


    /*
     * 校验备份：/api/admin/restore/verify
     *
     * 只读。检查格式版本、逐文件校验和、密钥指纹，
     * 让管理员在停服恢复之前先确认这份备份能不能用、密钥配不配套。
     *
     *   POST { snapshot: <备份 JSON> }
     */
    if (action === 'restore' && parts[2] === 'verify' && method === 'POST') {
      const body = await readBody(req);
      const snapshot = body?.snapshot;

      if (!snapshot || typeof snapshot !== 'object' || !snapshot.files) {
        return sendJson(res, 400, { error: '请求体需要 snapshot 字段，且为备份文件内容' });
      }

      let report;
      try {
        report = await verifySnapshot(snapshot);
      } catch (err) {
        return sendJson(res, 500, { error: '校验失败：' + err.message });
      }

      audit(req, 'data.restore.verify',
        `${report.fileCount} 个文件`,
        report.ok ? '校验通过' : report.problems.join('；'));

      return sendJson(res, 200, report);
    }


    /*
     * 在线恢复：不停服，直接把数据文件整体替换掉。
     *
     *   POST /api/admin/restore/apply   { snapshot, force? }
     *   GET  /api/admin/restore/status  当前阶段与上一次结果
     *
     * 与脚本版（tools/restore-backup.js）的分工：
     *
     *   脚本版  停服执行，用于「机器已经起不来」或「要换一台机器」的场景
     *   在线版  服务照常跑，只短暂拒绝写请求，用于「恢复某个时间点的数据」
     *
     * 流程：校验 → 停止接受写 → 等手上这批写完 → 暂存 → 原子替换
     *      → 关 SQLite / 清缓存 → 恢复可写
     *
     * 期间读请求全程可用，写请求返回 503 并提示重试。
     */
    if (action === 'restore' && parts[2] === 'status' && method === 'GET') {
      return sendJson(res, 200, {
        phase: recoveryPhase(),
        inFlight: inFlight(),
        last: lastRecovery(),
      });
    }


    if (action === 'restore' && parts[2] === 'apply' && method === 'POST') {
      const body = await readBody(req);
      await requireDanger(req, 'restore.apply');
      const snapshot = body?.snapshot;

      if (!snapshot || typeof snapshot !== 'object' || !snapshot.files) {
        return sendJson(res, 400, { error: '请求体需要 snapshot 字段，且为备份文件内容' });
      }

      /*
       * 先同步校验一次。
       *
       * 校验不通过就不进 drain —— 没必要为了一个格式不对的文件
       * 把全场写请求停掉几秒。
       */
      const pre = await verifySnapshot(snapshot).catch(err => ({ ok: false, problems: [err.message] }));
      if (!pre.ok && body?.force !== true) {
        return sendJson(res, 409, {
          error: '校验未通过，未做任何改动',
          report: pre,
        });
      }

      const drain = await beginDrain();
      if (!drain.ok) {
        return sendJson(res, 409, { error: drain.reason, phase: recoveryPhase() });
      }

      let applied;
      try {
        beginSwap();
        applied = await restoreSnapshotOnline(snapshot, { force: body?.force === true });
      } catch (err) {
        abort('替换文件失败：' + err.message);
        return sendJson(res, 500, { error: '替换文件失败：' + err.message });
      }

      if (!applied.restored) {
        abort(applied.reason || '写入失败');
        return sendJson(res, 500, { error: applied.reason || '写入失败', report: applied });
      }

      const reload = await finishReload({
        archiveDir: applied.archiveDir,
        replacedAt: applied.replacedAt,
      });

      audit(req, 'data.restore.apply', `${applied.written.length} 个文件`,
        `恢复至 ${new Date(applied.replacedAt).toLocaleString()}`
        + (reload.failed.length ? ` · ${reload.failed.length} 个模块清理失败` : ''));

      return sendJson(res, 200, {
        ok: true,
        written: applied.written,
        archive: path.basename(applied.archiveDir || ''),
        replacedAt: applied.replacedAt,
        drainMs: drain.waitedMs,
        reloadFailed: reload.failed,
        /* 其他已打开的页面还拿着旧数据，需要自行刷新 */
        needsClientRefresh: true,
      });
    }
    }
  };
}
