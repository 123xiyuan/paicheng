/*
 * 截图内容理解（纯逻辑，无 DOM 依赖，可在 Node 直接测试）
 * 输入：OCR 文字（纯文本或带行/词坐标的结果）+ 用户补充说明（hint）
 * 输出：判断截图类型（每周课程表 / 一次性日程 / 没有时间信息），整理成固定日程条目：
 *   - weekly：{ title, weekdays:[0..6], startMin, endMin, repeat:true, periodEstimated? }
 *   - single：{ title, date:'YYYY-MM-DD', weekdays:[], startMin, endMin, repeat:false }
 *
 * 支持几种常见截图版式：
 *   1) 课表网格（星期在最上面一行，左侧是节次/时间，课程名按列对齐；利用 OCR 词坐标把单元格分到对应星期）
 *   2) 列表式：「周一」→「第1-2节」→「高等数学」，或一行「周一 08:00-09:40 高等数学」
 *   3) 单次日程/会议截图：带日期（12月31日 / 2026-12-31 / 明天）与时间，或「周四 14:00-15:30 见客户」
 * 时间缺失但写了节次（第1-2节）时，按常见高校作息估算并在结果中标注 periodEstimated。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImageSchedule = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  var WEEK_CHAR = { '日': 0, '天': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };
  // 常见高校作息：每节 45 分钟（1-2 节 08:00–09:40、3-4 节 10:00–11:40、5-6 节 14:00–15:40…）
  var PERIOD_STARTS = [480, 535, 600, 655, 840, 895, 960, 1015, 1140, 1195, 1250, 1305];
  var PERIOD_LEN = 45;
  var MAX_ITEMS = 40;

  function pad2(n) { return String(n).padStart(2, '0'); }
  function dateKey(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function startOfDay(d) { var x = new Date(d.getTime()); x.setHours(0, 0, 0, 0); return x; }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function keyToDate(key) { var p = String(key || '').split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function fmtHM(min) { min = Math.max(0, Math.min(1439, Math.round(Number(min) || 0))); return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }

  function normalizeText(s) {
    return String(s == null ? '' : s)
      .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/[\uFF21-\uFF3A\uFF41-\uFF5A]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/\uFF1A/g, ':').replace(/\uFF0D/g, '-').replace(/\uFF5E/g, '~')
      .replace(/[\uFF0C]/g, ',').replace(/\uFF08/g, '(').replace(/\uFF09/g, ')')
      .replace(/\u3000/g, ' ').replace(/\u00A0/g, ' ')
      .replace(/\r/g, '');
  }

  function wdFromChar(ch) {
    if (Object.prototype.hasOwnProperty.call(WEEK_CHAR, ch)) return WEEK_CHAR[ch];
    return -1;
  }

  /** 从一段文字中找星期（支持「周一至周五」「星期三」「礼拜天」「周1」等） */
  function extractWeekdayTokens(text) {
    var out = [];
    var re = /(?:星期|礼拜|周)\s*([一二三四五六日天1-7])(?:\s*(?:至|到|~|-|—)\s*(?:星期|礼拜|周)?\s*([一二三四五六日天1-7]))?/g;
    var m;
    while ((m = re.exec(text))) {
      var a = wdFromChar(m[1]);
      if (a < 0) continue;
      var raw = m[0];
      if (m[2]) {
        var b = wdFromChar(m[2]);
        if (b >= 0 && b !== a) {
          var cur = a, guard = 0;
          while (guard < 7) {
            out.push({ wd: cur, raw: raw, index: m.index, len: raw.length });
            if (cur === b) break;
            cur = (cur + 1) % 7;
            guard++;
          }
          continue;
        }
      }
      out.push({ wd: a, raw: raw, index: m.index, len: raw.length });
    }
    return out;
  }
  function uniqueWeekdays(tokens) {
    var out = [], seen = {};
    tokens.forEach(function (t) { if (!seen[t.wd]) { seen[t.wd] = true; out.push(t.wd); } });
    return out;
  }

  /** 时间范围：08:00-09:40 / 8:00~9:40 / 08:00 至 09:40 */
  function extractTimeRange(text) {
    var re = /(\d{1,2})\s*:\s*(\d{2})\s*(?:-|~|–|—|至|到)\s*(\d{1,2})\s*:\s*(\d{2})/;
    var m = re.exec(text);
    if (!m) return null;
    var h1 = +m[1], m1 = +m[2], h2 = +m[3], m2 = +m[4];
    if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
    var s = h1 * 60 + m1, e = (h2 === 24 && m2 === 0) ? 1439 : h2 * 60 + m2;
    if (s < 0 || s >= 1440 || e <= s) return null;
    if (e > 1439) e = 1439;
    return { startMin: s, endMin: e, raw: m[0], index: m.index, len: m[0].length };
  }
  function extractSingleTime(text) {
    var re = /(\d{1,2})\s*:\s*(\d{2})/;
    var m = re.exec(text);
    if (!m) return null;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return null;
    return { startMin: h * 60 + mi, raw: m[0], index: m.index, len: m[0].length };
  }
  /** 用用户补充的节次时间表换算节次（8.22）：先找完全相同的节次区间，再按起点/终点拼算 */
  function slotFromLegend(legend, a, b) {
    if (!legend) return null;
    var ranges = legend.ranges || [];
    var i;
    for (i = 0; i < ranges.length; i++) {
      var r = ranges[i];
      if (r.a === a && r.b === b) return { startMin: r.startMin, endMin: r.endMin };
    }
    if (legend.starts && legend.starts[a] != null) {
      var st = legend.starts[a];
      var en = (legend.ends && legend.ends[b] != null) ? legend.ends[b] : Math.min(1439, st + (b - a + 1) * PERIOD_LEN);
      if (en > st) return { startMin: st, endMin: Math.min(1439, en) };
    }
    return null;
  }
  /** 节次：第1-2节 / 1-2节 / 第3、4节 / 第5节；opts.periodLegend 存在时用用户提供的时间表换算 */
  function extractPeriod(text, legend) {
    var re = /第?\s*(\d{1,2})\s*(?:(?:-|~|–|—|至|到|、|,)\s*(?:第\s*)?(\d{1,2})\s*)?节/;
    var m = re.exec(text);
    if (!m) return null;
    var a = parseInt(m[1], 10);
    var b = m[2] ? parseInt(m[2], 10) : a;
    if (!(a >= 1 && a <= 12)) return null;
    if (!(b >= 1 && b <= 12)) b = a;
    if (b < a) { var t = a; a = b; b = t; }
    var lg = slotFromLegend(legend, a, b);
    if (lg) {
      return {
        startP: a, endP: b, startMin: lg.startMin, endMin: lg.endMin,
        raw: m[0], index: m.index, len: m[0].length, estimated: false, legend: true
      };
    }
    var startMin = PERIOD_STARTS[a - 1];
    var endMin = Math.min(1439, PERIOD_STARTS[b - 1] + PERIOD_LEN);
    return {
      startP: a, endP: b, startMin: startMin, endMin: endMin,
      raw: m[0], index: m.index, len: m[0].length, estimated: true
    };
  }
  function extractSlot(text, opts) {
    var tr = extractTimeRange(text);
    if (tr) return { startMin: tr.startMin, endMin: tr.endMin, raw: tr.raw, index: tr.index, len: tr.len, estimated: false, isPeriod: false, range: true };
    var pd = extractPeriod(text, opts && opts.periodLegend);
    if (pd) return { startMin: pd.startMin, endMin: pd.endMin, raw: pd.raw, index: pd.index, len: pd.len, estimated: !!pd.estimated, isPeriod: true, range: true, legend: !!pd.legend };
    return null;
  }

  /** 从一行里剥离日期 / 时间 / 节次 / 星期等标记，剩余部分作为标题 */
  function stripMarkers(text) {
    var s = normalizeText(text);
    s = s.replace(/\d{4}\s*[-\/.年]\s*\d{1,2}\s*[-\/.月]\s*\d{1,2}\s*日?/g, ' ');
    s = s.replace(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]/g, ' ');
    s = s.replace(/(?:下|本|这)?(?:星期|礼拜|周)\s*[一二三四五六日天1-7](?:\s*(?:至|到|~|-|—)\s*(?:星期|礼拜|周)?\s*[一二三四五六日天1-7])?/g, ' ');
    s = s.replace(/(\d{1,2})\s*:\s*(\d{2})\s*(?:-|~|–|—|至|到)\s*(\d{1,2})\s*:\s*(\d{2})/g, ' ');
    s = s.replace(/\d{1,2}\s*:\s*\d{2}\s*(?:-|~|–|—|至|到)?/g, ' ');
    s = s.replace(/第?\s*\d{1,2}\s*(?:(?:-|~|–|—|至|到|、|,)\s*(?:第\s*)?\d{1,2}\s*)?节/g, ' ');
    s = s.replace(/^(?:今天|明天|后天|大后天|今日|明日)(?:\s|$)+/g, ' ');
    s = s.replace(/[（(\[【]\s*\d{1,2}\s*[-~至]\s*\d{1,2}\s*周\s*[)）\]】]/g, ' ');
    s = s.replace(/[（(\[【]?\s*(?:单周|双周|\d{1,2}\s*[-~至]\s*\d{1,2}\s*周)\s*[)）\]】]?/g, ' ');
    s = s.replace(/(?:任课教师|授课教师|教师|老师|地点|教室|学分|人数|备注)\s*[:：]?\s*[^\s,，;；|]*/g, ' ');
    return s;
  }
  function cleanTitle(text) {
    var s = stripMarkers(text);
    s = s.replace(/[（(\[【]\s*[)）\]】]/g, ' ');
    s = s.replace(/[|｜·•,，;；:：!！?？~～—–_“”‘’"'「」『』]+/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^[-—–~、\s]+|[-—–~、\s]+$/g, '');
    s = s.replace(/[（(\[【]+$/g, '').trim();
    // OCR 常在汉字之间插入空格（「概率 论」「操作 系统」），中文标题里直接合并
    s = s.replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1');
    if (!s) return '';
    if (s.length > 24) s = s.slice(0, 24);
    return s;
  }
  function looksLikeTitle(s) {
    if (!s) return false;
    if (s.length > 24) return false;
    if (!/[\u4e00-\u9fa5A-Za-z]/.test(s)) return false;
    if (/^(?:周|星期|礼拜)[一二三四五六日天1-7]$/.test(s)) return false;
    if (/^(?:上午|下午|中午|晚上|早上|午休|课间|节次|时间|星期|星期几|课程表|课表|备注|合计|总计|作息|日期)$/.test(s)) return false;
    if (/^\d+(?:\s*[-~]\s*\d+)?$/.test(s)) return false;
    return true;
  }
  function isNoiseLine(text) {
    var s = String(text || '').trim();
    if (!s) return true;
    if (/^[\s\d\-\/:：.。，,;；|｜_—–~!！?？]+$/.test(s)) return true;
    if (/^(?:课程表|周课表|课表|每周课程表|时间表|作息时间表?|节次|时间|星期|星期几|周一至周日|备注|合计|总计|上午|下午|中午|晚上|午休|课间休息|作息)$/.test(s)) return true;
    return false;
  }

  /** 把 OCR 结果统一成 {text, words:[{text,bbox}]} 行数组 */
  function normalizeLines(ocr) {
    var raw = [];
    if (typeof ocr === 'string') {
      raw = normalizeText(ocr).split('\n').map(function (t) { return { text: t, words: [] }; });
    } else if (ocr && Array.isArray(ocr.lines) && ocr.lines.length) {
      raw = ocr.lines.map(function (l) {
        if (typeof l === 'string') return { text: normalizeText(l), words: [] };
        var words = Array.isArray(l.words) ? l.words.map(function (w) {
          var b = w && w.bbox ? w.bbox : null;
          return {
            text: normalizeText(w && w.text != null ? w.text : ''),
            bbox: b ? { x0: Number(b.x0), y0: Number(b.y0), x1: Number(b.x1), y1: Number(b.y1) } : null
          };
        }).filter(function (w) { return w.text && w.bbox && isFinite(w.bbox.x0) && isFinite(w.bbox.x1); }) : [];
        return { text: normalizeText(l && l.text != null ? l.text : ''), words: words };
      });
    } else if (ocr && typeof ocr.text === 'string') {
      raw = normalizeText(ocr.text).split('\n').map(function (t) { return { text: t, words: [] }; });
    }
    return raw.filter(function (l) { return l && String(l.text || '').trim(); });
  }

  /** 把一行拆成带横向坐标的片段（无坐标时返回 null） */
  function lineSegments(line) {
    var words = (line && line.words) || [];
    if (!words.length) return null;
    var segs = [];
    words.forEach(function (w) {
      var b = w.bbox;
      if (!b) return;
      var txt = String(w.text || '');
      if (!txt.trim()) return;
      var re = /\S+/g, m;
      var spans = [];
      while ((m = re.exec(txt))) spans.push({ t: m[0], start: m.index, end: m.index + m[0].length });
      if (!spans.length) return;
      var total = txt.length || 1;
      spans.forEach(function (sp) {
        var mid = (sp.start + sp.end) / 2;
        var cx = b.x0 + (b.x1 - b.x0) * (mid / total);
        segs.push({ text: sp.t, cx: cx });
      });
    });
    if (!segs.length) return null;
    segs.sort(function (a, b) { return a.cx - b.cx; });
    return segs;
  }

  /** 表头坐标：OCR 有时把「周四」拆成「周」「四」两个片段，这里先按相邻关系合并回去 */
  function mergeHeaderSegs(segs) {
    var out = [];
    for (var i = 0; i < segs.length; i++) {
      var cur = { text: String(segs[i].text || ''), cx: segs[i].cx };
      while (i + 1 < segs.length && /(?:周|星期|礼拜)$/.test(cur.text.trim()) &&
        /^[一二三四五六日天1-7]$/.test(String(segs[i + 1].text || '').trim())) {
        var nx = segs[i + 1];
        cur.text += String(nx.text || '').trim();
        cur.cx = (cur.cx + nx.cx) / 2;
        i++;
      }
      out.push(cur);
    }
    return out;
  }

  /** 课表网格：表头一行有 ≥2 个星期且带坐标，下面每行「节次 + 各列课程」 */
  function parseGrid(lines, opts) {
    var items = [];
    var cols = null;
    var tol = 90;
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      var text = line.text || '';
      var wdTokens = extractWeekdayTokens(text);
      var uniq = uniqueWeekdays(wdTokens);
      var segs = lineSegments(line);
      // 表头：一行里 ≥2 个不同星期
      if (uniq.length >= 2 && segs) {
        var newCols = [];
        mergeHeaderSegs(segs).forEach(function (sg) {
          var toks = extractWeekdayTokens(sg.text);
          if (!toks.length) return;
          var totalLen = sg.text.length || 1;
          // 片段里可能拼了多个星期（如 "周一周二"），按字符位置均分估算列中心
          var baseStart = sg.cx;
          toks.forEach(function (tk) {
            var offset = (tk.index + tk.len / 2) / totalLen - 0.5;
            var approx = baseStart + offset * 20; // 单片段宽度未知时给很小的偏移，仅用于同片段内排序
            newCols.push({ wd: tk.wd, cx: baseStart + offset, order: tk.index });
          });
        });
        // 去重（同星期保留第一个），按横向顺序保留星期顺序
        var seen = {};
        var colsOk = [];
        newCols.forEach(function (c) { if (!seen[c.wd]) { seen[c.wd] = true; colsOk.push(c); } });
        if (colsOk.length >= 2) {
          cols = colsOk;
          var xs = cols.map(function (c) { return c.cx; }).sort(function (a, b) { return a - b; });
          var gaps = [];
          for (var gi = 1; gi < xs.length; gi++) gaps.push(xs[gi] - xs[gi - 1]);
          gaps.sort(function (a, b) { return a - b; });
          var medianGap = gaps[Math.floor(gaps.length / 2)] || 160;
          tol = Math.max(70, Math.min(260, medianGap * 0.62));
          continue;
        }
      }
      if (!cols) continue;
      var slot = extractSlot(text, opts);
      if (!slot) continue;
      // 去掉表头行本身（若同时含星期与节次则不是表头）
      var rowSegs = segs;
      if (!rowSegs) continue; // 没有坐标无法判断列归属
      var minColX = cols.reduce(function (m, c) { return Math.min(m, c.cx); }, Infinity);
      var groups = {};
      rowSegs.forEach(function (sg) {
        var st = sg.text.trim();
        if (!st) return;
        // 跳过左侧节次/时间标签列（OCR 常把「第 5-6 节」拆成 第 / 5-6 / 节 几个片段，或只剩一个「节」）
        if (sg.cx < minColX - tol) return;
        if (/^[第节\d:：\-~–—至到、,]+$/.test(st)) return;
        // 归属最近的星期列
        var best = null, bestD = Infinity;
        cols.forEach(function (c) {
          var d = Math.abs(c.cx - sg.cx);
          if (d < bestD) { bestD = d; best = c; }
        });
        if (!best || bestD > tol) return;
        (groups[best.wd] = groups[best.wd] || []).push({ text: st, cx: sg.cx });
      });
      cols.forEach(function (c) {
        var parts = (groups[c.wd] || []).sort(function (a, b) { return a.cx - b.cx; });
        if (!parts.length) return;
        var rawTitle = '';
        parts.forEach(function (p) {
          var t = p.text.trim();
          if (!t) return;
          if (!rawTitle) rawTitle = t;
          else if (/[A-Za-z0-9]$/.test(rawTitle) && /^[A-Za-z0-9]/.test(t)) rawTitle += ' ' + t;
          else rawTitle += t;
        });
        var title = cleanTitle(rawTitle);
        if (!looksLikeTitle(title)) return;
        items.push({
          title: title, weekdays: [c.wd], startMin: slot.startMin, endMin: slot.endMin,
          repeat: true, periodEstimated: !!slot.estimated, source: 'grid'
        });
      });
    }
    return items;
  }

  /** 列表式：按「星期 → 节次/时间 → 课程名」或一行完整信息解析 */
  function parseList(lines, opts) {
    var items = [];
    var curDays = [];
    var awaitSlot = null; // { days, startMin, endMin, estimated }
    var pendingTitle = '';
    var lastTitleLine = '';
    for (var i = 0; i < lines.length; i++) {
      var raw = lines[i].text || '';
      var text = raw.trim();
      if (!text) continue;
      var wdToks = extractWeekdayTokens(text);
      var days = uniqueWeekdays(wdToks);
      var slot = extractSlot(text, opts);
      var titleCandidate = cleanTitle(text);
      var dateTok = findDateToken(text, opts && opts.now);

      // 含明确日期或明显是表头的行不参与每周列表解析
      if (dateTok) { continue; }
      if (!slot && days.length >= 2 && looksLikeTitle(titleCandidate) === false) {
        // 多个星期并列且没有其它文字：带分隔符（、,/和）→ 多天分组标题（如「周一、周三」），后面跟着节次/课程；
        // 只用空格隔开的（如「周一 周二 周三 周四」）→ 表头行，跳过
        if (/[、，,\/／和及与+＋]/.test(text)) { curDays = days; awaitSlot = null; continue; }
        curDays = []; awaitSlot = null; continue;
      }
      if (!slot && days.length >= 2 && !/[A-Za-z\u4e00-\u9fa5]{2,}/.test(stripMarkers(text))) {
        // 表头行（多个星期并列）
        curDays = []; awaitSlot = null; continue;
      }

      // 情况 A：星期 + 时间/节次（+ 标题）在同一行
      if (days.length && slot) {
        var titleA = cleanTitle(text);
        if (looksLikeTitle(titleA)) {
          days.forEach(function (wd) {
            items.push({
              title: titleA, weekdays: [wd], startMin: slot.startMin, endMin: slot.endMin,
              repeat: true, periodEstimated: !!slot.estimated, source: 'list'
            });
          });
          awaitSlot = null; pendingTitle = ''; continue;
        }
        // 没有标题：记录待补标题（可能是标题在上一行/下一行）
        var titleBefore = pendingTitle || lastTitleLine;
        if (titleBefore && looksLikeTitle(titleBefore) && !isNoiseLine(titleBefore)) {
          days.forEach(function (wd) {
            items.push({
              title: titleBefore, weekdays: [wd], startMin: slot.startMin, endMin: slot.endMin,
              repeat: true, periodEstimated: !!slot.estimated, source: 'list'
            });
          });
          pendingTitle = '';
        } else {
          awaitSlot = { days: days, startMin: slot.startMin, endMin: slot.endMin, estimated: !!slot.estimated };
        }
        continue;
      }

      // 情况 B：只有星期（作为日期分组标题）
      if (days.length && !slot) {
        var restTitle = cleanTitle(text);
        if (!looksLikeTitle(restTitle)) {
          curDays = days;
          awaitSlot = null;
          continue;
        }
        // 「周一 高等数学」没有时间：忽略或作为待补（留给后面时间行）
        pendingTitle = restTitle;
        curDays = days;
        continue;
      }

      // 情况 C/D：有时间/节次，没有星期 → 用当前星期（日期分组）
      if (slot && !days.length) {
        if (!curDays.length) continue;
        var titleC = cleanTitle(text);
        if (looksLikeTitle(titleC)) {
          curDays.forEach(function (wd) {
            items.push({
              title: titleC, weekdays: [wd], startMin: slot.startMin, endMin: slot.endMin,
              repeat: true, periodEstimated: !!slot.estimated, source: 'list'
            });
          });
          awaitSlot = null; pendingTitle = '';
        } else {
          awaitSlot = { days: curDays.slice(), startMin: slot.startMin, endMin: slot.endMin, estimated: !!slot.estimated };
        }
        continue;
      }

      // 情况 F：纯文本行 → 作为待定标题
      if (!slot && !days.length) {
        if (isNoiseLine(text)) continue;
        var cand = cleanTitle(text);
        if (!looksLikeTitle(cand)) continue;
        if (awaitSlot) {
          awaitSlot.days.forEach(function (wd) {
            items.push({
              title: cand, weekdays: [wd], startMin: awaitSlot.startMin, endMin: awaitSlot.endMin,
              repeat: true, periodEstimated: !!awaitSlot.estimated, source: 'list'
            });
          });
          awaitSlot = null; pendingTitle = '';
        } else {
          pendingTitle = cand;
          lastTitleLine = cand;
        }
      }
    }
    return items;
  }

  /** 日期：2026-12-31 / 2026/12/31 / 2026年12月31日 / 12月31日 / 12/31 / 今天... */
  function findDateToken(text, now) {
    var s = text;
    var m;
    if ((m = /(\d{4})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})\s*[日号]?/.exec(s))) {
      var y = +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        return { date: dateKey(new Date(y, mo - 1, d)), raw: m[0], index: m.index, len: m[0].length };
      }
    }
    if ((m = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/.exec(s))) {
      var mo2 = +m[1], d2 = +m[2];
      if (mo2 >= 1 && mo2 <= 12 && d2 >= 1 && d2 <= 31) {
        var yy = now.getFullYear();
        var dt = new Date(yy, mo2 - 1, d2);
        if (dt.getTime() < startOfDay(now).getTime() - 180 * 86400000) dt = new Date(yy + 1, mo2 - 1, d2);
        return { date: dateKey(dt), raw: m[0], index: m.index, len: m[0].length };
      }
    }
    if ((m = /(?:^|[^\d:])(\d{1,2})\s*[\/]\s*(\d{1,2})(?:[^\d:]|$)/.exec(s))) {
      var mo3 = +m[1], d3 = +m[2];
      if (mo3 >= 1 && mo3 <= 12 && d3 >= 1 && d3 <= 31) {
        var yy3 = now.getFullYear();
        var dt3 = new Date(yy3, mo3 - 1, d3);
        if (dt3.getTime() < startOfDay(now).getTime() - 180 * 86400000) dt3 = new Date(yy3 + 1, mo3 - 1, d3);
        return { date: dateKey(dt3), raw: m[0].trim(), index: m.index, len: m[0].length };
      }
    }
    if ((m = /(今天|今日|明天|明日|后天|大后天)/.exec(s))) {
      var off = { '今天': 0, '今日': 0, '明天': 1, '明日': 1, '后天': 2, '大后天': 3 }[m[1]];
      return { date: dateKey(addDays(startOfDay(now), off)), raw: m[0], index: m.index, len: m[0].length };
    }
    return null;
  }

  /** 某星期从 now 起最近一次（今天已过则该次顺延 7 天）；weekOffset=1 表示「下周X」 */
  function nextDateForWeekday(wd, endMin, now, weekOffset) {
    var today = startOfDay(now);
    var daysUntil = (wd - now.getDay() + 7) % 7;
    if (daysUntil === 0 && endMin != null && endMin <= now.getHours() * 60 + now.getMinutes()) daysUntil = 7;
    if (weekOffset === 1) daysUntil += 7;
    return dateKey(addDays(today, daysUntil));
  }

  /** 单次日程 / 会议截图 */
  function parseSingle(lines, opts) {
    var now = (opts && opts.now) ? new Date(opts.now) : new Date();
    var items = [];
    var pendingDate = null;
    var pendingTitle = '';

    function nextTitle(idx) {
      for (var k = idx + 1; k < Math.min(lines.length, idx + 3); k++) {
        var t = lines[k].text.trim();
        if (!t) continue;
        if (findDateToken(t, now) || extractSlot(t) || extractSingleTime(t)) continue;
        if (isNoiseLine(t)) continue;
        var c = cleanTitle(t);
        if (looksLikeTitle(c)) return c;
      }
      return '';
    }

    for (var i = 0; i < lines.length; i++) {
      var text = (lines[i].text || '').trim();
      if (!text) continue;
      var dateTok = findDateToken(text, now);
      var range = extractTimeRange(text);
      var period = !range ? extractPeriod(text, opts && opts.periodLegend) : null;
      var singleTime = !range && !period ? extractSingleTime(text) : null;
      var wdToks = extractWeekdayTokens(text);
      var days = uniqueWeekdays(wdToks);
      var hasTime = !!(range || period || singleTime);

      if (dateTok && hasTime) {
        var startMin = range ? range.startMin : (period ? period.startMin : singleTime.startMin);
        var endMin = range ? range.endMin : (period ? period.endMin : Math.min(1439, singleTime.startMin + 60));
        var title = cleanTitle(text);
        if (!looksLikeTitle(title)) title = pendingTitle || nextTitle(i);
        if (looksLikeTitle(title)) {
          items.push({
            title: title, weekdays: [], date: dateTok.date, startMin: startMin, endMin: endMin,
            repeat: false, periodEstimated: !!period, source: 'single'
          });
        }
        pendingDate = null; pendingTitle = '';
        continue;
      }
      if (dateTok && !hasTime) {
        pendingDate = dateTok.date;
        var tOnly = cleanTitle(text);
        if (looksLikeTitle(tOnly)) pendingTitle = tOnly;
        continue;
      }
      if (!dateTok && hasTime && pendingDate) {
        var s2 = range ? range.startMin : (period ? period.startMin : singleTime.startMin);
        var e2 = range ? range.endMin : (period ? period.endMin : Math.min(1439, singleTime.startMin + 60));
        var t2 = cleanTitle(text);
        if (!looksLikeTitle(t2)) t2 = pendingTitle || nextTitle(i);
        if (looksLikeTitle(t2)) {
          items.push({
            title: t2, weekdays: [], date: pendingDate, startMin: s2, endMin: e2,
            repeat: false, periodEstimated: !!period, source: 'single'
          });
        }
        pendingDate = null; pendingTitle = '';
        continue;
      }
      // 没有明确日期，但写了星期 + 具体时间：按最近一次的该星期
      // （只有「星期 + 节次」不建单次日程：那是课表行，应交给每周重复解析，避免同一门课出现两次）
      if (!dateTok && (range || singleTime) && days.length && !pendingDate) {
        var s3 = range ? range.startMin : singleTime.startMin;
        var e3 = range ? range.endMin : Math.min(1439, singleTime.startMin + 60);
        var t3 = cleanTitle(text);
        if (!looksLikeTitle(t3)) t3 = pendingTitle || nextTitle(i);
        if (looksLikeTitle(t3)) {
          var nextWeek = false;
          wdToks.forEach(function (tk) {
            var before = text.slice(Math.max(0, tk.index - 2), tk.index);
            if (/下周|下星期|下礼拜/.test(before) || /下(?:周|星期|礼拜)/.test(text)) nextWeek = true;
          });
          days.forEach(function (wd) {
            items.push({
              title: t3, weekdays: [], date: nextDateForWeekday(wd, e3, now, nextWeek ? 1 : 0),
              startMin: s3, endMin: e3, repeat: false, periodEstimated: false, source: 'single'
            });
          });
        }
        continue;
      }
      // 纯文本行：可能作为下一行时间的标题
      if (!hasTime) {
        if (isNoiseLine(text)) continue;
        var c3 = cleanTitle(text);
        if (looksLikeTitle(c3)) pendingTitle = c3;
      }
    }
    return items;
  }

  function itemKey(it) {
    if (it.repeat && it.weekdays && it.weekdays.length) {
      return 'w|' + it.weekdays.slice().sort().join(',') + '|' + it.startMin + '|' + it.endMin + '|' + it.title;
    }
    return 's|' + (it.date || '') + '|' + it.startMin + '|' + it.endMin + '|' + it.title;
  }
  function dedupeItems(items) {
    var out = [], seen = {};
    (items || []).forEach(function (it) {
      if (!it || !it.title || !(it.endMin > it.startMin)) return;
      var k = itemKey(it);
      if (seen[k]) return;
      seen[k] = true;
      out.push(it);
      if (out.length >= MAX_ITEMS) return;
    });
    return out.slice(0, MAX_ITEMS);
  }
  function sortItems(items) {
    return items.slice().sort(function (a, b) {
      var ka = a.repeat ? ((a.weekdays && a.weekdays.length ? a.weekdays[0] : 0) * 10000) : (a.date || '');
      var kb = b.repeat ? ((b.weekdays && b.weekdays.length ? b.weekdays[0] : 0) * 10000) : (b.date || '');
      if (ka < kb) return -1;
      if (ka > kb) return 1;
      return (a.startMin - b.startMin) || String(a.title).localeCompare(String(b.title));
    });
  }

  function singleFromWeekly(it, wd, now) {
    var today = startOfDay(now);
    var daysUntil = (wd - now.getDay() + 7) % 7;
    var nowMin = now.getHours() * 60 + now.getMinutes();
    if (daysUntil === 0 && it.endMin <= nowMin) daysUntil = 7;
    var date = dateKey(addDays(today, daysUntil));
    return {
      title: it.title, weekdays: [], date: date, startMin: it.startMin, endMin: it.endMin,
      repeat: false, periodEstimated: !!it.periodEstimated, source: 'single'
    };
  }

  /* ================= 8.22：多张截图 + 手动说明综合识别 ================= */

  /** 是否含具体日期（年月日 / X月X日 / X/X；注意不要把「1-2节」误判成日期） */
  function hasDateLike(text) {
    var s = String(text || '');
    if (/(?:^|[^\d:])\d{4}\s*[-\/.年]\s*\d{1,2}(?:\s*[-\/.月]\s*\d{1,2})?/.test(s)) return true;
    if (/\d{1,2}\s*月\s*\d{1,2}\s*[日号]?/.test(s)) return true;
    if (/(?:^|[^\d:])\d{1,2}\s*\/\s*\d{1,2}(?:[^\d:]|$)/.test(s)) return true;
    return false;
  }
  /** 带日期/星期的条目如果已按每周重复收录，就不要再多出一条「仅一次」的重复项 */
  function dropCoveredSingles(items) {
    var weeklies = (items || []).filter(function (x) { return x && x.repeat; });
    if (!weeklies.length) return items;
    return items.filter(function (it) {
      if (!it || it.repeat) return true;
      var wd = it.date ? keyToDate(it.date).getDay() : -1;
      if (wd < 0) return true;
      var covered = weeklies.some(function (w) {
        return w.title === it.title && w.startMin === it.startMin && w.endMin === it.endMin &&
          (w.weekdays || []).indexOf(wd) >= 0;
      });
      return !covered;
    });
  }

  function parseHM2(h, m) {
    var hh = parseInt(h, 10), mm = parseInt(m, 10);
    if (!(hh >= 0 && hh <= 23) || !(mm >= 0 && mm <= 59)) return null;
    return hh * 60 + mm;
  }
  var LEGEND_FILLER = /(?:我们|学校|本校|这边|这里|上课|课程|作息|时间表|时间|课表|具体|如下|安排|开始|结束|上午|下午|中午|晚上|早上|左右|每节|一节|分钟|点钟|大概|大约|左右|图\s*\d+|图[一二三四五六七八九十]+|第|是|为|从|自|到|至|有|用|按|照|即|等|的|了|呢|吧|啊|课|节|次|共|各|每天|每周)/g;

  /**
   * 从用户文字里提取「节次 → 时间」对照表（作息时间表），用于换算截图里的第X节。
   * 支持「第1-2节 8:00-9:40」「1、2节 8:00~9:40」「第3节 10:00」「08:00-09:40 第1-2节」等写法；
   * 含星期/日期的行视为日程而不是作息表，避免把课表行误当对照表。
   * @returns {{ranges:Array<{a:number,b:number,startMin:number,endMin:number}>, starts:Object, ends:Object}|null}
   */
  function extractPeriodLegend(text) {
    var norm = normalizeText(text || '');
    if (!norm || !/节/.test(norm)) return null;
    var parts = softenClauseBreaks(norm).split(/[\r\n。；;，,！!？?]+/);
    var ranges = [], starts = {}, ends = {};
    function addRange(a, b, st, en) {
      if (!(a >= 1 && a <= 12)) return false;
      if (!(b >= 1 && b <= 12)) b = a;
      if (b < a) { var t = a; a = b; b = t; }
      if (st == null) return false;
      if (en == null || en <= st) en = Math.min(1439, st + (b - a + 1) * PERIOD_LEN);
      ranges.push({ a: a, b: b, startMin: st, endMin: en });
      for (var p = a; p <= b; p++) {
        if (starts[p] == null) starts[p] = st + (p - a) * PERIOD_LEN;
        ends[p] = Math.min(1439, st + (p - a + 1) * PERIOD_LEN);
      }
      ends[b] = en;
      return true;
    }
    for (var pi = 0; pi < parts.length; pi++) {
      var part = parts[pi].trim();
      if (!part || !/节/.test(part)) continue;
      if (extractWeekdayTokens(part).length) continue; // 带星期的行是日程，不当作息表
      if (hasDateLike(part) || /(今天|明天|后天|今日|明日)/.test(part)) continue;
      var pending = [];
      var work = part;
      // 形式一：「第1-2节 08:00-09:40」「1、2节 8:00~9:40」「第3节 10:00」
      work = work.replace(/第?\s*(\d{1,2})\s*(?:[-~–—至到、]\s*第?\s*(\d{1,2})\s*)?节\s*(?:课)?\s*[:：]?\s*(?:从|自|是|为|约|大概)?\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*(?:[-~–—至到]\s*(\d{1,2})\s*[:：]\s*(\d{2}))?/g,
        function (all, a0, b0, h1, m1, h2, m2) {
          var a = parseInt(a0, 10), b = b0 ? parseInt(b0, 10) : a;
          if (!(a >= 1 && a <= 12)) return all;
          var st = parseHM2(h1, m1);
          var en = h2 != null ? parseHM2(h2, m2) : null;
          if (st == null) return all;
          pending.push([a, b, st, en]);
          return ' ';
        });
      // 形式二：「08:00-09:40 第1-2节」
      work = work.replace(/(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~–—至到]\s*(\d{1,2})\s*[:：]\s*(\d{2})\s*第?\s*(\d{1,2})\s*(?:[-~–—至到、]\s*第?\s*(\d{1,2})\s*)?节/g,
        function (all, h1, m1, h2, m2, a0, b0) {
          var st = parseHM2(h1, m1), en = parseHM2(h2, m2);
          var a = parseInt(a0, 10), b = b0 ? parseInt(b0, 10) : a;
          if (st == null || en == null) return all;
          pending.push([a, b, st, en]);
          return ' ';
        });
      if (!pending.length) continue;
      var rest = work.replace(LEGEND_FILLER, '').replace(/[\s\d:：、,，.。\-~–—至到第节次()（）\[\]【】/\\|]+/g, '');
      if (rest.length > 0) continue; // 还残留其它文字 → 不是单纯的作息对照表
      pending.forEach(function (p) { addRange(p[0], p[1], p[2], p[3]); });
    }
    if (!ranges.length) return null;
    ranges.sort(function (x, y) { return (x.a - y.a) || (x.startMin - y.startMin); });
    return { ranges: ranges, starts: starts, ends: ends };
  }
  function legendBrief(legend) {
    if (!legend || !legend.ranges || !legend.ranges.length) return '';
    return legend.ranges.slice(0, 4).map(function (r) {
      var p = r.a === r.b ? (r.a + '节') : (r.a + '-' + r.b + '节');
      return p + ' ' + fmtHM(r.startMin) + '–' + fmtHM(r.endMin);
    }).join('、') + (legend.ranges.length > 4 ? ' 等' : '');
  }

  /** 对话输入框是单行，用户常常把「作息时间表」和后面的日程连着写：在「时间/节次」与紧随其后的「周X」之间补一个断句 */
  function softenClauseBreaks(text) {
    return String(text || '')
      .replace(/(\d{1,2}\s*[:：]\s*\d{2})(\s*)(?=(?:每)?周[一二三四五六日天])/g, '$1\n')
      .replace(/([节课])(\s*)(?=(?:每)?周[一二三四五六日天])/g, '$1\n');
  }

  /** 把用户的口语说明切成子句，并剔除「空出/别排/提醒/说明」这类指令句，只保留可能是日程的子句 */
  function stripInstructionClauses(text) {
    var parts = softenClauseBreaks(normalizeText(text || '')).split(/[\r\n。；;，,！!？?]+/);
    var out = [];
    parts.forEach(function (raw) {
      var s = raw.trim();
      if (!s) return;
      if (!/[周星期礼拜]|今天|明天|后天|今日|明日/.test(s) && !hasDateLike(s)) return;
      if (!/\d{1,2}\s*[:：]\s*\d{2}|节/.test(s)) return;
      if (/空出|腾出|留出|别排|不要排|不排|别安排|不要安排|避开|绕开|不要占用|留空|休息|提醒|截止|之前完成|前完成|排程|安排一下|帮我|请看|说明|上传|截图|图片/.test(s)) return;
      out.push(s);
    });
    return out;
  }

  /**
   * 从用户的文字说明里提取日程条目（补充/校正截图里没有或缺失的时间）。
   * - 带具体日期/今天明天 的子句 → 一次性日程；
   * - 星期 + 时间/节次 → 每周重复（forceSingle 时换算成最近一次）。
   */
  function analyzeTextSchedule(text, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var lines = stripInstructionClauses(text);
    if (!lines.length) return { items: [], kind: 'none', lines: [] };
    var dateLines = [], weekLines = [];
    lines.forEach(function (l) { (findDateToken(l, now) ? dateLines : weekLines).push(l); });
    function toNormLines(arr) { return arr.map(function (t) { return { text: normalizeText(t), words: [] }; }); }
    var weekItems = weekLines.length ? parseList(toNormLines(weekLines), { now: now, periodLegend: opts.periodLegend }) : [];
    var singleItems = dateLines.length ? parseSingle(toNormLines(dateLines), { now: now, periodLegend: opts.periodLegend }) : [];
    var items = weekItems.concat(singleItems);
    if (opts.forceSingle && weekItems.length) {
      var conv = [];
      weekItems.forEach(function (it) {
        (it.weekdays && it.weekdays.length ? it.weekdays : [now.getDay()]).forEach(function (wd) {
          conv.push(singleFromWeekly(it, wd, now));
        });
      });
      items = conv.concat(singleItems);
    }
    items = dedupeItems(items.map(function (it) {
      // 口语说明里常见「周一 8:00-9:40 是高等数学」，去掉句首的判断词/连接词
      var title = String(it.title || '').replace(/^(?:还有|然后|接着|是|为|有|叫)\s*/, '').trim();
      return Object.assign({}, it, { title: title || it.title, source: it.source || 'text' });
    }));
    return { items: items, kind: items.some(function (x) { return x.repeat; }) ? 'weekly' : (items.length ? 'single' : 'none'), lines: lines };
  }

  function normTitleKey(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\s\-—–_·•,，.。:：;；!！?？'"“”‘’`()（）\[\]【】「」『』<>《》]/g, '');
  }
  function lcsLenSimple(a, b) {
    var m = a.length, n = b.length;
    if (!m || !n) return 0;
    var prev = [], cur = [], i, j;
    for (j = 0; j <= n; j++) { prev.push(0); cur.push(0); }
    for (i = 1; i <= m; i++) {
      for (j = 1; j <= n; j++) {
        cur[j] = a.charAt(i - 1) === b.charAt(j - 1) ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
      }
      var tmp = prev; prev = cur; cur = tmp;
      for (j = 0; j <= n; j++) cur[j] = 0;
    }
    return prev[n];
  }
  /** 标题相似（用于让文字说明/另一张截图里的同一门课对齐）：相同或 LCS 相似度 ≥ 0.5 */
  function similarTitle(a, b) {
    var x = normTitleKey(a), y = normTitleKey(b);
    if (!x || !y) return false;
    if (x === y) return true;
    if (Math.min(x.length, y.length) < 2) return false;
    var lcs = lcsLenSimple(x, y);
    return lcs >= 2 && (lcs / Math.max(x.length, y.length)) >= 0.5;
  }
  function wdIntersect(a, b) {
    var wa = a.weekdays || [], wb = b.weekdays || [];
    for (var i = 0; i < wa.length; i++) if (wb.indexOf(wa[i]) >= 0) return true;
    return false;
  }
  function joinFrom(a, b) {
    var parts = String(a || '').split('+').concat(String(b || '').split('+'));
    var out = [];
    parts.forEach(function (p) { var s = String(p || '').trim(); if (s && out.indexOf(s) < 0) out.push(s); });
    return out.join('+');
  }
  function rangeLabel(it) { return fmtHM(it.startMin) + '–' + fmtHM(it.endMin); }

  /**
   * 合并多来源条目（按输入顺序：先图片，后文字说明；同类条目才合并）：
   *  - 同标题 + 同星期/同日期：时间相同 → 合并来源；不同 → 文字说明的覆盖截图（并提示校正）/ 明确时间覆盖节次估算 /
   *    同为明确时间且冲突 → 两条都保留并提醒核对。
   */
  function mergeLabeled(rawItems) {
    var out = [], notes = [], warnings = [];
    (rawItems || []).forEach(function (it) {
      if (!it || !it.title || !(it.endMin > it.startMin)) return;
      var match = null;
      for (var i = 0; i < out.length; i++) {
        var o = out[i];
        if (!!o.repeat !== !!it.repeat) continue;
        if (!similarTitle(o.title, it.title)) continue;
        if (it.repeat) {
          var sameSrcSameSlot = o.from === it.from && o.sourceKind === it.sourceKind &&
            o.startMin === it.startMin && o.endMin === it.endMin && !!o.periodEstimated === !!it.periodEstimated;
          if (!wdIntersect(o, it) && !sameSrcSameSlot) continue;
        }
        else { if (!it.date || o.date !== it.date) continue; }
        match = o; break;
      }
      if (!match) { out.push(Object.assign({}, it)); return; }
      var fromText = it.sourceKind === 'text';
      var oFromText = match.sourceKind === 'text';
      if (it.repeat) {
        var sameTime = match.startMin === it.startMin && match.endMin === it.endMin;
        if (match.weekdays.length > 1 && it.weekdays.length === 1) {
          // 多星期条目里只校正/合并其中一天：把重叠的星期拆出来单独处理
          var hitDay = match.weekdays.indexOf(it.weekdays[0]) >= 0;
          if (hitDay) {
            var restDays = match.weekdays.filter(function (w) { return w !== it.weekdays[0]; });
            match.weekdays = restDays;
            var split = Object.assign({}, match, it, { weekdays: [it.weekdays[0]] });
            split.from = joinFrom(match.from, it.from);
            out.push(split);
            // 继续在循环后处理 split：这里直接按同上规则做一次简单校正判断
            var sp = split;
            if (!sameTime && fromText) {
              var oldSp = rangeLabel(match);
              sp.periodEstimated = false; sp.legend = true;
              notes.push('「' + sp.title + '」已按你的说明换算为 ' + rangeLabel(sp) + '（原识别 ' + oldSp + '）');
            } else if (!sameTime) {
              sp.periodEstimated = false;
            }
            return;
          }
        }
        var uni = match.weekdays.slice();
        (it.weekdays || []).forEach(function (w) { if (uni.indexOf(w) < 0) uni.push(w); });
        if (sameTime) {
          match.weekdays = uni.sort();
          match.from = joinFrom(match.from, it.from);
          if (fromText) {
            match.title = it.title || match.title;
            match.sourceKind = 'text';
            if (match.periodEstimated) { match.periodEstimated = false; match.legend = true; }
          }
          return;
        }
        // 时间不同
        if (fromText && !oFromText) {
          var wasEst = !!match.periodEstimated;
          var oldRange = rangeLabel(match);
          match.title = it.title || match.title;
          match.startMin = it.startMin; match.endMin = it.endMin;
          match.periodEstimated = false; match.legend = true;
          match.weekdays = uni.sort();
          match.from = joinFrom(match.from, it.from);
          match.sourceKind = 'text';
          notes.push('「' + match.title + '」' + (wasEst ? '已按你的说明换算为 ' : '已按你的说明校正为 ') + rangeLabel(match) + '（原识别 ' + oldRange + '）');
          return;
        }
        if (oFromText && !fromText) {
          match.from = joinFrom(match.from, it.from);
          return; // 说明优先，忽略截图里的旧时间
        }
        // 都是截图：明确时间覆盖节次估算
        if (match.periodEstimated && !it.periodEstimated) {
          match.startMin = it.startMin; match.endMin = it.endMin;
          match.periodEstimated = false;
          match.title = it.title || match.title;
          match.from = joinFrom(match.from, it.from);
          return;
        }
        if (!match.periodEstimated && it.periodEstimated) { match.from = joinFrom(match.from, it.from); return; }
        // 都是明确时间（或都是估算）但数值不同 → 可能同一天不同时段，两条都保留并提醒
        warnings.push('「' + it.title + '」在不同来源里的时间不一致（' + rangeLabel(match) + ' / ' + rangeLabel(it) + '），请确认保留哪一项');
        out.push(Object.assign({}, it));
        return;
      }
      // 单次日程
      var sameT = match.startMin === it.startMin && match.endMin === it.endMin;
      if (sameT) {
        if (fromText) {
          if (normTitleKey(it.title).length >= normTitleKey(match.title).length) match.title = it.title;
          match.sourceKind = 'text';
        }
        if (match.periodEstimated && !it.periodEstimated) match.periodEstimated = false;
        match.from = joinFrom(match.from, it.from);
        return;
      }
      if (fromText && !oFromText) {
        var wasEst2 = !!match.periodEstimated;
        var oldRange2 = rangeLabel(match);
        if (normTitleKey(it.title).length > normTitleKey(match.title).length) match.title = it.title;
        match.startMin = it.startMin; match.endMin = it.endMin;
        match.periodEstimated = false;
        match.from = joinFrom(match.from, it.from);
        match.sourceKind = 'text';
        notes.push('「' + match.title + '」' + (wasEst2 ? '已按你的说明换算为 ' : '已按你的说明校正为 ') + rangeLabel(match) + '（原识别 ' + oldRange2 + '）');
        return;
      }
      if (oFromText && !fromText) { match.from = joinFrom(match.from, it.from); return; }
      if (match.periodEstimated && !it.periodEstimated) {
        match.startMin = it.startMin; match.endMin = it.endMin; match.periodEstimated = false;
        match.title = it.title || match.title;
        match.from = joinFrom(match.from, it.from);
        return;
      }
      if (!match.periodEstimated && it.periodEstimated) { match.from = joinFrom(match.from, it.from); return; }
      warnings.push('「' + it.title + '」在不同来源里的时间不一致（' + rangeLabel(match) + ' / ' + rangeLabel(it) + '），请确认保留哪一项');
      out.push(Object.assign({}, it));
    });
    var uniq = [], seen = {};
    out.forEach(function (it) {
      var k = itemKey(it);
      if (seen[k]) { seen[k].from = joinFrom(seen[k].from, it.from); return; }
      seen[k] = it; uniq.push(it);
    });
    return { items: uniq.slice(0, MAX_ITEMS), notes: notes, warnings: warnings };
  }

  /**
   * 多来源综合识别：多张截图 OCR + 每张图的补充说明 + 整体文字说明。
   * - sources: [{ key:'图1', ocr, caption? }]
   * - opts: { hint, now, periodLegend? }
   * 1) 从说明/图注里提取节次时间表，用于换算所有截图中的「第X节」；
   * 2) 每张截图独立识别（各自带图注 + 整体说明，避免不同图片的行坐标互相干扰）；
   * 3) 从说明文字里提取日程（补充截图没有的时间/课程，也支持单次日程）；
   * 4) 合并去重、文字说明校正时间、冲突提醒，条目带 from（图1 / 图2 / 说明 / 图1+说明）。
   */
  function analyzeMany(sources, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var list = (Array.isArray(sources) ? sources : []).map(function (s, i) {
      return {
        key: String((s && s.key) || ('图' + (i + 1))),
        ocr: (s && s.ocr) || '',
        caption: String((s && s.caption) || '').trim(),
        textOnly: !!(s && s.textOnly)
      };
    });
    var hint = String(opts.hint || '').trim();
    var allTextParts = [];
    if (hint) allTextParts.push(hint);
    list.forEach(function (s) { if (s.caption) allTextParts.push(s.caption); });
    var legend = opts.periodLegend || extractPeriodLegend(allTextParts.join('\n'));
    var textBlob = allTextParts.join('\n');
    var forceSingle = /(只|仅).{0,6}(一次|本周|这周|单次)|不用每周|不是每周|只排一次|单次|临时一次/.test(normalizeText(textBlob));

    // 全局每周信号：多张图合起来有多个星期、或出现节次 / 「课表」字样 → 单张只有一行的截图也按每周理解
    var allOcrText = '';
    list.forEach(function (s) {
      if (s.textOnly) return;
      var ls = normalizeLines(s.ocr).map(function (l) { return l.text; }).join('\n');
      if (ls) allOcrText += (allOcrText ? '\n' : '') + ls;
    });
    var globText = normalizeText(allOcrText + '\n' + textBlob);
    var wdCount = uniqueWeekdays(extractWeekdayTokens(allOcrText + '\n' + textBlob)).length;
    var hasPeriodMark = /第?\s*\d{1,2}\s*(?:(?:-|~|–|—|至|到|、|,)\s*(?:第\s*)?\d{1,2}\s*)?节/.test(globText);
    var globalWeekly = !forceSingle && (wdCount >= 2 || /(每周|课程表|周课表|课表)/.test(globText) || (hasPeriodMark && /(课程|课)/.test(globText)));

    var notes = [], warnings = [], labeled = [];
    list.forEach(function (s) {
      if (s.textOnly) return;
      var hintParts = [];
      if (s.caption) hintParts.push(s.caption);
      if (hint) hintParts.push(hint);
      if (globalWeekly) hintParts.push('这是每周重复的课程表');
      var fullHint = hintParts.join('\n');
      var r = analyze(s.ocr, { hint: fullHint, now: now, periodLegend: legend });
      var items = r.items || [];
      items.forEach(function (it) {
        labeled.push(Object.assign({}, it, { from: s.key, sourceKind: 'image' }));
      });
      (r.notes || []).forEach(function (n) {
        if (/^按固定课程表识别为每周重复日程|^识别到多个星期/.test(n) && notes.indexOf(n) >= 0) return;
        if (notes.indexOf(n) < 0) notes.push(n);
      });
      if (!items.length && list.length > 1 && !legend) {
        (r.warnings || []).forEach(function (w) {
          var line = s.key + '：' + w;
          if (warnings.indexOf(line) < 0) warnings.push(line);
        });
      }
    });
    // 文字说明（整体说明 + 图注）
    var textRes = analyzeTextSchedule(textBlob, { now: now, periodLegend: legend, forceSingle: forceSingle });
    (textRes.items || []).forEach(function (it) {
      labeled.push(Object.assign({}, it, { from: '说明', sourceKind: 'text' }));
    });
    var merged = mergeLabeled(labeled);
    var items = sortItems(dedupeItems(merged.items || []));
    var finalNotes = [];
    if (legend && items.length) finalNotes.push('已按你补充的节次时间表换算上课时间（' + legendBrief(legend) + '）');
    finalNotes = finalNotes.concat(merged.notes || []).concat(notes);
    var finalWarn = (merged.warnings || []).concat(warnings);
    var kind = 'none';
    if (items.length) kind = items.some(function (it) { return it.repeat; }) ? 'weekly' : 'single';
    if (!items.length && !finalWarn.length) {
      finalWarn.push(allOcrText.trim() || textBlob.trim()
        ? '没有从截图或说明里识别到明确的时间安排（需要包含星期/日期，以及时间或节次）'
        : '截图里没有识别到文字，也没有填写说明');
    }
    var seenNote = {}, outNotes = [];
    finalNotes.forEach(function (n) { var k = String(n || '').trim(); if (k && !seenNote[k]) { seenNote[k] = 1; outNotes.push(k); } });
    var seenWarn = {}, outWarn = [];
    finalWarn.forEach(function (n) { var k = String(n || '').trim(); if (k && !seenWarn[k]) { seenWarn[k] = 1; outWarn.push(k); } });
    return {
      kind: kind, items: items, notes: outNotes, warnings: outWarn,
      source: 'rules', legendUsed: !!legend, legend: legend,
      textItems: (textRes.items || []).length
    };
  }

  /**
   * 分析截图 OCR 内容
   * @param {string|{text?:string,lines?:Array}} ocr
   * @param {{hint?:string, now?:Date|string|number}} opts
   * @returns {{kind:'weekly'|'single'|'none', items:Array, notes:Array<string>, warnings:Array<string>, source:'rules'}}
   */
  function analyze(ocr, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var lines = normalizeLines(ocr);
    var fullText = normalizeText(lines.map(function (l) { return l.text; }).join('\n'));
    var hint = normalizeText(String(opts.hint || ''));
    var notes = [], warnings = [];

    var forceSingle = /(只|仅).{0,6}(一次|本周|这周|单次)|不用每周|不是每周|只排一次|单次|临时一次/.test(hint);
    var forceWeekly = /(每周|周课表|课程表|课表|每周都|每周重复)/.test(hint) || /(每周|课程表|周课表|课表)/.test(fullText);
    var wdAll = extractWeekdayTokens(fullText);
    var distinctWd = uniqueWeekdays(wdAll);
    var periodCount = 0;
    var reP = /第?\s*\d{1,2}\s*(?:(?:-|~|–|—|至|到|、|,)\s*(?:第\s*)?\d{1,2}\s*)?节/g;
    while (reP.exec(fullText)) periodCount++;
    var weekSignal = !forceSingle && (forceWeekly || periodCount > 0 || distinctWd.length >= 2);

    var parseOpts = { now: now, periodLegend: opts.periodLegend || null };
    var weeklyItems = dedupeItems(parseGrid(lines, parseOpts).concat(parseList(lines, parseOpts)));
    var singleItems = dedupeItems(parseSingle(lines, parseOpts));
    var items = [];
    var kind = 'none';

    if (forceSingle) {
      if (weeklyItems.length || singleItems.length) {
        var conv = [];
        weeklyItems.forEach(function (it) {
          (it.weekdays && it.weekdays.length ? it.weekdays : [now.getDay()]).forEach(function (wd) {
            conv.push(singleFromWeekly(it, wd, now));
          });
        });
        conv = conv.length ? conv.concat(singleItems) : singleItems;
        items = dedupeItems(conv);
        kind = items.length ? 'single' : 'none';
        if (items.length && weeklyItems.length) notes.push('按你的说明，只排最近一次（不设为每周重复）');
      }
    } else if (weekSignal && weeklyItems.length) {
      items = dedupeItems(weeklyItems.concat(singleItems)); kind = 'weekly';
      notes.push(forceWeekly ? '按固定课程表识别为每周重复日程' : '识别到多个星期/节次，按每周重复日程处理');
    } else if (singleItems.length) {
      items = singleItems; kind = 'single';
    } else if (weeklyItems.length) {
      items = weeklyItems; kind = 'weekly';
      notes.push('识别到多个星期/节次，按每周重复日程处理');
    }

    items = dropCoveredSingles(sortItems(dedupeItems(items)));
    if (items.length) {
      var est = items.filter(function (it) { return it.periodEstimated; }).length;
      if (est > 0) notes.push('「第X节」按常见高校作息估算（1-2节 08:00–09:40、3-4节 10:00–11:40、5-6节 14:00–15:40…），可在确认前修改时间');
      if (kind === 'single' && items.some(function (it) { return it.weekdays.length === 0 && it.date; })) notes.push('已识别为一次性日程（只影响对应日期）');
    } else {
      warnings.push(fullText.trim() ? '没有从截图里识别到明确的时间安排（需要包含星期/日期与时间或节次）' : '截图里没有识别到文字');
    }
    if (forceWeekly && kind !== 'weekly' && items.length === 0) warnings.push('图片里没有找到可用的课程时间，请检查截图是否清晰或时间写在文字说明里');
    return { kind: kind, items: items, notes: notes, warnings: warnings, source: 'rules' };
  }

  /** 条目 → 固定日程事件（每周重复用 repeat:'weekly' + weekdays，单次用 date） */
  function toEvents(items, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var today = opts.todayKey || dateKey(startOfDay(now));
    var uid = typeof opts.uid === 'function' ? opts.uid : function (p) { return p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); };
    var out = [];
    (items || []).forEach(function (it) {
      if (!it || !it.title) return;
      var startMin = Math.max(0, Math.min(1439, Math.round(Number(it.startMin) || 0)));
      var endMin = Math.max(0, Math.min(1439, Math.round(Number(it.endMin) || 0)));
      if (!(endMin > startMin)) return;
      var weekly = !!it.repeat && Array.isArray(it.weekdays) && it.weekdays.length > 0;
      if (weekly) {
        out.push({
          id: uid('evt'), title: String(it.title).slice(0, 40), kind: 'event',
          date: it.date && /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : today,
          startMin: startMin, endMin: endMin,
          repeat: 'weekly', weekdays: it.weekdays.slice().sort().filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }),
          source: 'image'
        });
      } else {
        var date = (it.date && /^\d{4}-\d{2}-\d{2}$/.test(it.date)) ? it.date : today;
        out.push({
          id: uid('evt'), title: String(it.title).slice(0, 40), kind: 'event',
          date: date, startMin: startMin, endMin: endMin, source: 'image'
        });
      }
    });
    return out;
  }

  /** 从待加入条目中剔除「已有相同日程」的部分，返回新的条目（去重按星期逐天判断） */
  function filterNewItems(existingEvents, items, opts) {
    var now = opts && opts.now ? new Date(opts.now) : new Date();
    var existing = (existingEvents || []).filter(Boolean);
    var fresh = [];
    var skipped = 0;
    (items || []).forEach(function (it) {
      if (!it) return;
      if (it.repeat && Array.isArray(it.weekdays) && it.weekdays.length) {
        var remain = it.weekdays.filter(function (wd) {
          return !existing.some(function (e) {
            if (!e || e.startMin !== it.startMin || e.endMin !== it.endMin || (e.title || '') !== it.title) return false;
            if (e.repeat === 'weekly' && Array.isArray(e.weekdays)) return e.weekdays.indexOf(wd) >= 0;
            if (!e.repeat && e.date) return keyToDate(e.date).getDay() === wd;
            return false;
          });
        });
        if (!remain.length) { skipped++; return; }
        fresh.push(Object.assign({}, it, { weekdays: remain }));
      } else {
        var dup = existing.some(function (e) {
          if (!e || e.startMin !== it.startMin || e.endMin !== it.endMin || (e.title || '') !== it.title) return false;
          if (e.repeat === 'weekly' && Array.isArray(e.weekdays) && it.date) return e.weekdays.indexOf(keyToDate(it.date).getDay()) >= 0;
          return e.date === it.date;
        });
        if (dup) { skipped++; return; }
        fresh.push(it);
      }
    });
    return { items: fresh, skipped: skipped };
  }

  /** 展示用文案：「每周一、三 08:00–09:40」或「12/31 周四 14:00–15:30」 */
  function describeItem(it, opts) {
    if (!it) return '';
    var period = fmtHM(it.startMin) + '–' + fmtHM(it.endMin);
    if (it.repeat && it.weekdays && it.weekdays.length) {
      return '每周' + it.weekdays.map(function (wd) { return WEEK_CN[wd].replace(/^周/, ''); }).join('、') + ' ' + period;
    }
    var d = it.date ? keyToDate(it.date) : null;
    if (d && !isNaN(d.getTime())) {
      return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + WEEK_CN[d.getDay()] + ' ' + period;
    }
    return period;
  }
  function summaryText(result) {
    if (!result || !result.items || !result.items.length) return '未识别到时间安排';
    var all = result.items || [];
    var weekly = all.filter(function (it) { return !!it.repeat; });
    var singles = all.filter(function (it) { return !it.repeat; });
    var singleTail = singles.length ? ('；另 ' + singles.length + ' 项一次性日程') : '';
    if (weekly.length) {
      var slots = weekly.length;
      var days = {};
      var titles = {};
      weekly.forEach(function (it) {
        (it.weekdays || []).forEach(function (w) { days[w] = true; });
        titles[it.title] = true;
      });
      return '每周课程表 · ' + Object.keys(titles).length + ' 门 / ' + slots + ' 个时段（' +
        Object.keys(days).map(function (w) { return WEEK_CN[+w]; }).join('、') + '）' + singleTail;
    }
    return '日程 · ' + all.length + ' 项（' +
      all.slice(0, 3).map(function (it) { return it.title; }).join('、') + (all.length > 3 ? ' 等' : '') + '）';
  }

  return {
    WEEK_CN: WEEK_CN,
    PERIOD_STARTS: PERIOD_STARTS,
    analyze: analyze,
    analyzeMany: analyzeMany,
    analyzeTextSchedule: analyzeTextSchedule,
    extractPeriodLegend: extractPeriodLegend,
    mergeLabeled: mergeLabeled,
    similarTitle: similarTitle,
    stripInstructionClauses: stripInstructionClauses,
    toEvents: toEvents,
    filterNewItems: filterNewItems,
    describeItem: describeItem,
    summaryText: summaryText,
    extractWeekdayTokens: extractWeekdayTokens,
    extractTimeRange: extractTimeRange,
    extractPeriod: extractPeriod,
    cleanTitle: cleanTitle,
    fmtHM: fmtHM,
    dateKey: dateKey,
    keyToDate: keyToDate
  };
});
