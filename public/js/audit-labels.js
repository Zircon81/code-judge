/** 动作名 → 中文。表里显示中文，筛选下拉也用同一份。
 *
 * 与服务端的埋点一一对应 —— 漏登记的新动作会按原名显示（不会空白），
 * 但混在中文里很扎眼，加埋点时顺手把映射补上。
 */
const AUDIT_LABELS = {
  /* 用户 */
  'user.role': '改角色',
  'user.password': '重置密码',
  'user.delete': '删用户',
  'user.bulkRole': '批量改角色',
  'user.bulkDelete': '批量删用户',
  'user.kickSession': '下线设备',
  'admin.forbidden': '越权访问被拦截',
  'proctor.review': '复核异常线索',
  'events.clear': '清空事件中心',
  'security.ip.ban': '封禁 IP',
  'security.ip.unban': '解封 IP',
  'security.ip.whitelist': 'IP 加入白名单',
  'security.ip.unwhitelist': '移出 IP 白名单',
  'security.user.lock': '锁定账号',
  'security.user.unlock': '解锁账号',
  'security.events.clear': '清空安全事件',
  'security.ipBlocked': '自动封禁 IP',
  'security.accountLocked': '自动锁定账号',
  'security.sessionDrift': '会话异常强制下线',
  'security.suspiciousLogin': '异常登录告警',
  'security.automationDetected': '自动化操控锁定',
  'security.environmentBlocked': '异常环境强制下线',
  'security.policy.set': '调整安全策略',
  'location.campus.save': '设置校区位置',
  'location.campus.clear': '清除校区位置',
  'location.campus.delete': '删除校区',
  'location.campus.primary': '设为主校区',

  /* 题库 */
  'question.update': '改题目',
  'question.import': '导入题目',
  'question.bulkPublish': '批量上架',
  'question.ai.validate': 'AI 参考解与测试点验收',
  'solution.save': '改答案',

  /* 考试 */
  'exam.autoSubmit': '违规自动收卷',
  'exam.review': '监考复核',
  'exam.start': '发布考试',
  'exam.end': '收卷',
  'exam.update': '改考试',
  'exam.delete': '删考试',
  'exam.rejudge': '重判成绩',
  'exam.ai.anomaly': 'AI 考试异常分析',
  'exam.geoWarn': '超出校区范围警告',
  'exam.geoSubmit': '超出校区范围自动交卷',
  'template.save': '保存考试模板',
  'template.delete': '删除考试模板',
  'task.create': '新建定时任务',
  'task.cancel': '取消定时任务',

  /* 班级 */
  'class.create': '新建班级',
  'class.update': '改班级',
  'class.delete': '删班级',
  'class.addMembers': '加入成员',
  'class.removeMembers': '移出成员',
  'roster.import': '导入名单',

  /* 作业 */
  'assignment.create': '布置作业',
  'assignment.update': '改作业',
  'assignment.delete': '删作业',
  'assignment.submit': '标记已交',
  'assignment.settle': '结算作业',

  /* 系统 */
  'data.backup': '备份数据',
  'data.backup.auto': '自动备份',
  'data.restore.verify': '校验备份',
  'data.restore.apply': '在线恢复',
  'watermark.resolve': '水印反查',
  'integrity.resign': '重新签名',
  'ai.manage': 'AI 模型管理',
  'ai.quota.configure': '配置用户 AI 额度',
  'ai.quota.reset': '重置用户 AI 额度',
  'offline.sync.push': '同步离线学习数据',
  'ai.eval.archive': '归档 AI 评测批次',
  'ai.eval.import': '导入旧评测报告',
  'ai.eval.export': '导出 AI 评测批次',
  'knowledge.shared.save': '保存共享知识库资料',
  'knowledge.update': '更新知识库资料',
  'knowledge.withdraw': '撤回共享知识库资料',
  'knowledge.restore': '恢复共享知识库资料',
  'knowledge.rollback': '回滚知识库资料版本',
  'knowledge.remove': '移除知识库资料',
  'question.ai.save': 'AI 命题存为草稿',
  'question.ai.applyProof': 'AI 校对写回题面',
  'ai.provider.save': '保存个人 API 配置',
  'ai.provider.remove': '移除个人 API 配置',
  'ai.provider.test': '测试个人 API 连接',
};

/** 没登记过的动作直接显示原名 —— 新增埋点时不会因为忘了加映射而变成空白。 */
export const auditLabel = a => Object.hasOwn(AUDIT_LABELS,a) ? AUDIT_LABELS[a] : a || '—';

