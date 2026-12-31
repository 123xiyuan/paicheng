/*
 * 大模型适配层（纯逻辑，可 Node 直测）
 * 负责：构造提示词、校验与规整模型返回的 JSON。
 * 不直接发请求——由 app.js 注入调用函数（主进程 DeepSeek IPC 或测试用 mock）。
 *
 * 任务：
 *   parse   录入解析：自然语言 → 待办任务列表
 *   chat    AI 对话：自由表述 → 本地排程引擎能执行的标准指令（commands）
 *   polish  语音整理：识别文本 → 修正错别字与标点（保留原意）
 *   image_parse 截图理解：OCR 文字 + 用户说明 → 每周/一次性固定日程条目
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AI = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var IMP_LABEL = { high: '高', medium: '中', low: '低' };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function toDate(v) {
    if (v instanceof Date) return isNaN(v.getTime()) ? new Date() : v;
    var d = v != null ? new Date(v) : new Date();
    return isNaN(d.getTime()) ? new Date() : d;
  }
  function fmtDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDateTime(d) {
    return fmtDate(d) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  function formatNow(now) {
    var d = toDate(now);
    return fmtDateTime(d) + ' ' + WEEK[d.getDay()];
  }

  /** 当前日期起的未来若干天（帮模型把「下周三 / 后天 / 12月31日」换算准） */
  function dateTable(now, days) {
    var d0 = toDate(now);
    var base = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate());
    var out = [];
    for (var i = 0; i < (days || 10); i++) {
      var d = new Date(base.getTime());
      d.setDate(base.getDate() + i);
      var tag = i === 0 ? '（今天）' : i === 1 ? '（明天）' : i === 2 ? '（后天）' : '';
      out.push(fmtDate(d) + ' ' + WEEK[d.getDay()] + tag);
    }
    return out.join('\n');
  }

  /** 相对时间说明（给模型看截止时间） */
  function fmtDeadline(iso, now) {
    if (!iso) return '无';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '无';
    var n = toDate(now);
    var a = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var b = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    var diff = Math.round((a.getTime() - b.getTime()) / 86400000);
    var day = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : (diff > 2 && diff < 7 ? WEEK[d.getDay()] : fmtDate(d));
    return day + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ---------------- JSON 提取 ---------------- */
  function stripFences(s) {
    return String(s || '')
      .replace(/^\s*```(?:json|JSON)?\s*/i, '')
      .replace(/\s*```\s*$/i, '')
      .trim();
  }
  /** 从模型输出中提取 JSON 对象；不是对象返回 null */
  function extractJson(content) {
    if (content && typeof content === 'object' && !Array.isArray(content)) return content;
    var s = stripFences(content);
    if (!s) return null;
    try {
      var direct = JSON.parse(s);
      if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
    } catch (e) { /* try harder */ }
    // 去掉前后说明文字：取最外层成对花括号
    var first = s.indexOf('{');
    var last = s.lastIndexOf('}');
    if (first >= 0 && last > first) {
      var sub = s.slice(first, last + 1);
      try {
        var obj = JSON.parse(sub);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
      } catch (e2) { /* ignore */ }
    }
    return null;
  }

  /* ---------------- 字段规整 ---------------- */
  function cleanText(v, maxLen) {
    return String(v == null ? '' : v)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .slice(0, maxLen || 200);
  }
  function looseImportance(v, fallback) {
    if (v == null) return fallback || 'medium';
    var s = String(v).trim().toLowerCase();
    if (/^(high|h|高|高优|高优先级|重要|紧急|urgent|important)$/.test(s) || /高/.test(s)) return 'high';
    if (/^(medium|mid|m|中|中优|中优先级|中等|一般|普通|normal)$/.test(s) || /中/.test(s)) return 'medium';
    if (/^(low|l|低|低优|低优先级|不急|次要|low)$/.test(s) || /低/.test(s)) return 'low';
    return fallback || 'medium';
  }
  /** 截止时间：接受本地时间字符串（YYYY-MM-DD HH:mm / YYYY-MM-DDTHH:mm）或带时区 ISO；非法返回 null */
  function parseDeadlineLocal(v, now) {
    if (v == null) return null;
    var s = String(v).trim();
    if (!s || /^(null|none|undefined|-|无|没有)$/i.test(s)) return null;
    s = s.replace(/\//g, '-').replace('年', '-').replace('月', '-').replace(/日|号/g, '').replace(/\s+/g, ' ').trim();
    var y, mo, da, hh, mi, ss;
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
    if (m) {
      y = +m[1]; mo = +m[2]; da = +m[3];
      hh = m[4] != null ? +m[4] : 23; mi = m[5] != null ? +m[5] : 59; ss = m[6] != null ? +m[6] : 0;
      if (m[4] == null) { hh = 23; mi = 59; }
      if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31 || hh > 23 || mi > 59 || ss > 59) return null;
      var d = new Date(y, mo - 1, da, hh, mi, ss, 0);
      if (d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
      return d.toISOString();
    }
    // 带时区（Z / +08:00）的完整 ISO
    if (/^\d{4}-\d{1,2}-\d{1,2}T\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(s)) {
      var d2 = new Date(s);
      if (!isNaN(d2.getTime())) return d2.toISOString();
    }
    return null;
  }

  /** 执行日（onDate）：接受 YYYY-MM-DD（或带时刻，时刻被忽略只取日期），转成本地当天 00:00 的 ISO；非法返回 null */
  function parseOnDateLocal(v, now) {
    if (v == null) return null;
    var s = String(v).trim();
    if (!s || /^(null|none|undefined|-|无|没有)$/i.test(s)) return null;
    s = s.replace(/\//g, '-').replace('年', '-').replace('月', '-').replace(/日|号/g, '').trim();
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (m) {
      var y = +m[1], mo = +m[2], da = +m[3];
      if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || da < 1 || da > 31) return null;
      var d = new Date(y, mo - 1, da, 0, 0, 0, 0);
      if (d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
      return d.toISOString();
    }
    return null;
  }

  /* ---------------- 任务一：录入解析 ---------------- */
  function buildParseMessages(text, ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var defImp = ctx.defaultImportance || 'medium';
    var defEst = Math.max(5, Math.round(Number(ctx.defaultEstMin) || 30));
    var sys = [
      '你是一个中文待办事项解析器。把用户的输入拆分为待办任务，只输出 JSON。',
      '输出格式：{"tasks":[{"title":"任务标题","estMin":预计分钟数,"importance":"high|medium|low","deadline":"YYYY-MM-DDTHH:mm 或 null","onDate":"YYYY-MM-DD 或 null","start":"HH:MM 或 null","end":"HH:MM 或 null"}]}',
      '规则：',
      '1. 每一行、每个独立事项各成一条任务；一句话里包含多件事也要拆成多条。',
      '2. title 只保留要做的事，去掉日期、时刻、时长、重要程度等修饰词；尽量沿用原文措辞，不要编造或扩写。',
      '3. estMin 是预计耗时（分钟），取 5 的倍数：未说明用 ' + defEst + ' 分钟；半小时=30，一小时=60，一个半小时=90，半天约 240，一天约 480。',
      '3.5 start/end 是用户写明的起止时间范围（如「14点-17点」「下午2点到4点」「14:00-16:00」）：两个都写出来（24 小时制 HH:MM），此时 estMin 必须等于 end-start 的分钟数，deadline 填结束时刻当天该时刻；不要把范围内的开始时刻当成截止时间。注意「下午14点」这类写法里 14 点已是 24 小时制，直接按 14:00 处理，不要再加 12 小时。没有写明范围时 start/end 都填 null。',
      '4. importance 只能是 high/medium/low：没提到用默认值 ' + defImp + '；"紧急/重要/尽快/优先/赶"用 high；"不急/次要/有空再说/低"用 low。',
      '5. deadline 与 onDate 二选一，区分「截止日」和「执行日」，两者不要同时给：',
      '   - 若原文是"在那天做某事"（只提日期、没提具体时刻、也没有"前/之前/截止/截至/以内/之内"等截止词，例如"明天出去看电影""周五整理资料"）→ 填 onDate 为该日期（YYYY-MM-DD），deadline 填 null。',
      '   - 若原文带截止含义（"明天前交周报""周五之前准备答辩""截止到明天"）或写明了具体时刻（"明天下午3点开会"）→ 填 deadline（本地时间，不带 Z），onDate 填 null。',
      '   - deadline 换算：只提日期且是截止语义 → 当天 23:59；提到具体时刻 → 该时刻；只提时刻且该时刻已过 → 顺延到明天；写明起止时间范围时按规则 3.5（deadline 为范围结束时刻）；完全没提日期和时间 → deadline 与 onDate 都填 null。',
      '6. 今日是 ' + formatNow(now) + '，请以下面的日期表为准换算明天/后天/周X/下周X/几月几号：',
      dateTable(now, 10),
      '7. 如果输入不是待办（例如问候、闲聊、只是要求调整排程），返回 {"tasks":[]}。',
      '8. 只输出 JSON，不要输出解释或代码块标记。'
    ].join('\n');
    return [
      { role: 'system', content: sys },
      { role: 'user', content: '用户输入：\n' + String(text == null ? '' : text) }
    ];
  }

  function parseRequest(text, ctx) {
    return {
      task: 'parse',
      messages: buildParseMessages(text, ctx),
      json: true,
      temperature: 0.1,
      maxTokens: 1600,
      timeoutMs: 25000
    };
  }

  /** 校验解析结果 → { ok, tasks, error } */
  function normalizeParseResult(content, ctx) {
    ctx = ctx || {};
    var obj = extractJson(content);
    if (!obj) return { ok: false, error: '模型返回的不是 JSON 对象', tasks: [] };
    if (!Array.isArray(obj.tasks)) return { ok: false, error: '模型返回缺少 tasks 数组', tasks: [] };
    var defImp = ctx.defaultImportance || 'medium';
    var defEst = Math.max(5, Math.round(Number(ctx.defaultEstMin) || 30));
    var tasks = [];
    for (var i = 0; i < obj.tasks.length && tasks.length < 20; i++) {
      var it = obj.tasks[i];
      if (!it || typeof it !== 'object') continue;
      var title = cleanText(it.title, 80);
      if (!title) continue;
      var est = Number(it.estMin != null ? it.estMin : (it.duration != null ? it.duration : it.est));
      if (!isFinite(est) || est <= 0) est = defEst;
      est = Math.max(5, Math.min(1440, Math.round(est / 5) * 5));
      // 执行日（onDate）优先：模型明确给了 onDate 时，忽略 deadline（两者语义互斥，见 prompt 规则 5）
      var onDate = parseOnDateLocal(it.onDate, ctx.now);
      var deadline = onDate ? null : parseDeadlineLocal(it.deadline, ctx.now);
      // 写明了起止时间范围（如「明天下午14点-17点」）→ 生成固定开始时刻 startMin：
      // 时长以范围差值为准，deadline 锚定在范围结束时刻（日期取 onDate / deadline / 今天，已过则顺延到明天）
      var stMin = parseHMStrict(it.start != null ? it.start : it.startTime);
      var enMin = parseHMStrict(it.end != null ? it.end : it.endTime);
      var task;
      if (stMin != null && enMin != null && enMin > stMin) {
        var anchor = onDate ? new Date(onDate) : (deadline ? new Date(deadline) : toDate(ctx.now));
        var endD = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate(), Math.floor(enMin / 60), enMin % 60, 0, 0);
        if (!onDate && !deadline && endD.getTime() <= toDate(ctx.now).getTime()) endD = new Date(endD.getTime() + 86400000);
        est = Math.max(5, Math.round((enMin - stMin) / 5) * 5);
        task = {
          title: title,
          estMin: est,
          importance: looseImportance(it.importance, defImp),
          deadline: endD.toISOString(),
          startMin: stMin
        };
        tasks.push(task);
        continue;
      }
      task = {
        title: title,
        estMin: est,
        importance: looseImportance(it.importance, defImp),
        deadline: deadline
      };
      if (onDate) task.onDate = onDate;
      tasks.push(task);
    }
    if (obj.tasks.length > 0 && !tasks.length) return { ok: false, error: '模型返回的任务都缺少标题', tasks: [] };
    return { ok: true, tasks: tasks };
  }

  /* ---------------- 任务二：AI 对话意图 → 标准指令 ---------------- */
  function buildChatContext(ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var s = ctx.settings || {};
    var lines = [];
    lines.push('当前时间：' + formatNow(now));
    lines.push('未来日期表：');
    lines.push(dateTable(now, 10));
    lines.push('排程设置：工作 ' + (s.workStart || '09:00') + '–' + (s.workEnd || '18:00') +
      '；午休 ' + (s.lunchStart || '12:00') + '–' + (s.lunchEnd || '13:00') +
      '；专注高峰 ' + (s.peakStart || '09:00') + '–' + (s.peakEnd || '11:00') +
      '；周末不排程：' + (s.skipWeekends ? '开' : '关'));

    var tasks = Array.isArray(ctx.tasks) ? ctx.tasks : [];
    var active = tasks.filter(function (t) { return t && !t.done; });
    var placements = (ctx.schedule && ctx.schedule.placements) || {};
    if (active.length) {
      lines.push('当前未完成任务（共 ' + active.length + ' 项）：');
      active.slice(0, 30).forEach(function (t) {
        var p = placements[t.id];
        var estTotal = Number(t.estMin) || 30;
        var doneMin = Math.max(0, Math.round(Number(t.doneMin) || 0));
        var parts = ['「' + t.title + '」', '重要度' + (IMP_LABEL[t.importance] || '中'),
          (doneMin > 0 ? ('已完成 ' + doneMin + ' 分钟，剩余 ' + Math.max(5, estTotal - doneMin) + ' 分钟（原计划 ' + estTotal + ' 分钟）') : ('预计 ' + estTotal + ' 分钟'))];
        parts.push('截止 ' + fmtDeadline(t.deadline, now) + (t.deadline ? '(' + fmtDateTime(new Date(t.deadline)) + ')' : ''));
        if (p && p.timeRange) parts.push('当前排期 ' + (p.dayLabel || '') + ' ' + p.timeRange);
        else if (t.lock) parts.push('已手动固定');
        lines.push('- ' + parts.join(' '));
      });
    } else {
      lines.push('当前没有未完成任务。');
    }

    var events = Array.isArray(ctx.events) ? ctx.events : [];
    if (events.length) {
      lines.push('已设置的固定日程 / 专注时段：');
      events.slice(0, 20).forEach(function (e) {
        var repeatText = '';
        if (e.repeat === 'weekly' && Array.isArray(e.weekdays) && e.weekdays.length) {
          repeatText = '（每周' + e.weekdays.map(function (w) { return WEEK[w].replace(/^周/, ''); }).join('、') + '重复，自 ' + e.date + ' 起）';
        } else {
          repeatText = '（' + e.date + '）';
        }
        lines.push('- ' + pad2(Math.floor(e.startMin / 60)) + ':' + pad2(e.startMin % 60) + '–' +
          pad2(Math.floor(e.endMin / 60)) + ':' + pad2(e.endMin % 60) + ' ' + (e.title || (e.kind === 'focus' ? '专注时段' : '固定日程')) +
          (e.kind === 'focus' ? '（专注）' : '') + repeatText);
      });
    }
    var blocks = Array.isArray(ctx.blocks) ? ctx.blocks : [];
    if (blocks.length) {
      lines.push('已空出的时段：');
      blocks.slice(0, 20).forEach(function (b) {
        lines.push('- ' + b.date + ' ' + pad2(Math.floor(b.startMin / 60)) + ':' + pad2(b.startMin % 60) + '–' +
          pad2(Math.floor(b.endMin / 60)) + ':' + pad2(b.endMin % 60) + ' 空出');
      });
    }
    if (ctx.pendingAsk && ctx.pendingAsk.kind) {
      var pa = ctx.pendingAsk;
      lines.push('上一轮系统追问：' + (pa.kind === 'block-time'
        ? '要空出哪段时间（日期线索：' + (pa.dayRaw || '未说') + '）'
        : '「' + (pa.title || '临时事务') + '」占用几点到几点（日期线索：' + (pa.dayRaw || '未说') + '）'));
      lines.push(      '如果用户这句是在补充时间，请合并成一条完整标准指令；如果用户说算了/不用了/取消，直接回复表示取消。');
    }
    return lines.join('\n');
  }
  function buildChatMessages(message, ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var sys = [
      '你是「悬浮排程助手」的意图理解模块。用户用自然语言提出排程相关的请求，你要把它整理成 1–3 条标准指令，交给本地排程引擎执行（引擎会计算差异并让用户确认），或者对不能排程的话直接回复。只输出 JSON。',
      '',
      buildChatContext(Object.assign({}, ctx, { now: now })),
      '',
      '输出格式（二选一）：',
      'A) 需要改排程 / 查询时：{"kind":"commands","commands":["标准指令", ...]}',
      'B) 闲聊、问候、感谢、无法理解或明显与排程无关时：{"kind":"reply","reply":"直接回复用户的话"}',
      '',
      '标准指令只能使用下面句式（日期必须写成 今天/明天/后天/大后天/周X/下周X/本周X/M月D日 之一，时间用 24 小时制 HH:MM）：',
      '1. 空出时段："<日期> <HH:MM>-<HH:MM> 空出来"；用户没给具体时段就写 "<日期> 空出来"（仅用于单纯要求空出时间、没有具体事项的情况）',
      '2. 临时有事 / 固定日程："<日期> <HH:MM>-<HH:MM> <事项>"；没给时段就写 "<日期> <事项>"（系统会自己追问时间）。事项用用户原话里的简短说法，例如「见客户」「体检」「开周会」；如果事项里没有常见类型词，就在事项前加「临时」（例如「周三 15:00-17:00 临时去银行办贷款」）',
      '3. 留出专注："<日期> <HH:MM>-<HH:MM> 留出专注时间" 或 "<日期> 留出专注时间"',
      '4. 按重要度重新排程："按重要程度重排"',
      '5. 改某个任务的重要度："把「<任务标题>」设为高" / "设为中" / "设为低"（标题必须与上面任务列表里的完全一致）',
      '6. 取消某个空出时段/日程/专注："取消<日期> <HH:MM>-<HH:MM> 的空出" / "取消<日期> 的<事项>" / "取消<日期> 的专注"',
      '7. 查询当天安排或空档："<日期> 还有什么安排" / "<日期> 几点有空"',
      '',
      '要求：',
      '- 用户一次说了多件事，就按顺序给多条标准指令（最多 3 条）。',
      '- 用户说某段时间要去做某事（开会、见客户、体检、临时有事…）时，只用句式 2 记录固定日程，不要再额外输出句式 1 的「空出来」；只有用户单纯要求空出时间、没有具体事项时才用句式 1。',
      '- 严格保留用户给出的数字、时间、事项；用户没说的时间不要自己编造，交给系统追问。',
      '- 日期换算以上面的日期表为准；超过后天优先写「M月D日」（如 1月5日），用户明确说周几时也可用「周X / 下周X」。',
      '- 用户只是提到某个已存在的任务但没给明确动作，或意图含糊时，用 kind=reply 简短澄清或说明你能做什么。',
      '- 不要直接回答排程细节（数量、时间），这些由本地引擎根据真实数据计算。',
      '- 只输出 JSON，不要输出解释或代码块标记。'
    ].join('\n');
    return [
      { role: 'system', content: sys },
      { role: 'user', content: String(message == null ? '' : message) }
    ];
  }

  function chatRequest(message, ctx) {
    return {
      task: 'chat',
      messages: buildChatMessages(message, ctx),
      json: true,
      temperature: 0.1,
      maxTokens: 1200,
      timeoutMs: 25000
    };
  }

  /** 校验对话解析结果 → { ok, kind:'commands', commands } 或 { ok, kind:'reply', reply, note? } */
  function normalizeChatResult(content) {
    var obj = extractJson(content);
    if (!obj) return { ok: false, error: '模型返回的不是 JSON 对象' };
    var kind = String(obj.kind || '').trim().toLowerCase();
    var note = obj.note ? cleanText(obj.note, 200) : '';
    if (kind === 'commands' || kind === 'command' || obj.commands || obj.command) {
      var raw = Array.isArray(obj.commands) ? obj.commands : (Array.isArray(obj.command) ? obj.command : [obj.command != null ? obj.command : obj.commands]);
      var commands = [];
      for (var i = 0; i < raw.length && commands.length < 4; i++) {
        var c = cleanText(raw[i], 160).replace(/^[「『"“]+|[」』"”]+$/g, '').trim();
        if (c) commands.push(c);
      }
      if (!commands.length) return { ok: false, error: '模型没有给出可执行指令' };
      return { ok: true, kind: 'commands', commands: commands, note: note };
    }
    if (kind === 'reply' || kind === 'chat' || kind === 'chitchat' || kind === 'clarify' || kind === 'answer' || kind === 'unclear' || obj.reply) {
      var reply = cleanText(obj.reply, 600);
      if (!reply) return { ok: false, error: '模型回复为空' };
      if (reply.length > 500) reply = reply.slice(0, 500) + '…';
      return { ok: true, kind: 'reply', reply: reply };
    }
    return { ok: false, error: '模型返回的 kind 无法识别' };
  }

  /* ---------------- 任务三：语音识别文本整理 ---------------- */
  function buildPolishMessages(text, ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var sys = [
      '你是中文语音识别后处理助手。把语音识别得到的文本整理成通顺的书面文本，只输出 JSON。',
      '输出格式：{"text":"整理后的文本"}',
      '要求：',
      '1. 修正明显的同音错别字、口语重复和停顿词（嗯、啊、那个、就是说），补全标点；',
      '2. 严格保留原意和所有关键信息：日期、时间、数字、任务名称、地点、人名不得改动或增删；',
      '3. 不要扩写、不要编造用户没说的内容；如果文本已经通顺，只补标点或原样返回；',
      '4. 当前时间 ' + formatNow(now) + '，可据此判断"明天下午三点"这类口语表达，但保持原有说法即可，不要换算成别的日期；',
      '5. 只输出 JSON，不要解释。'
    ].join('\n');
    return [
      { role: 'system', content: sys },
      { role: 'user', content: '语音识别文本：\n' + String(text == null ? '' : text) }
    ];
  }

  function polishRequest(text, ctx) {
    return {
      task: 'polish',
      messages: buildPolishMessages(text, ctx),
      json: true,
      temperature: 0.1,
      maxTokens: 900,
      timeoutMs: 22000
    };
  }

  function normalizePolishResult(content) {
    if (typeof content !== 'string' || !content.trim()) return { ok: false, error: '模型返回为空' };
    var obj = extractJson(content);
    var text = '';
    if (obj && typeof obj.text === 'string') text = cleanText(obj.text, 1000);
    else {
      // 模型没按 JSON 返回时，允许把纯文本当作整理结果（去掉代码块围栏）
      var plain = stripFences(content);
      if (plain.indexOf('{') < 0 && plain.length <= 1000) text = cleanText(plain, 1000);
    }
    if (!text) return { ok: false, error: '模型没有返回有效文本' };
    return { ok: true, text: text };
  }

  /* ---------------- 任务四：截图 OCR 内容 → 日程条目 ---------------- */
  function parseHMStrict(v) {
    var m = /^(\d{1,2})\s*:\s*(\d{2})$/.exec(String(v == null ? '' : v).trim());
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return h * 60 + mi;
  }
  function normalizeDateLocal(v, now) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    var m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
    if (m) {
      var y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return y + '-' + pad2(mo) + '-' + pad2(d);
    }
    if ((m = /^(\d{1,2})月(\d{1,2})[日号]?$/.exec(s)) || (m = /^(\d{1,2})[-/](\d{1,2})$/.exec(s))) {
      var yy = now.getFullYear(), mo2 = +m[1], d2 = +m[2];
      if (mo2 >= 1 && mo2 <= 12 && d2 >= 1 && d2 <= 31) return yy + '-' + pad2(mo2) + '-' + pad2(d2);
    }
    var rel = { '今天': 0, '今日': 0, '明天': 1, '明日': 1, '后天': 2, '大后天': 3 };
    if (Object.prototype.hasOwnProperty.call(rel, s)) {
      var dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + rel[s]);
      return fmtDate(dt);
    }
    return '';
  }
  function buildImageScheduleMessages(ocrText, hint, ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var s = ctx.settings || {};
    var sys = [
      '你是「悬浮排程助手」的截图理解模块。下面会给出一张截图经过 OCR 得到的文字（可能有错别字、顺序错乱或表格被拆成多行），以及用户的补充说明。请判断截图内容并整理成固定日程，只输出 JSON。',
      '',
      '当前时间：' + formatNow(now),
      '未来日期表：',
      dateTable(now, 10),
      '排程设置：工作 ' + (s.workStart || '09:00') + '–' + (s.workEnd || '18:00') +
        '；午休 ' + (s.lunchStart || '12:00') + '–' + (s.lunchEnd || '13:00'),
      '',
      '输出格式：{"kind":"weekly|single|none","items":[...],"note":"可选说明"}',
      '- weekly（每周重复，例如课程表 / 值班表 / 每周固定例会）：items 每项 {"title":"高等数学","weekdays":[1,3],"start":"08:00","end":"09:40"}；weekdays 用 1=周一 … 6=周六、7=周日',
      '- single（一次性日程，例如某次会议 / 活动 / 通知）：items 每项 {"title":"项目评审会","date":"YYYY-MM-DD","start":"14:00","end":"15:30"}',
      '- 截图里没有可用的时间安排时：{"kind":"none","items":[],"note":"原因"}',
      '',
      '要求：',
      '- weekday 只用于每周重复日程；一次性日程必须换算成具体日期 date（以上面的日期表和当前时间为准）。',
      '- 标题用截图原文里的课程名/事项名；明显 OCR 错字可以纠正，但不要编造截图里没有的事项。',
      '- 时间必须是 24 小时制 HH:MM；只有节次（如第1-2节）没有具体时间时，按常见高校作息估算（1-2节 08:00-09:40、3-4节 10:00-11:40、5-6节 14:00-15:40、7-8节 16:00-17:40、9-10节 19:00-20:40），并在 note 里说明是估算。',
      '- 用户的补充说明如果与截图冲突（例如「只排本周一次」「这不是课程表」），以用户说明为准：只排一次时输出 single，并把星期换算成最近一次的具体日期。',
      '- 最多 40 项；没有把握的条目不要输出；只输出 JSON，不要解释或代码块。'
    ].join('\n');
    var user = '截图 OCR 文字：\n' + String(ocrText || '').slice(0, 6000) + '\n\n用户说明：' + (String(hint || '').trim() || '（未填写）');
    return [{ role: 'system', content: sys }, { role: 'user', content: user }];
  }
  function imageScheduleRequest(ocrText, hint, ctx) {
    return {
      task: 'image_parse',
      messages: buildImageScheduleMessages(ocrText, hint, ctx),
      json: true,
      temperature: 0.1,
      maxTokens: 1600,
      timeoutMs: 30000
    };
  }
  /** 8.22：多张截图 + 图注 + 整体说明 → 一次性综合理解 */
  function buildMultiImageMessages(images, hint, ctx) {
    ctx = ctx || {};
    var now = toDate(ctx.now);
    var s = ctx.settings || {};
    var list = (Array.isArray(images) ? images : []).map(function (im, i) {
      return {
        label: String((im && im.label) || ('图' + (i + 1))),
        text: String((im && (im.text != null ? im.text : (im.ocr != null ? im.ocr : im))) || ''),
        caption: String((im && im.caption) || '').trim()
      };
    });
    var sys = [
      '你是「悬浮排程助手」的多截图理解模块。下面会给出多张截图各自经过 OCR 得到的文字（按【图1】【图2】…编号，可能有错别字、顺序错乱或表格被拆成多行）、每张图的用户补充说明（图注）以及用户的整体文字说明。请把全部内容合起来理解，整理成一份统一的固定日程，只输出 JSON。',
      '',
      '当前时间：' + formatNow(now),
      '未来日期表：',
      dateTable(now, 10),
      '排程设置：工作 ' + (s.workStart || '09:00') + '–' + (s.workEnd || '18:00') +
        '；午休 ' + (s.lunchStart || '12:00') + '–' + (s.lunchEnd || '13:00'),
      '',
      '输出格式：{"kind":"weekly|single|none","items":[...],"note":"可选说明"}',
      '- 每周重复（课程表 / 值班表 / 每周固定例会等）：{"title":"高等数学","weekdays":[1,3],"start":"08:00","end":"09:40"}；weekdays 用 1=周一 … 6=周六、7=周日',
      '- 一次性日程（某次会议 / 活动 / 通知）：{"title":"项目评审会","date":"YYYY-MM-DD","start":"14:00","end":"15:30"}',
      '- items 里可以同时包含每周重复和一次性日程（按每项自己的字段判断类型）；都没有时输出 {"kind":"none","items":[],"note":"原因"}',
      '',
      '多图与补充说明的处理要求：',
      '- 把所有截图和文字说明当成同一份材料：跨图重复出现的同一门课/同一件事只输出一次，合并后给出完整星期与时间；',
      '- 用户补充的文字说明（含每张图的图注）优先于截图：截图缺时间或只写了节次时，用说明里给出的时间表换算（例如「第1-2节 8:00-9:40」「周一 8:15-9:50 高等数学」）；说明与截图冲突时以说明为准；',
      '- 截图里有课程名/星期但没写清时间、而用户用文字补了时间或另一张图给了作息时间表时，要把它们合并成一条完整日程；',
      '- 说明里如果只是指令（如「空出时间」「别排任务」「提醒我」「这是每周的课表，请绕开」），不要把它当成日程条目；',
      '- 只有节次没有具体时间时，按常见高校作息估算（1-2节 08:00-09:40、3-4节 10:00-11:40、5-6节 14:00-15:40、7-8节 16:00-17:40、9-10节 19:00-20:40），并在 note 里说明是估算；',
      '- 标题用原文里的课程名/事项名；明显 OCR 错字可以纠正，但不要编造材料里没有的事项；',
      '- 时间必须是 24 小时制 HH:MM；最多 40 项；没有把握的条目不要输出；只输出 JSON，不要解释或代码块。'
    ].join('\n');
    var userLines = [];
    list.forEach(function (im) {
      userLines.push('【' + im.label + '】OCR 文字：');
      userLines.push((im.text || '').slice(0, 2500) || '（无文字）');
      if (im.caption) userLines.push(im.label + ' 的补充说明：' + im.caption.slice(0, 300));
      userLines.push('');
    });
    userLines.push('用户整体说明：' + (String(hint || '').trim() || '（未填写）'));
    return [{ role: 'system', content: sys }, { role: 'user', content: userLines.join('\n') }];
  }
  function multiImageScheduleRequest(images, hint, ctx) {
    return {
      task: 'image_parse',
      messages: buildMultiImageMessages(images, hint, ctx),
      json: true,
      temperature: 0.1,
      maxTokens: 2400,
      timeoutMs: 45000
    };
  }
  /** 校验截图理解结果 → { ok, kind:'weekly'|'single'|'none', items:[], note } */
  function normalizeImageScheduleResult(content, ctx) {
    var obj = extractJson(content);
    if (!obj) return { ok: false, error: '模型返回的不是 JSON 对象' };
    var now = toDate(ctx && ctx.now);
    var note = obj.note ? cleanText(obj.note, 200) : '';
    var kind = String(obj.kind || '').trim().toLowerCase();
    if (kind === 'none' || kind === 'other' || kind === 'text') return { ok: true, kind: 'none', items: [], note: note };
    if (kind !== 'weekly' && kind !== 'single') kind = '';
    var raw = Array.isArray(obj.items) ? obj.items : (obj.item ? [obj.item] : []);
    // 既没给 kind 也没有 items 列表：多半不是约定的 JSON（如 {"foo":1}），按格式异常交给本地规则
    if (!kind && !raw.length) return { ok: false, error: '模型返回格式无法识别' };
    var items = [];
    for (var i = 0; i < raw.length && items.length < 40; i++) {
      var it = raw[i];
      if (!it || typeof it !== 'object') continue;
      var title = cleanText(it.title || it.name || it.course, 30).replace(/[（(]\s*[)）]\s*$/, '').trim();
      if (!title) continue;
      var st = parseHMStrict(it.start != null ? it.start : it.startTime);
      var en = parseHMStrict(it.end != null ? it.end : it.endTime);
      if (st == null || en == null) {
        var rg = /^(\d{1,2}:\d{2})\s*[-~–—至到]\s*(\d{1,2}:\d{2})$/.exec(String(it.time || it.range || '').trim());
        if (rg) { st = parseHMStrict(rg[1]); en = parseHMStrict(rg[2]); }
      }
      if (st == null || en == null || en <= st || en > 1440) continue;
      var rawWd = Array.isArray(it.weekdays) ? it.weekdays : (it.weekday != null ? [it.weekday] : []);
      var hasWd = rawWd.length > 0 || it.weekday != null;
      var normDate = normalizeDateLocal(it.date, now);
      // 逐项判断类型（8.22）：同一份结果里可同时有每周重复与一次性日程
      var itemKind = kind;
      if (!itemKind) itemKind = (hasWd || !normDate) ? 'weekly' : 'single';
      else if (hasWd) itemKind = 'weekly';
      else if (normDate) itemKind = 'single';
      if (itemKind === 'weekly') {
        var wds = [];
        rawWd.forEach(function (w) {
          var n = parseInt(w, 10);
          if (n === 7) n = 0;
          if (n >= 0 && n <= 6 && wds.indexOf(n) < 0) wds.push(n);
        });
        if (!wds.length) continue;
        items.push({ title: title, weekdays: wds.sort(), startMin: st, endMin: Math.min(1439, en), repeat: true, source: 'llm' });
      } else {
        var date = normDate;
        if (!date) continue;
        items.push({ title: title, weekdays: [], date: date, startMin: st, endMin: Math.min(1439, en), repeat: false, source: 'llm' });
      }
    }
    if (!items.length) {
      if (kind === 'single' || kind === 'weekly') return { ok: false, error: '模型没有给出有效的日程时间' };
      return { ok: true, kind: 'none', items: [], note: note };
    }
    return { ok: true, kind: items.some(function (x) { return x.repeat; }) ? 'weekly' : 'single', items: items, note: note };
  }

  return {
    buildParseMessages: buildParseMessages,
    parseRequest: parseRequest,
    normalizeParseResult: normalizeParseResult,
    buildChatMessages: buildChatMessages,
    chatRequest: chatRequest,
    normalizeChatResult: normalizeChatResult,
    buildPolishMessages: buildPolishMessages,
    polishRequest: polishRequest,
    normalizePolishResult: normalizePolishResult,
    buildImageScheduleMessages: buildImageScheduleMessages,
    imageScheduleRequest: imageScheduleRequest,
    buildMultiImageMessages: buildMultiImageMessages,
    multiImageScheduleRequest: multiImageScheduleRequest,
    normalizeImageScheduleResult: normalizeImageScheduleResult,
    extractJson: extractJson,
    parseDeadlineLocal: parseDeadlineLocal,
    parseOnDateLocal: parseOnDateLocal,
    looseImportance: looseImportance,
    formatNow: formatNow,
    dateTable: dateTable
  };
});
