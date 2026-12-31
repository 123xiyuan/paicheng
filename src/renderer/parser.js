/*
 * 输入解析器（纯逻辑）：把一行自然语言转成结构化待办
 *   支持：重要程度标记（高/中/低、重要、紧急…）、预计时长（2h / 1.5小时 / 45分钟 / 半小时）、
 *         截止时间（今天/明天/周三 18:00 / 周五 / 18:00前）
 *   同时导出 日期 / 时段 解析工具给对话模块复用
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Parser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WEEK_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };
  var CN_NUM = { '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };

  function pad2(n) { return String(n).padStart(2, '0'); }
  function normalize(text) {
    return String(text == null ? '' : text)
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/：/g, ':')
      .replace(/[–—～~]/g, '-');
  }
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }

  function cnToInt(s) {
    if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
    if (s === '十') return 10;
    if (s.length === 1) return CN_NUM[s] != null ? CN_NUM[s] : null;
    var parts = s.split('十');
    if (parts.length === 2) {
      var tens = parts[0] ? (CN_NUM[parts[0]] || 0) * 10 : 10;
      var ones = parts[1] ? (CN_NUM[parts[1]] || 0) : 0;
      return tens + ones;
    }
    return null;
  }

  /* ---------------- 重要程度 ---------------- */
  var IMPORTANCE_WORDS = [
    { key: 'high', words: ['高优先级', '高优', '很重要', '重要', '紧急', '很急', '尽快', '优先', '高'] },
    { key: 'medium', words: ['中优先级', '中优', '中等', '一般', '普通', '中'] },
    { key: 'low', words: ['低优先级', '低优', '不紧急', '不急', '次要', '低', '空闲时'] }
  ];
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function extractImportance(text) {
    for (var g = 0; g < IMPORTANCE_WORDS.length; g++) {
      var words = IMPORTANCE_WORDS[g].words;
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        var re = new RegExp('(^|[\\s,，;；、。:!！?？()（）\\[\\]【】])(' + escapeRe(w) + ')(?=$|[\\s,，;；、。:!！?？()（）\\[\\]【】])');
        var m = re.exec(text);
        if (m) {
          var idx = m.index + m[1].length;
          return {
            importance: IMPORTANCE_WORDS[g].key,
            text: text.slice(0, idx) + ' ' + text.slice(idx + w.length)
          };
        }
      }
    }
    return null;
  }

  /* ---------------- 预计时长 ---------------- */
  function extractDuration(text) {
    var m, n;
    if ((m = /半小时/.exec(text))) {
      return { estMin: 30, text: text.replace(m[0], ' ') };
    }
    m = /((?:\d+(?:\.\d+)?)|(?:[一二两三四五六七八九十]+))\s*个?\s*(?:小时|hrs?|hours?|h(?![a-z]))/i.exec(text);
    if (m) {
      n = cnToInt(m[1]);
      if (n) return { estMin: Math.round(n * 60), text: text.replace(m[0], ' ') };
    }
    m = /(\d+)\s*(?:分钟|mins?|minutes?)/i.exec(text);
    if (m) {
      return { estMin: Math.max(5, parseInt(m[1], 10)), text: text.replace(m[0], ' ') };
    }
    return null;
  }

  /* ---------------- 日期词 ---------------- */
  var WEEKDAY_RE = /(下下个|下下|下个|下|本|这)?(?:周|星期|礼拜)[一二三四五六日天1-7]/;
  var DAY_RE = new RegExp('(大后天|后天|明天|明日|今天|今日|' + WEEKDAY_RE.source + '|(?:\\d{4}年)?\\d{1,2}月\\d{1,2}[日号]|\\d{4}-\\d{1,2}-\\d{1,2})');

  /**
   * 解析日期词，返回 { date, raw, kind, weekday, explicit }
   * 未出现日期词返回 null
   */
  function parseDayToken(text, now) {
    var m = DAY_RE.exec(text);
    if (!m) return null;
    var raw = m[0];
    var base = startOfDay(now);
    var date;

    if (/^(大后天|后天|明天|明日|今天|今日)$/.test(raw)) {
      var offset = raw === '今天' || raw === '今日' ? 0 : raw === '明天' || raw === '明日' ? 1 : raw === '后天' ? 2 : 3;
      date = addDays(base, offset);
      return { date: date, raw: raw, kind: 'relative', explicit: true };
    }

    // 绝对日期：2026年1月5日 / 1月5日 / 2026-01-05
    var dm = /^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]$/.exec(raw);
    var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
    if (dm || iso) {
      var yy = dm ? (dm[1] ? +dm[1] : now.getFullYear()) : +iso[1];
      var mm = dm ? +dm[2] : +iso[2];
      var dd = dm ? +dm[3] : +iso[3];
      var absDate = new Date(yy, mm - 1, dd);
      if (absDate.getMonth() !== mm - 1 || absDate.getDate() !== dd) return null;
      // 没写年份且日期已早于今天 → 视为明年
      if (dm && !dm[1] && startOfDay(absDate).getTime() < startOfDay(now).getTime()) {
        absDate = new Date(yy + 1, mm - 1, dd);
      }
      return { date: absDate, raw: raw, kind: 'date', explicit: true };
    }

    var wm = /^(下下个|下下|下个|下|本|这)?(?:周|星期|礼拜)([一二三四五六日天1-7])$/.exec(raw);
    if (!wm) return null;
    var wd = WEEK_MAP[wm[2]];
    var prefix = wm[1] || '';
    var todayWd = now.getDay();
    var delta = (wd - todayWd + 7) % 7;
    var mondayOffset = (todayWd + 6) % 7; // 今天距本周周一的天数
    var targetOffset = (wd + 6) % 7;      // 目标星期距周一的天数

    if (prefix === '下' || prefix === '下个') {
      // 下周X：按周一为一周开始，落在下一个自然周
      date = addDays(base, -mondayOffset + 7 + targetOffset);
    } else if (prefix === '下下' || prefix === '下下个') {
      date = addDays(base, -mondayOffset + 14 + targetOffset);
    } else if (prefix === '本' || prefix === '这') {
      // 本周内：周一为一周开始；若目标星期已过则回退到本周对应日（保持“本周”语义）
      date = addDays(base, targetOffset - mondayOffset);
    } else {
      date = addDays(base, delta);
    }
    return { date: date, raw: raw, kind: 'weekday', weekday: wd, explicit: true };
  }

  /* ---------------- 时刻词 ---------------- */
  var TIME_RE = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?::(\d{2})|点(半|\d{1,2})?分?)?/;

  function applyMeridian(h, meridian) {
    if (!meridian) return h;
    if (meridian === '下午' || meridian === '傍晚' || meridian === '晚上' || meridian === '夜里') {
      if (h < 12) h += 12;
      return h;
    }
    if (meridian === '中午') {
      if (h >= 1 && h <= 5) h += 12;
      return h;
    }
    // 凌晨 / 早上 / 早晨 / 上午
    if (h === 12) h = 0;
    return h;
  }

  function timeFromMatch(m, inheritedMeridian) {
    var meridian = m[1] || inheritedMeridian || null;
    var h = parseInt(m[2], 10);
    var mi = 0;
    if (m[3] != null) mi = parseInt(m[3], 10);
    else if (m[4] === '半') mi = 30;
    else if (m[4] != null) mi = parseInt(m[4], 10);
    var hasTimeSyntax = m[3] != null || m[4] != null || /点|时/.test(m[0]) || m[1] != null;
    // "18:00" 没有点时但带冒号的匹配 m[3] 已赋值
    if (m[3] != null) hasTimeSyntax = true;
    if (!hasTimeSyntax) return null;
    h = applyMeridian(h, meridian);
    if (h > 23 || mi > 59) return null;
    return { h: h, m: mi, minute: h * 60 + mi, meridian: meridian };
  }

  /** 解析单个时刻（可能带“之后/以后”），返回 {minute, after, raw} 或 null */
  function parseSingleTime(text) {
    var m = TIME_RE.exec(text);
    if (!m) return null;
    // 避免把时长 "2小时" 当成时刻：要求有冒号或“点”，或带上午/下午等前缀
    var hasColon = m[3] != null;
    var restM = m[0].slice(m[1] ? m[1].length : 0);
    var hasDian = m[4] != null || /点|时/.test(restM);
    // 「2点半」「3点15分」：点后直接跟 半/数字，也视为时刻写法
    if (!hasColon && !hasDian && /半点|点钟/.test(restM)) hasDian = true;
    if (!hasColon && !hasDian) return null;
    var t = timeFromMatch(m, null);
    if (!t) return null;
    // 排除 "2-4点" 这类范围里的后半段：前一个字符是范围连接符时由范围解析处理
    var prevChar = text.slice(Math.max(0, m.index - 1), m.index);
    var isRangeTail = /[-到至]/.test(prevChar);
    var after = /之后|以后|后面|后/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 3)) ||
      /之后|以后/.test(text.slice(0, m.index)) || /[点:：]后/.test(text.slice(m.index + m[0].length - 1, m.index + m[0].length + 1));
    var before = /之前|以前|前面/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 3)) ||
      /之前|以前/.test(text.slice(0, m.index));
    return { minute: t.minute, h: t.h, m: t.m, after: after, before: before, isRangeTail: isRangeTail, raw: m[0], index: m.index, meridian: t.meridian };
  }

  /**
   * 解析时段范围：返回 { startMin, endMin, raw } 或 null
   * 支持：下午2-4点 / 14:00-16:00 / 上午9点到11点 / 明天上午 / 下午 / 晚上 / 下午3点后
   */
  function parseTimeRange(text, settings) {
    var workStart = 9 * 60, workEnd = 18 * 60, lunchStart = 12 * 60, lunchEnd = 13 * 60;
    if (settings) {
      var pm = function (s, fb) { var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '')); return m ? (+m[1]) * 60 + (+m[2]) : fb; };
      workStart = pm(settings.workStart, workStart);
      workEnd = pm(settings.workEnd, workEnd);
      lunchStart = pm(settings.lunchStart, lunchStart);
      lunchEnd = pm(settings.lunchEnd, lunchEnd);
    }
    var t = normalize(text);

    // 1) 明确的时间范围
    var rangeRe = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?::(\d{2})|点(半|\d{1,2})?分?)?\s*(?:到|至|-)\s*(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\s*(\d{1,2})(?::(\d{2})|点(半|\d{1,2})?分?)?/g;
    var m;
    while ((m = rangeRe.exec(t))) {
      // 捕获组：1 前缀时段 2 时1 3 分1 4 点后半/数字 5 前缀时段2 6 时2 7 分2 8 点后半/数字2
      var firstPart = m[0].split(/(?:到|至|-)/)[0] || '';
      var secondPart = m[0].split(/(?:到|至|-)/)[1] || '';
      var firstHasMarker = !!m[1] || m[3] != null || m[4] != null || /点/.test(firstPart);
      var secondHasMarker = !!m[5] || m[7] != null || m[8] != null || /点/.test(secondPart);
      if (!firstHasMarker && !secondHasMarker) continue;
      var m1 = m[1] || m[5] || null;
      var m2 = m[5] || m[1] || null;
      var h1 = applyMeridian(parseInt(m[2], 10), m1);
      var h2 = applyMeridian(parseInt(m[6], 10), m2);
      var mi1 = m[3] != null ? parseInt(m[3], 10) : m[4] === '半' ? 30 : m[4] != null ? parseInt(m[4], 10) : 0;
      var mi2 = m[7] != null ? parseInt(m[7], 10) : m[8] === '半' ? 30 : m[8] != null ? parseInt(m[8], 10) : 0;
      if (h1 > 23 || h2 > 23 || mi1 > 59 || mi2 > 59) continue;
      // 只在开始/结束其中一个小时上写了 上午/下午 时，另一小时落在 0-11 且小于前段，按同一时段顺延 12 小时
      // 例：下午2点到3点半 → 14:00–15:30；下午3点至8点 → 15:00–20:00；上午9点到11点（已 > 前段则不处理）
      var rawH1 = parseInt(m[2], 10), rawH2 = parseInt(m[6], 10);
      if (m1 && !m[5] && rawH2 < rawH1 && rawH2 < 12 && h1 >= 12 && h2 < 12) {
        h2 = applyMeridian(rawH2, m1);
      } else if (!m[1] && m[5] && rawH1 < rawH2 && rawH1 < 12 && h2 >= 12 && h1 < 12) {
        h1 = applyMeridian(rawH1, m2);
      }
      var sMin = h1 * 60 + mi1, eMin = h2 * 60 + mi2;
      if (eMin <= sMin) continue;
      return { startMin: sMin, endMin: eMin, raw: m[0].trim() };
    }

    // 2) 单个时刻（带“后/之后/以后”或“前/之前”修饰）→ 以该时刻为边界
    var single = parseSingleTime(t);
    if (single && single.after) {
      var end = /晚上|夜里/.test(t) ? 22 * 60 : workEnd;
      if (end > single.minute) return { startMin: single.minute, endMin: end, raw: t.trim() };
    }
    if (single && single.before) {
      var start = /凌晨|早上|早晨/.test(t) ? 0 : workStart;
      if (start < single.minute) return { startMin: start, endMin: single.minute, raw: t.trim() };
    }

    // 3) 只有 上午/下午/晚上/中午 这类时段词
    if (/上午|早上|早晨/.test(t)) return { startMin: workStart, endMin: Math.min(lunchStart, workEnd), raw: '上午' };
    if (/下午/.test(t)) return { startMin: Math.max(lunchEnd, workStart), endMin: workEnd, raw: '下午' };
    if (/中午/.test(t)) return { startMin: lunchStart, endMin: lunchEnd, raw: '中午' };
    if (/晚上|夜里/.test(t)) return { startMin: workEnd, endMin: 22 * 60, raw: '晚上' };

    return null;
  }

  /* ---------------- 待办单行解析 ---------------- */
  /**
   * @param {string} line
   * @param {Object} opts { now, defaultImportance }
   * @returns {{title, estMin, importance, deadline, deadlineLabel}}
   */
  function parseTaskLine(line, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var importance = opts.defaultImportance || 'medium';
    var estMin = 30;
    var deadline = null;

    var work = normalize(String(line || '').trim());
    if (!work) return null;

    // 1) 重要程度
    var imp = extractImportance(work);
    if (imp) { importance = imp.importance; work = imp.text; }

    // 2) 时长
    var dur = extractDuration(work);
    if (dur) { estMin = dur.estMin; work = dur.text; }

    // 3) 日期词
    var dayTok = parseDayToken(work, now);
    var dayDate = null;
    if (dayTok) {
      dayDate = dayTok.date;
      work = work.replace(dayTok.raw, ' ');
    }

    // 4) 时刻词（先在原始行上解析范围，避免步骤3删掉“明天”后位置变化）
    var rangeTok = parseTimeRange(String(line || ''));
    var useRange = !!(rangeTok && rangeTok.raw && !/^(上午|下午|中午|晚上|凌晨|早上)$/.test(rangeTok.raw));
    var timeTok = useRange ? null : parseSingleTime(work);
    var timeMin = null;
    if (timeTok && !timeTok.isRangeTail) {
      timeMin = timeTok.minute;
      work = work.slice(0, timeTok.index) + ' ' + work.slice(timeTok.index + timeTok.raw.length);
    }
    // 4.5) 时段范围（如「明天下午2点到4点」「上午9点到11点」）：结束时刻作为截止时间，标题里去掉整个范围；
    //      若范围里写了明确的起止数字时刻（如「14点-17点」「下午2点到5点」），时长直接取差值，不再让用户另选「做多久」，
    //      开始时刻一并保留（用于后续固定开始时间，见 fixedStartMin）
    var fixedStartMin = null;
    if (useRange) {
      if (dayDate) {
        var dr = new Date(dayDate.getTime());
        dr.setHours(Math.floor(rangeTok.endMin / 60), rangeTok.endMin % 60, 0, 0);
        deadline = dr;
      } else {
        var dr2 = new Date(now.getTime());
        dr2.setHours(Math.floor(rangeTok.endMin / 60), rangeTok.endMin % 60, 0, 0);
        if (dr2.getTime() <= now.getTime()) dr2 = addDays(dr2, 1);
        deadline = dr2;
      }
      // 明确写了起止数字时刻（含“点/时/冒号”，且不是「下午」「晚上」这类纯时段词）→ 时长 = 结束 - 开始
      var isExplicitRange = /\d/.test(rangeTok.raw) && !/^(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)$/.test(rangeTok.raw);
      if (isExplicitRange && rangeTok.endMin > rangeTok.startMin) {
        estMin = rangeTok.endMin - rangeTok.startMin;
        fixedStartMin = rangeTok.startMin;
      }
      // 标题去掉范围词（前面带“上午/下午”等修饰也一并去掉）
      var rawRange = rangeTok.raw.replace(/^[\s]+|[\s]+$/g, '');
      work = work.replace(new RegExp('(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?\\s*' + rawRange.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ' ');
    }

    // 5) 组合截止时间（范围命中时已在 4.5 算出，不再用单时刻覆盖）
    //    8.26：区分「执行日」与「截止日」——只有日期、没有具体时刻，且没有「前/之前/截止」等截止词时，
    //    该日期是「这件事安排在那天做」（onDate，只锁日期不锁时刻），而不是「截止到那天」（deadline）。
    var onDate = null;
    if (useRange) {
      // 已在 4.5 设置 deadline
    } else if (dayDate) {
      if (timeMin != null) {
        var d1 = new Date(dayDate.getTime());
        d1.setHours(Math.floor(timeMin / 60), timeMin % 60, 0, 0);
        // 是“周X/今天”且时刻已过 → 对默认周X顺延到下周；今天则保留为已超期
        if (d1.getTime() <= now.getTime() && dayTok.kind === 'weekday' && !/(本周|这周|本|这|下周|下下)/.test(dayTok.raw)) {
          d1 = addDays(d1, 7);
        }
        deadline = d1;
        // 8.25：写明了「周X + 时刻」（如「周三下午3点」）→ 保留开始时刻，用于固定到该时刻开始（而非仅作截止）
        fixedStartMin = timeMin;
      } else {
        var d2 = new Date(dayDate.getTime());
        d2.setHours(23, 59, 0, 0);
        // 是否为「截止」语义（明天前/明晚前/截止到明天/周五前…）→ 仍是 deadline；否则是「安排在那天做」→ 只锁日期
        // 注意排除「提前」这类不含截止含义的「前」
        var isDeadlineWord = /(截止|截至|之前|以前|以内|之内|deadline|due|ddl|(?<!提)前)/i.test(String(line || ''));
        if (!isDeadlineWord) {
          // 执行日语义：只锁日期，不再设「当天 23:59」的伪截止——否则「今天看电影」这类在当天排不下时
          // 会被错误标记为「超截止无法排」而不是顺延到之后（截止语义与执行日语义互相冲突）
          onDate = dayTok.date ? dayTok.date.toISOString() : null;
        } else {
          deadline = d2;
        }
      }
    } else if (timeMin != null) {
      var d3 = new Date(now.getTime());
      d3.setHours(Math.floor(timeMin / 60), timeMin % 60, 0, 0);
      if (d3.getTime() <= now.getTime()) d3 = addDays(d3, 1);
      deadline = d3;
      // 8.25：只写时刻（如「下午3点」）且无日期 → 也保留开始时刻，固定到最近的下一次该时刻
      fixedStartMin = timeMin;
    }

    // 6) 清理标题
    var title = work
      .replace(/截止|之前|以前/g, ' ').replace(/[.。](?=\d)/g, ' ')
      .replace(/(^|[\s,，;；、])前(?=$|[\s,，;；、。])/g, ' ')
      .replace(/[（(【\[]\s*[)）】\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,，。;；、:：\-]+|[\s,，。;；、:：\-]+$/g, '')
      .trim();
    if (!title) title = '未命名任务';

    return {
      title: title,
      estMin: estMin,
      importance: importance,
      deadline: deadline ? deadline.toISOString() : null,
      startMin: fixedStartMin,          // 写明了开始时刻（「14点-17点」起止 / 「周三下午3点」单时刻）时的开始分钟，否则 null
      onDate: onDate,                   // 只写了日期、无时刻且非截止语义时，「安排在那天做」的目标日期（只锁日期不锁时刻），否则 null
      raw: String(line || '').trim()
    };
  }

  /** 解析多行输入 → 任务数组（不含 id） */
  function parseInput(text, opts) {
    var out = [];
    String(text || '').split(/[\r\n]+/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var t = parseTaskLine(line, opts);
      if (t) out.push(t);
    });
    return out;
  }

  function fmtDeadline(iso) {
    if (!iso) return '无截止';
    var d = new Date(iso);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  return {
    parseTaskLine: parseTaskLine,
    parseInput: parseInput,
    parseDayToken: parseDayToken,
    parseTimeRange: parseTimeRange,
    parseSingleTime: parseSingleTime,
    extractDuration: extractDuration,
    extractImportance: extractImportance,
    normalize: normalize,
    fmtDeadline: fmtDeadline,
    addDays: addDays,
    startOfDay: startOfDay
  };
});
