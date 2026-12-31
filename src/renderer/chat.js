/*
 * AI 排程对话（纯逻辑，规则式本地意图解析，后续可替换为大模型）
 * 输入：用户消息 + 当前状态（tasks/events/blocks/settings/schedule/pendingAsk）
 * 输出：回复文本；需要改排程时给出「待确认方案」——只有用户确认后才生效
 *
 * 支持意图：
 *   block      空出时段     「明天下午2-4点空出来，别排任务」
 *   event      临时有事     「临时周四14:00-15:30见客户，帮我重排」
 *   focus      留出专注     「明天上午留出专注时间」
 *   reorder    按重要度重排 「按重要程度重排，重要的先做」
 *   importance 对话改重要度 「把阅读行业报告改成高优先级」
 *   cancel     取消时段/日程「取消明天下午的空出」「周四见客户取消了」
 *   query      查询安排     「今天还有什么安排」「明天几点有空」
 *
 * 多轮澄清：
 *   信息不全（如没说几点）时回复带 ask 对象，由界面保存到 state.pendingAsk；
 *   用户下一条只补充时间时，自动拼接上一条的日期与事项继续处理。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./scheduler.js'), require('./parser.js'), require('./health.js'), require('./image-schedule.js'));
  } else {
    root.Chat = factory(root.Scheduler, root.Parser, root.ScheduleHealth, root.ImageSchedule);
  }
})(typeof self !== 'undefined' ? self : this, function (Scheduler, Parser, ScheduleHealth, ImageSchedule) {
  'use strict';

  var WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var IMP_LABEL = { high: '高', medium: '中', low: '低' };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function fm(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function dayKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function uid(prefix) { return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function fmtDur(min) {
    min = Math.max(0, Math.round(Number(min) || 0));
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? (h + ' 小时 ' + m + ' 分钟') : (h + ' 小时');
  }

  function dayLabel(date, now) {
    var diff = Math.round((startOfDay(date) - startOfDay(now)) / 86400000);
    var base = diff === 0 ? '今天' : diff === 1 ? '明天' : diff === 2 ? '后天' : WEEK_CN[date.getDay()];
    return base + '(' + (date.getMonth() + 1) + '/' + date.getDate() + ')';
  }
  function nowMinute(now) { return now.getHours() * 60 + now.getMinutes(); }

  var EVENT_WORDS = [
    ['见客户', '见客户'], ['客户', '见客户'], ['开会', '开会'], ['会议', '开会'],
    ['面试', '面试'], ['看病', '看病'], ['体检', '体检'], ['复诊', '复诊'], ['手术', '手术'],
    ['医院', '看病'], ['出差', '出差'], ['聚餐', '聚餐'], ['约会', '约会'], ['预约', '预约'],
    ['接送', '接送'], ['培训', '培训'], ['办事', '办事'], ['出门', '外出'],
    ['请假', '请假'], ['加班', '加班'], ['家长会', '家长会'], ['接孩子', '接孩子'],
    ['饭局', '聚餐'], ['聚会', '聚会'], ['赶车', '赶车'], ['航班', '赶车'], ['高铁', '赶车']
  ];
  var EVENT_RE = /临时|有事|见客户|客户|开会|会议|面试|看病|医院|体检|出差|聚餐|约了|约会|预约|要去|得去|接送|办事|培训|出门|请假|加班|家长会|接孩子|饭局|聚会|赶车|航班|高铁|手术|复诊/;
  var BLOCK_RE = /空出|空出来|别排|不排|不要排|别安排|不要安排|别给我排|不要给我排|不安排|留空|别占用|不要占用|不做事|不工作|别占|空着/;
  var FOCUS_RE = /专注|深度工作|心流|不打扰|免打扰/;
  var REORDER_RE = /重排|重新排|重新安排|重新规划|按重要|重要度|按优先级|重要的先|优先做重要|调整顺序|排一下/;
  var CHANGE_VERB = /设为|改为|改成|调成|调到|标为|标记为|变成|换成|提到|提成|升为|升到|降为|降到|调高|调低|提高|降低|升级|降级|改高|改低/;
  var CANCEL_RE = /取消|删掉|删除|去掉|移除|撤销|不用了|不需要了|不要了/;
  var QUERY_RE = /(还有|还剩下?|剩下|剩|排了|有哪些|有什么|几点|什么时候|哪些时间|多少).{0,8}(安排|任务|日程|事|空|时间|忙)|几点有空|什么时候有空|有空吗|有空不|忙不忙|忙吗|排程(情况|怎么样|如何)|安排得怎么样/;

  function eventTitle(msg, dayTok, range) {
    for (var i = 0; i < EVENT_WORDS.length; i++) {
      if (msg.indexOf(EVENT_WORDS[i][0]) >= 0) return EVENT_WORDS[i][1];
    }
    // 没有常见关键词时，从原话里剥离日期/时段/口头词，保留用户自己的事项名
    var s = ' ' + String(msg || '') + ' ';
    var tokens = [];
    if (dayTok && dayTok.raw) tokens.push(dayTok.raw);
    if (range && range.raw) tokens.push(String(range.raw).replace(/^(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\s*/, ''));
    tokens.push('临时', '帮我', '帮忙', '重排', '重新排', '重新安排', '那段时间', '这段时间', '那会', '空出来', '空出', '别排任务', '别排', '别安排', '一下', '因为', '然后', '所以', '时候', '期间');
    tokens.forEach(function (t) { if (t) s = s.split(t).join(' '); });
    s = s.replace(/[零一二两三四五六七八九十百\d]+\s*(?:点钟|点半|点|时|分|个?小时|分钟)/g, ' ')
      .replace(/(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|要去|去|要|在|有个|有|的|了|和|跟|与|到|从|至)/g, ' ')
      .replace(/[，,。.、；;：:!！?？~～\-—…]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (s.length >= 2 && s.length <= 12) return s;
    return '临时事务';
  }

  function targetImportance(n) {
    if (/(调高|提高|升级|升为|升到|改高|设为高|改为高|改成高|变成高|提到高)/.test(n)) return 'high';
    if (/(调低|降低|降级|降为|降到|改低|设为低|改为低|改成低|变成低|降到低)/.test(n)) return 'low';
    if (/(设为中|改为中|改成中|调成中|调到中|变成中|调为中)/.test(n)) return 'medium';
    var imp = Parser.extractImportance(n);
    return imp ? imp.importance : null;
  }

  function isCancelMsg(n) {
    if (!CANCEL_RE.test(n)) return false;
    if (CHANGE_VERB.test(n) && targetImportance(n)) return false;
    // 带具体时间的取消（如「取消周三 08:00-09:40 的高等数学」）直接按取消已有日程处理
    if (/\d{1,2}\s*:\s*\d{2}/.test(n)) return true;
    return BLOCK_RE.test(n) || FOCUS_RE.test(n) || EVENT_RE.test(n) || /日程|安排|时段|行程|计划|课程|课表|每周|值班|上课|课/.test(n);
  }

  function buildSummary(changes, newSch, effect, health) {
    var danger = health ? health.counts.danger : 0;
    var warn = health ? health.counts.warn : 0;
    var riskText = danger > 0 ? ('⚠ ' + danger + ' 项风险') : (warn > 0 ? ('⚠ ' + warn + ' 项提醒') : '截止未受影响');
    if (!changes.length) {
      return '排程无变化' + (danger > 0 || warn > 0 ? ' · ' + riskText : '') + (effect ? ' · 确认后' + effect : ' · 确认后生效');
    }
    return '改动 ' + changes.length + ' 项 · ' + riskText;
  }

  function makePlan(intent, reply, nextState, newSch, oldSch, meta, now, prev) {
    meta = meta || {};
    var nowMs = now ? new Date(now).getTime() : Date.now();
    var changes = Scheduler.diffSchedules(oldSch, newSch, nextState.tasks);
    var health = ScheduleHealth.analyze(newSch, nextState.tasks, nextState.settings || {}, nextState.events || [], nextState.blocks || [], nowMs);
    var addedRisks = health.issues;
    if (prev && oldSch) {
      var prevHealth = ScheduleHealth.analyze(oldSch, prev.tasks || [], prev.settings || {}, prev.events || [], prev.blocks || [], nowMs);
      addedRisks = ScheduleHealth.newIssues(prevHealth, health);
    }
    var advice = '';
    if (addedRisks.length) {
      var msgs = addedRisks.slice(0, 3).map(function (i) { return i.message; });
      advice = '\n⚠ 注意：' + msgs.join('；') + (addedRisks.length > 3 ? ' 等 ' + addedRisks.length + ' 项' : '') + '。';
      if (addedRisks.some(function (i) { return /deadline|overdue|unplaced/.test(i.code); })) {
        advice += '可调整截止时间、拆分任务，或把部分任务延后。';
      } else {
        advice += '可把部分任务延后或减少当天安排。';
      }
    }
    var risks = health.issues.map(function (i) {
      return { key: i.key, code: i.code, level: i.level, taskId: i.taskId || null, taskIds: i.taskIds || null, title: i.title || '', message: i.message };
    });
    return {
      id: uid('plan'),
      intent: intent,
      reply: reply + advice,
      advice: advice,
      summary: buildSummary(changes, newSch, meta.effect, health),
      changes: changes,
      risk: health.counts.danger,
      risks: risks,
      state: nextState,
      schedule: newSch,
      meta: meta
    };
  }

  /* 由方案生成对话返回：回复文本带上本次新出现的风险提醒 */
  function finish(intent, baseReply, nextState, newSch, oldSch, meta, now, prev) {
    var plan = makePlan(intent, baseReply, nextState, newSch, oldSch, meta, now, prev);
    return { intent: intent, reply: plan.reply, plan: plan };
  }

  var HELP = [
    '我可以帮你这样改排程：',
    '· 空出时段：「明天下午 2–4 点空出来，别排任务」',
    '· 临时有事：「周四 14:00–15:30 见客户，帮我重排」',
    '· 按重要度重排：「按重要程度重排，重要的先做」',
    '· 留出专注：「明天上午留出专注时间」',
    '· 调整重要度：「把阅读行业报告改成高优先级」',
    '· 取消已设时段：「取消明天下午的空出」',
    '· 查看安排：「今天还有什么安排」「明天几点有空」',
    '所有调整都会先给出差异预览，确认后才生效，可随时撤销。'
  ].join('\n');

  /* ---------------- 取消空出时段 / 固定日程 ---------------- */
  function handleCancel(normalized, dayTok, range, state, oldSch, now) {
    var settings = state.settings || {};
    var tasks = state.tasks || [];
    var events = (state.events || []).slice();
    var blocks = (state.blocks || []).slice();
    var wantFocus = FOCUS_RE.test(normalized);
    var wantBlock = BLOCK_RE.test(normalized) && !wantFocus;
    var targetKey = dayTok ? dayKey(dayTok.date) : null;

    function isWeeklyUnit(u) { return !!(u && u.repeat === 'weekly' && Array.isArray(u.weekdays) && u.weekdays.length); }
    function weekdayHit(u, key) { return isWeeklyUnit(u) && u.weekdays.indexOf(Scheduler.weekdayOfKey(key)) >= 0; }
    function inScope(u) {
      if (!u) return false;
      if (isWeeklyUnit(u)) {
        if (targetKey) {
          if (!weekdayHit(u, targetKey)) return false;
          if (range && !(u.startMin < range.endMin && u.endMin > range.startMin)) return false;
          return true;
        }
        if (range) return u.startMin < range.endMin && u.endMin > range.startMin;
        return true;
      }
      if (targetKey && u.date !== targetKey) return false;
      if (range && !(u.startMin < range.endMin && u.endMin > range.startMin)) return false;
      return true;
    }
    function descOf(u, kind) {
      if (isWeeklyUnit(u)) {
        var wds = u.weekdays.map(function (w) { return WEEK_CN[w].replace(/^周/, ''); }).join('、');
        if (kind === 'block') return '每周' + wds + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + ' 空出时段';
        return '每周' + wds + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + '「' + (u.title || '固定日程') + '」';
      }
      var dk = String(u.date || '').split('-');
      var md = dk.length === 3 ? (parseInt(dk[1], 10) + '/' + parseInt(dk[2], 10)) : '';
      if (kind === 'block') return md + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + ' 空出时段';
      return md + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + '「' + (u.title || (u.kind === 'focus' ? '专注时段' : '固定日程')) + '」';
    }

    var removedEvents = [], removedBlocks = [];
    if (wantBlock) {
      removedBlocks = blocks.filter(inScope);
    } else {
      removedEvents = events.filter(function (u) {
        if (!inScope(u)) return false;
        return wantFocus ? u.kind === 'focus' : u.kind !== 'focus';
      });
    }

    if (!removedEvents.length && !removedBlocks.length) {
      var existing = [];
      blocks.forEach(function (b) { existing.push(descOf(b, 'block')); });
      events.forEach(function (e) { existing.push(descOf(e, 'event')); });
      var what = wantBlock ? '空出时段' : (wantFocus ? '专注时段' : '固定日程');
      return {
        intent: 'cancel', plan: null,
        reply: '没有找到要取消的' + what + '。' +
          (existing.length ? '当前已设置：' + existing.join('、') + '。' : '当前没有设置任何空出时段或固定日程。')
      };
    }

    var removeEvIds = {}, removeBlkIds = {};
    removedEvents.forEach(function (u) { removeEvIds[u.id] = true; });
    removedBlocks.forEach(function (u) { removeBlkIds[u.id] = true; });
    var removedDescs = [];
    var keepNotes = [];
    var targetWd = targetKey ? Scheduler.weekdayOfKey(targetKey) : -1;
    var nextEvents = [];
    events.forEach(function (u) {
      if (!removeEvIds[u.id]) { nextEvents.push(u); return; }
      // 每周重复日程：说「取消周三的课」只移除周三，其余星期保留
      if (isWeeklyUnit(u) && targetWd >= 0 && u.weekdays.indexOf(targetWd) >= 0 && u.weekdays.length > 1) {
        var rest = u.weekdays.filter(function (w) { return w !== targetWd; });
        nextEvents.push(Object.assign({}, u, { weekdays: rest }));
        removedDescs.push('每周' + WEEK_CN[targetWd].replace(/^周/, '') + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + '「' + (u.title || '固定日程') + '」');
        keepNotes.push('每周' + rest.map(function (w) { return WEEK_CN[w].replace(/^周/, ''); }).join('、') + ' ' + fm(u.startMin) + '–' + fm(u.endMin) + '仍保留');
      } else if (isWeeklyUnit(u) && targetWd >= 0 && u.weekdays.indexOf(targetWd) >= 0 && u.weekdays.length === 1) {
        removedDescs.push(descOf(u, 'event'));
      } else {
        removedDescs.push(descOf(u, 'event'));
      }
    });
    var nextBlocks = blocks.filter(function (u) { return !removeBlkIds[u.id]; });
    removedBlocks.forEach(function (b) { removedDescs.push(descOf(b, 'block')); });
    var nextState = { tasks: tasks, events: nextEvents, blocks: nextBlocks, settings: settings };
    var newSch = Scheduler.scheduleWithProtection({ tasks: tasks, events: nextEvents, blocks: nextBlocks, settings: settings, now: now }, oldSch);
    var reply = '已取消 ' + removedDescs.join('、') + (keepNotes.length ? '（' + keepNotes.join('；') + '）' : '') + '，原时段恢复可排，任务会按重要程度重新排入。';
    return finish('cancel', reply, nextState, newSch, oldSch, { effect: '取消对应时段' }, now, state);
  }

  /* ---------------- 对话改任务重要度 ---------------- */
  function cleanTitleText(s) {
    return String(s || '').replace(/[\s「」『』"'“”‘’()（）【】\[\]，,。.、:：;；!！?？]/g, '');
  }
  function lcsLen(a, b) {
    var m = a.length, n = b.length;
    if (!m || !n) return 0;
    var prev = [], cur = [], i, j, best = 0;
    for (j = 0; j <= n; j++) { prev.push(0); cur.push(0); }
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        cur[j] = a.charAt(i - 1) === b.charAt(j - 1) ? prev[j - 1] + 1 : 0;
        if (cur[j] > best) best = cur[j];
      }
      var tmp = prev; prev = cur; cur = tmp;
      for (j = 0; j <= n; j++) cur[j] = 0;
    }
    return best;
  }
  function pickTaskByText(msg, tasks) {
    var pool = (tasks || []).filter(function (t) { return t && t.title; });
    if (!pool.length) return null;
    var nmsg = cleanTitleText(msg);
    var q = /[「『"“]([^」』"”]{1,40})[」』"”]/.exec(msg);
    if (q) {
      var qt = cleanTitleText(q[1]);
      var hit = pool.filter(function (t) {
        var tt = cleanTitleText(t.title);
        return tt && (tt.indexOf(qt) >= 0 || qt.indexOf(tt) >= 0);
      });
      if (hit.length) { hit.sort(function (a, b) { return b.title.length - a.title.length; }); return hit[0]; }
    }
    var contained = pool.filter(function (t) {
      var tt = cleanTitleText(t.title);
      return tt && nmsg.indexOf(tt) >= 0;
    });
    if (contained.length) { contained.sort(function (a, b) { return b.title.length - a.title.length; }); return contained[0]; }
    var best = null, bestLen = 1;
    pool.forEach(function (t) {
      var l = lcsLen(cleanTitleText(t.title), nmsg);
      if (l > bestLen) { bestLen = l; best = t; }
    });
    return best;
  }
  function handleImportanceChange(normalized, state, oldSch, now) {
    var settings = state.settings || {};
    var tasks = state.tasks || [];
    var target = targetImportance(normalized);
    var task = pickTaskByText(normalized, tasks);
    if (!task) {
      var active = tasks.filter(function (t) { return t && !t.done; });
      return {
        intent: 'importance', plan: null,
        reply: active.length
          ? '没找到要调整的任务。当前待办：' + active.slice(0, 6).map(function (t) { return '「' + t.title + '」'; }).join('、') +
            '，可以说「把「' + active[0].title + '」设为高」。'
          : '目前没有待办任务，先添加一条再调整重要度吧。'
      };
    }
    if (task.done) return { intent: 'importance', plan: null, reply: '「' + task.title + '」已完成，不需要再调整重要度。' };
    var oldImp = task.importance || 'medium';
    if (oldImp === target) {
      return { intent: 'importance', plan: null, reply: '「' + task.title + '」已经是' + IMP_LABEL[target] + '重要度，排程无需调整。' };
    }
    var nextTasks = tasks.map(function (t) { return t.id === task.id ? Object.assign({}, t, { importance: target }) : t; });
    var events = state.events || [], blocks = state.blocks || [];
    var nextState = { tasks: nextTasks, events: events, blocks: blocks, settings: settings };
    var newSch = Scheduler.scheduleWithProtection({ tasks: nextTasks, events: events, blocks: blocks, settings: settings, now: now }, oldSch);
    var reply = '已把「' + task.title + '」的重要度从 ' + IMP_LABEL[oldImp] + ' 改为 ' + IMP_LABEL[target] + '，并按新重要度重新排程。';
    return finish('importance', reply, nextState, newSch, oldSch, { effect: '更新重要度' }, now, state);
  }

  /* ---------------- 查询安排（纯问答，不改排程） ---------------- */
  function answerQuery(dayTok, state, now) {
    var settings = state.settings || {};
    var baseDate = dayTok ? dayTok.date : startOfDay(now);
    var key = dayKey(baseDate);
    var label = dayLabel(baseDate, now);
    var built = Scheduler.buildDays(now, settings, state.events || [], state.blocks || []);
    var day = null;
    for (var i = 0; i < built.days.length; i++) if (built.days[i].key === key) { day = built.days[i]; break; }
    if (!day) {
      return {
        intent: 'query', plan: null,
        reply: '我目前只排到未来 ' + built.days.length + ' 天内的安排，' + label + ' 超出了这个范围。可以问我今天或明天还有哪些安排。'
      };
    }
    var tasks = state.tasks || [];
    var taskById = {};
    tasks.forEach(function (t) { taskById[t.id] = t; });
    var sch = state.schedule || Scheduler.schedule({ tasks: tasks, events: state.events || [], blocks: state.blocks || [], settings: settings, now: now });
    var items = [];
    Object.keys(sch.placements || {}).forEach(function (id) {
      var p = sch.placements[id];
      if (p.dayKey === key && taskById[id]) items.push({ p: p, t: taskById[id] });
    });
    items.sort(function (a, b) { return a.p.startMin - b.p.startMin; });

    var lines = [];
    if (items.length) {
      lines.push(label + ' 共 ' + items.length + ' 项任务：');
      items.forEach(function (it) {
        lines.push('· ' + it.p.timeRange + ' ' + it.t.title + '（' + (IMP_LABEL[it.t.importance] || '中') + '）');
      });
    } else {
      lines.push(label + ' 还没有排任务。');
    }
    var evs = Scheduler.unitsOnDay(state.events || [], key).sort(function (a, b) { return a.startMin - b.startMin; });
    if (evs.length) {
      lines.push('固定日程：' + evs.map(function (e) {
        return (e.kind === 'focus' ? (e.title || '专注时段') : (e.title || '固定日程')) + ' ' + fm(e.startMin) + '–' + fm(e.endMin) +
          (e.repeat === 'weekly' ? '（每周）' : '');
      }).join('、'));
    }
    var bls = Scheduler.unitsOnDay(state.blocks || [], key).sort(function (a, b) { return a.startMin - b.startMin; });
    if (bls.length) lines.push('空出时段：' + bls.map(function (b) { return fm(b.startMin) + '–' + fm(b.endMin); }).join('、'));
    if (day.free.length) {
      var freeMin = 0;
      var spans = day.free.map(function (iv) { freeMin += iv.endMin - iv.startMin; return fm(iv.startMin) + '–' + fm(iv.endMin); });
      lines.push('空闲可排：' + spans.join('、') + '（共 ' + fmtDur(freeMin) + '）');
    } else {
      lines.push('当天已没有剩余可排时段。');
    }
    var unplaced = (sch.unplaced || []);
    if (unplaced.length) lines.push('另有 ' + unplaced.length + ' 项暂时排不下：' + unplaced.map(function (u) { return u.title; }).join('、'));
    return { intent: 'query', plan: null, reply: lines.join('\n') };
  }

  /* ---------------- 主解析（不含多轮上下文） ---------------- */
  function corePlan(message, state, now) {
    state = state || {};
    var msg = String(message || '').trim();
    var settings = state.settings || {};
    var tasks = state.tasks || [];
    var events = (state.events || []).slice();
    var blocks = (state.blocks || []).slice();
    var oldSch = state.schedule || Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, null);

    if (!msg) return { intent: 'fallback', reply: '说点什么吧，比如「明天下午 2–4 点空出来」。', plan: null };

    var normalized = Parser.normalize(msg);
    var dayTok = Parser.parseDayToken(normalized, now);
    var range = Parser.parseTimeRange(normalized, settings);

    /* 0) 取消已设置的空出时段 / 固定日程 / 专注时段 */
    if (isCancelMsg(normalized)) {
      return handleCancel(normalized, dayTok, range, state, oldSch, now);
    }

    /* 0.5) 调整某个任务的重要程度 */
    if (CHANGE_VERB.test(normalized) && targetImportance(normalized)) {
      return handleImportanceChange(normalized, state, oldSch, now);
    }

    /* 1) 空出时段 */
    if (BLOCK_RE.test(normalized)) {
      var intent = 'block';
      if (!range) {
        return {
          intent: intent, plan: null,
          reply: '好的，想空出哪一天、哪个时段？比如「明天下午 2–4 点空出来，别排任务」。',
          ask: { kind: 'block-time', dayRaw: dayTok ? dayTok.raw : '' }
        };
      }
      var bDate = dayTok ? dayTok.date : startOfDay(now);
      var note = '';
      if (!dayTok && range.endMin <= nowMinute(now)) {
        bDate = addDays(startOfDay(now), 1);
        note = '（今天该时段已过，按明天计算）';
      }
      if (!dayTok && range.startMin < nowMinute(now) && range.endMin > nowMinute(now)) {
        range = { startMin: Math.ceil((nowMinute(now) + 1) / 5) * 5, endMin: range.endMin, raw: range.raw };
      }
      var block = {
        id: uid('blk'), label: '空出时段', date: dayKey(bDate),
        startMin: range.startMin, endMin: range.endMin
      };
      blocks = blocks.concat([block]);
      var nextState = { tasks: tasks, events: events, blocks: blocks, settings: settings };
      var newSch = Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, oldSch);
      var reply = '已把 ' + dayLabel(bDate, now) + ' ' + fm(range.startMin) + '–' + fm(range.endMin) +
        ' 空出来' + note + '，该时段不排任何任务；冲突任务会按重要程度顺延重排。';
      return finish(intent, reply, nextState, newSch, oldSch, { block: block, effect: '记录空出时段' }, now, state);
    }

    /* 2) 临时有事 / 固定日程 */
    if (EVENT_RE.test(normalized)) {
      var intent2 = 'event';
      var title = eventTitle(normalized, dayTok, range);
      var startMin, endMin;
      // 只有半个时间段（如「下午」）而文本里有精确时刻（「下午2点半见客户」）→ 用精确时刻，不把整个下午都占掉
      var eventSingle = Parser.parseSingleTime(normalized);
      var rangeIsCoarse = range && !/\d|点|时/.test(String(range.raw || '').replace(/凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里/g, ''));
      if (range && !(rangeIsCoarse && eventSingle && !eventSingle.isRangeTail)) {
        startMin = range.startMin; endMin = range.endMin;
      } else {
        var single = eventSingle;
        if (!single || single.isRangeTail) {
          return {
            intent: intent2, plan: null,
            reply: '收到，' + (dayTok ? dayTok.raw : '') + '「' + title + '」大概占用几点到几点？例如「' +
              (dayTok ? dayTok.raw : '明天') + ' 14:00–15:30 ' + title + '」，我再帮你重排冲突任务。',
            ask: { kind: 'event-time', title: title, dayRaw: dayTok ? dayTok.raw : '' }
          };
        }
        startMin = single.minute;
        endMin = Math.min(startMin + 60, 23 * 60);
      }
      if (endMin <= startMin) {
        return { intent: intent2, plan: null, reply: '时间范围有点不对（结束要晚于开始），能再说一次吗？比如「周四 14:00–15:30 见客户」。' };
      }
      var eDate = dayTok ? dayTok.date : startOfDay(now);
      var note2 = '';
      if (!dayTok && endMin <= nowMinute(now)) {
        eDate = addDays(startOfDay(now), 1);
        note2 = '（今天该时段已过，按明天计算）';
      }
      var ev = {
        id: uid('evt'), title: title, date: dayKey(eDate),
        startMin: startMin, endMin: endMin, kind: 'event'
      };
      events = events.concat([ev]);
      var nextState2 = { tasks: tasks, events: events, blocks: blocks, settings: settings };
      var newSch2 = Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, oldSch);
      var reply2 = '已把 ' + dayLabel(eDate, now) + ' ' + fm(startMin) + '–' + fm(endMin) + '「' + title + '」记为固定日程' +
        note2 + '，冲突任务已按重要程度重排。';
      return finish(intent2, reply2, nextState2, newSch2, oldSch, { event: ev, effect: '记录固定日程' }, now, state);
    }

    /* 3) 留出专注时段 */
    if (FOCUS_RE.test(normalized)) {
      var intent3 = 'focus';
      var workStart = Scheduler.parseHM(settings.workStart, 540);
      var workEnd = Scheduler.parseHM(settings.workEnd, 1080);
      var peakStart = Scheduler.parseHM(settings.peakStart, 540);
      var peakEnd = Scheduler.parseHM(settings.peakEnd, 660);
      var fDate = dayTok ? dayTok.date : addDays(startOfDay(now), 1);
      var fStart, fEnd;
      if (range) {
        fStart = range.startMin; fEnd = range.endMin;
      } else {
        var dur = 90;
        var m = /(\d+(?:\.\d+)?)\s*个?\s*小时/.exec(normalized);
        if (m) dur = Math.round(parseFloat(m[1]) * 60);
        fStart = Math.max(peakStart, workStart);
        fEnd = Math.min(fStart + dur, Math.min(peakEnd + 60, workEnd));
        if (fEnd - fStart < 30) { fStart = workStart; fEnd = Math.min(workStart + dur, workEnd); }
      }
      var fev = {
        id: uid('focus'), title: '专注时段', date: dayKey(fDate),
        startMin: fStart, endMin: fEnd, kind: 'focus'
      };
      events = events.concat([fev]);
      var nextState3 = { tasks: tasks, events: events, blocks: blocks, settings: settings };
      var newSch3 = Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, oldSch);
      var reply3 = '已在 ' + dayLabel(fDate, now) + ' ' + fm(fStart) + '–' + fm(fEnd) + ' 预留专注时段（不排任务），需要排的任务会避开它。';
      return finish(intent3, reply3, nextState3, newSch3, oldSch, { event: fev, effect: '记录专注时段' }, now, state);
    }

    /* 4) 按重要程度重排 */
    if (REORDER_RE.test(normalized)) {
      var intent4 = 'reorder';
      var nextState4 = { tasks: tasks, events: events, blocks: blocks, settings: settings };
      var newSch4 = Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, oldSch);
      var changes4 = Scheduler.diffSchedules(oldSch, newSch4, tasks);
      var reply4;
      if (changes4.length === 0) {
        reply4 = '当前排程已经是按重要程度排好的：高优占精力高峰（' + fm(Scheduler.parseHM(settings.peakStart, 540)) + '–' +
          fm(Scheduler.parseHM(settings.peakEnd, 660)) + '）、临近截止插队、低优顺延让位，不需要调整。';
        return { intent: intent4, reply: reply4, plan: null };
      }
      reply4 = '已按重要程度重新计算排程（高优优先占精力高峰、临近截止插队、低优待命）。';
      return finish(intent4, reply4, nextState4, newSch4, oldSch, { effect: '重新排程' }, now, state);
    }

    /* 5) 查询安排 */
    if (QUERY_RE.test(normalized)) {
      return answerQuery(dayTok, state, now);
    }

    /* 6) 识别不了 → 给出能力范围 */
    if (/帮|怎么|能|可以|排程|计划/.test(normalized) && normalized.length <= 6) {
      return { intent: 'fallback', reply: HELP, plan: null };
    }
    return {
      intent: 'fallback', plan: null,
      reply: '这句话我还不太会处理。' + HELP
    };
  }

  /* ---------------- 多轮澄清：把补充信息拼回上一条 ---------------- */
  function reaskText(ctx) {
    if (ctx.kind === 'block-time') return '具体空出哪段时间？比如「明天下午 2 点到 4 点」，我马上帮你重排。';
    return '「' + (ctx.title || '临时事务') + '」大概占用几点到几点？比如「14:00 到 15:30」，我马上帮你重排。';
  }
  function supplementMessage(ctx, normalized, state, now) {
    var settings = (state && state.settings) || {};
    var dayTok = Parser.parseDayToken(normalized, now);
    var range = Parser.parseTimeRange(normalized, settings);
    var hasTime = !!range;
    if (!hasTime) {
      var single = Parser.parseSingleTime(normalized);
      hasTime = !!(single && !single.isRangeTail);
    }
    if (!hasTime) return null;
    var dayPart = dayTok ? '' : (ctx.dayRaw || '明天');
    var prefix = dayPart ? dayPart + ' ' : '';
    if (ctx.kind === 'block-time') return prefix + normalized + ' 空出来';
    return prefix + normalized + ' ' + (ctx.title || '临时事务');
  }

  /**
   * @param {string} message
   * @param {{tasks:Array, events:Array, blocks:Array, settings:Object, schedule:Object, pendingAsk?:Object}} state
   * @param {Date} now
   * @returns {{intent:string, reply:string, plan:Object|null, ask?:Object}}
   */
  function buildPlan(message, state, now) {
    now = now ? new Date(now) : new Date();
    state = state || {};
    var msg = String(message || '').trim();
    var normalized = Parser.normalize(msg);
    var ctx = state.pendingAsk;

    if (ctx && msg) {
      // 用户放弃补充
      if (/^(算了|不用了?|取消吧?|不记了?|没事了?|忘了?吧|不添加了?)[。.!！~～]*$/.test(normalized)) {
        return {
          intent: ctx.kind === 'block-time' ? 'block' : 'event',
          reply: '好的，这次补充先取消。还需要调整时直接告诉我。',
          plan: null,
          ask: null
        };
      }
      if (ctx.kind === 'event-time' || ctx.kind === 'block-time') {
        var merged = supplementMessage(ctx, normalized, state, now);
        if (merged) {
          var cleanState = Object.assign({}, state, { pendingAsk: null });
          var filled = corePlan(merged, cleanState, now);
          if (filled && !filled.ask) filled.ask = null;
          return filled;
        }
      }
    }

    var res = corePlan(message, state, now);
    if (ctx && !res.plan && res.intent === 'fallback') {
      return {
        intent: ctx.kind === 'block-time' ? 'block' : 'event',
        reply: '还需要你补充一下时间～' + reaskText(ctx),
        plan: null,
        ask: ctx
      };
    }
    return res;
  }

  /**
   * 顺序执行多条「标准指令」（大模型理解后的结果），合并成一个待确认方案。
   * 每条指令用当前累积状态计算，最终差异/风险按「原始排程 → 最终排程」重新汇总。
   * @param {string[]} commands
   * @param {Object} state 与 buildPlan 相同的状态结构
   * @param {Date} now
   */
  function composeCommands(commands, state, now) {
    now = now ? new Date(now) : new Date();
    state = state || {};
    var list = (Array.isArray(commands) ? commands : [commands])
      .map(function (c) { return String(c == null ? '' : c).trim(); })
      .filter(Boolean)
      .slice(0, 4);
    if (!list.length) return { intent: 'fallback', reply: '没有可执行的排程指令。', plan: null };

    var orig = {
      tasks: state.tasks || [],
      events: state.events || [],
      blocks: state.blocks || [],
      settings: state.settings || {}
    };
    var origSch = state.schedule || Scheduler.scheduleWithProtection({
      tasks: orig.tasks, events: orig.events, blocks: orig.blocks, settings: orig.settings, now: now
    }, null);
    var cur = {
      tasks: orig.tasks, events: orig.events, blocks: orig.blocks, settings: orig.settings,
      schedule: origSch, pendingAsk: null
    };

    var results = [];
    for (var i = 0; i < list.length; i++) {
      var r = null;
      try { r = buildPlan(list[i], cur, now); } catch (e) { r = null; }
      if (!r) { results.push({ cmd: list[i], res: { intent: 'fallback', reply: '这条指令没有处理成功：' + list[i], plan: null } }); continue; }
      results.push({ cmd: list[i], res: r });
      if (r.plan) {
        cur = {
          tasks: r.plan.state.tasks || [],
          events: r.plan.state.events || [],
          blocks: r.plan.state.blocks || [],
          settings: r.plan.state.settings || cur.settings,
          schedule: r.plan.schedule,
          pendingAsk: null
        };
      }
    }

    var planResults = results.filter(function (x) { return !!x.res.plan; });
    var askResult = null;
    for (var j = 0; j < results.length; j++) if (results[j].res.ask) { askResult = results[j].res; break; }

    if (!planResults.length) {
      if (askResult) return askResult;
      var replyOnly = results.map(function (x) { return x.res.reply; }).filter(Boolean).join('\n');
      return { intent: results[0].res.intent || 'fallback', reply: replyOnly || '没有需要调整的排程。', plan: null };
    }

    if (planResults.length === 1) {
      var only = planResults[0].res;
      var extras = results.filter(function (x) { return !x.res.plan && x.res.reply; }).map(function (x) { return x.res.reply; });
      if (extras.length) {
        return { intent: only.intent, reply: only.reply + '\n' + extras.join('\n'), plan: only.plan, ask: askResult ? askResult.ask : undefined };
      }
      return only;
    }

    var baseReply = results.map(function (x) {
      var txt = String((x.res.plan ? x.res.plan.reply : x.res.reply) || '');
      // 去掉每条指令各自的「⚠ 注意」尾部，最终由合并后的风险分析统一提示
      return txt.split('\n⚠ 注意：')[0];
    }).filter(Boolean).join('\n');
    if (askResult) baseReply += '\n' + askResult.reply;
    var prevState = { tasks: orig.tasks, events: orig.events, blocks: orig.blocks, settings: orig.settings };
    var nextState = { tasks: cur.tasks, events: cur.events, blocks: cur.blocks, settings: cur.settings };
    var plan = makePlan('multi', baseReply, nextState, cur.schedule, origSch,
      { effect: '应用 ' + planResults.length + ' 项调整' }, now, prevState);
    return { intent: plan.intent, reply: plan.reply, plan: plan, ask: askResult ? askResult.ask : undefined };
  }

  /**
   * 把截图识别出的固定日程条目加入排程，并生成待确认方案（纯逻辑，不直接改数据）
   * items: [{ title, weekdays?, date?, startMin, endMin, repeat? }]
   * meta: { note?, skipped? }
   * 返回结构与 buildPlan 一致：{ intent:'image', reply, plan } ；全部重复时不生成方案（plan:null）
   */
  function addScheduleItems(state, items, meta, now) {
    meta = meta || {};
    now = now || new Date();
    var settings = state.settings || {};
    var tasks = state.tasks || [];
    var events = (state.events || []).slice();
    var blocks = (state.blocks || []).slice();
    var oldSch = state.schedule || Scheduler.scheduleWithProtection({ tasks: tasks, events: events, blocks: blocks, settings: settings, now: now }, null);
    var norm = [];
    (items || []).forEach(function (it) {
      if (!it || !it.title) return;
      var startMin = Math.max(0, Math.min(1439, Math.round(Number(it.startMin) || 0)));
      var endMin = Math.max(0, Math.min(1439, Math.round(Number(it.endMin) || 0)));
      if (!(endMin > startMin)) return;
      var weekly = !!it.repeat && Array.isArray(it.weekdays) && it.weekdays.length > 0;
      if (weekly) {
        norm.push({ title: String(it.title).trim(), weekdays: it.weekdays.slice().sort(), startMin: startMin, endMin: endMin, repeat: true, from: it.from || '' });
      } else if (it.date) {
        norm.push({ title: String(it.title).trim(), weekdays: [], date: it.date, startMin: startMin, endMin: endMin, repeat: false, from: it.from || '' });
      }
    });
    if (!norm.length) return { intent: 'image', plan: null, reply: '截图里没有可加入日程的有效条目。' };
    var filtered = ImageSchedule.filterNewItems(events, norm, { now: now });
    var fresh = filtered.items;
    var skipped = (Number(meta.skipped) || 0) + filtered.skipped;
    var fromWhere = meta.origin ? ('已从 ' + meta.origin + ' 识别出 ') : '已从截图识别出 ';
    if (!fresh.length) {
      return {
        intent: 'image', plan: null, skipped: skipped,
        reply: (meta.origin ? ('从 ' + meta.origin + ' 识别到的日程') : '截图里的日程') + '已经在固定日程里了（时间与标题相同），无需重复添加。'
      };
    }
    var added = ImageSchedule.toEvents(fresh, { now: now, uid: uid });
    if (!added.length) return { intent: 'image', plan: null, reply: '截图里没有可加入日程的有效条目。' };
    var nextEvents = events.concat(added);
    var nextState = { tasks: tasks, events: nextEvents, blocks: blocks, settings: settings };
    var newSch = Scheduler.scheduleWithProtection({ tasks: tasks, events: nextEvents, blocks: blocks, settings: settings, now: now }, oldSch);
    var weeklyN = added.filter(function (e) { return e.repeat === 'weekly'; }).length;
    var singleN = added.length - weeklyN;
    var sample = fresh.slice(0, 3).map(function (it) { return '「' + it.title + '」' + ImageSchedule.describeItem(it); }).join('、');
    var head = weeklyN > 0 && singleN > 0
      ? (fromWhere + weeklyN + ' 个每周固定时段、' + singleN + ' 项一次性日程')
      : (weeklyN > 0
        ? (fromWhere + weeklyN + ' 个每周固定时段')
        : (fromWhere + singleN + ' 项一次性日程'));
    var reply = head + '：' + sample + (fresh.length > 3 ? ' 等' : '') + '，确认后会避开这些时间重新排程。';
    if (skipped > 0) reply += '（已跳过 ' + skipped + ' 项与现有日程重复的条目）';
    if (meta.note) reply += '\n' + meta.note;
    var fin = finish('image', reply, nextState, newSch, oldSch, { effect: '加入截图识别的固定日程' }, now, state);
    fin.skipped = skipped;
    fin.added = added.length;
    if (fin.plan) {
      fin.plan.addedEvents = added.map(function (e, idx) {
        var src = fresh[idx] || {};
        return {
          title: e.title, repeat: e.repeat === 'weekly', weekdays: (e.weekdays || []).slice(),
          date: e.date || '', startMin: e.startMin, endMin: e.endMin,
          from: src.from || ''
        };
      });
    }
    return fin;
  }

  return { buildPlan: buildPlan, composeCommands: composeCommands, addScheduleItems: addScheduleItems, HELP: HELP };
});
