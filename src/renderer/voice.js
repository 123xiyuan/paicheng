/*
 * 语音转写纠错（纯逻辑，可 Node 直测）
 * 语音识别出来的口语文本（「明天上午九点到十一点开会」「两点半」）不能被解析器直接识别，
 * 这里把数字/时间/时长统一成解析器（parser.js / chat.js）能识别的写法：
 *   上午九点 → 上午9点；两点半 → 2点半；九点一刻 → 9点15分；二十分钟 → 20分钟；一个半小时 → 1.5小时
 * 同时去掉识别结果里常见的口头禅、标点与空词。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Voice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CN_DIGIT = { '零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  var CN_UNIT = { '十': 10, '百': 100, '千': 1000 };

  /** 中文数字 → 阿拉伯数字（支持 0-9999、口语“零五”= 5 这类逐位读法） */
  function cnNumToInt(str) {
    if (str == null) return null;
    var s = String(str).trim();
    if (!s) return null;
    if (/^\d+(?:\.\d+)?$/.test(s)) return parseFloat(s);
    if (s === '十') return 10;
    // 逐位读法：零五 / 一二 / 二零二五
    if (/^[零〇一二两三四五六七八九]+$/.test(s)) {
      if (s.length === 1) return CN_DIGIT[s];
      // 「二五」这种逐位读法只在两位且无十/百时出现；但「二三」更可能是序号，转成数字串更安全
      var digits = '';
      for (var k = 0; k < s.length; k++) digits += String(CN_DIGIT[s[k]]);
      return parseInt(digits, 10);
    }
    // 结构化：十二、二十、二十三、一百零五、一百二十
    var m = /^([一二两三四五六七八九])?百([零〇])?([一二两三四五六七八九])?([十])?([一二两三四五六七八九])?$/.exec(s);
    if (m) {
      var h = m[1] ? CN_DIGIT[m[1]] * 100 : 100;
      var t = 0, o = 0;
      if (m[2]) {
        // 一百零五 / 一百零五十：零 之后是落位（十位为空则个位）
        if (m[4]) { t = m[3] ? CN_DIGIT[m[3]] * 10 : 0; o = m[5] ? CN_DIGIT[m[5]] : 0; }
        else { t = 0; o = m[3] ? CN_DIGIT[m[3]] : 0; }
      } else {
        t = m[3] ? CN_DIGIT[m[3]] * 10 : 0;
        o = m[5] ? CN_DIGIT[m[5]] : 0;
      }
      return h + t + o;
    }
    var m2 = /^([一二两三四五六七八九])?十([一二两三四五六七八九])?$/.exec(s);
    if (m2) return (m2[1] ? CN_DIGIT[m2[1]] : 1) * 10 + (m2[2] ? CN_DIGIT[m2[2]] : 0);
    if (s.length === 1 && CN_DIGIT[s] != null) return CN_DIGIT[s];
    return null;
  }

  var MERIDIANS = ['凌晨', '早上', '早晨', '上午', '中午', '下午', '傍晚', '晚上', '夜里'];
  var MERIDIAN_RE = '(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)?';
  var NUM = '([零〇一二两三四五六七八九十百]+|\\d{1,3})';

  /**
   * 把「X点半 / X点Y分 / X点一刻 / X点三刻 / X点零五 / X点Y」里的数字转成阿拉伯数字
   * 例：下午两点半 → 下午2点半；九点一刻 → 9点15分；十点零五 → 10点05分
   */
  function normalizeClock(text) {
    var s = String(text);
    // 1) 点半 / 点整 / 点钟
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点半', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点半';
    });
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点整', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点整';
    });
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点钟', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点';
    });
    // 2) 点一刻 / 点三刻 / 点差一刻
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点一刻', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点15分';
    });
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点三刻', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点45分';
    });
    // 3) 点 + 分（含“零五”）
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点\\s*([零〇一二两三四五六七八九十]+)\\s*分?', 'g'), function (all, mer, h, m) {
      var hv = cnNumToInt(h);
      var mv = cnNumToInt(m);
      if (hv == null || mv == null) return all;
      // 口语「五点三十五」= 5 点 35 分
      return (mer || '') + hv + '点' + mv + '分';
    });
    // 4) 纯数字 + 点（不带分）：下午两点 → 下午2点；十点 → 10点
    s = s.replace(new RegExp(MERIDIAN_RE + '\\s*' + NUM + '\\s*点(?![点半整钟刻\\d])', 'g'), function (all, mer, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (mer || '') + v + '点';
    });
    // 5) 冒号形式：一四:零零 这类识别成中文的
    s = s.replace(/([零〇一二两三四五六七八九]{1,2})\s*[:：]\s*([零〇一二三四五六七八九]{2})/g, function (all, h, m) {
      var hv = cnNumToInt(h), mv = cnNumToInt(m);
      if (hv == null || mv == null) return all;
      return hv + ':' + String(mv).padStart(2, '0');
    });
    return s;
  }

  /**
   * 中文时长 → 阿拉伯数字
   * 两个半小时 → 2.5小时；半小时 → 半小时；一个半小时 → 1.5小时；二十分钟 → 20分钟；一个小时 → 1小时；四十五分钟 → 45分钟
   */
  function normalizeDuration(text) {
    var s = String(text);
    // 一个半小时 / 两个半小时 → 1.5小时 / 2.5小时
    s = s.replace(new RegExp(NUM + '\\s*个?\\s*半小时'), function (all, n) {
      var v = cnNumToInt(n);
      return v == null ? all : (v + 0.5) + '小时';
    });
    s = s.replace(/半小时/g, '半小时');
    // 一个钟头 / 一个钟 / 两个钟头 → 1小时 / 2小时
    s = s.replace(new RegExp(NUM + '\\s*个?\\s*钟头?'), function (all, n) {
      var v = cnNumToInt(n);
      return v == null ? all : v + '小时';
    });
    // X小时后 无关；X小时（含 二个小时、三小时）
    s = s.replace(new RegExp(NUM + '\\s*个?\\s*(小时|钟|hrs?|hours?)', 'gi'), function (all, n, unit) {
      var v = cnNumToInt(n);
      return v == null ? all : v + (unit === '钟' ? '小时' : unit);
    });
    // X分钟（含“二十五分钟”“一刻钟”）
    s = s.replace(/一刻钟/g, '15分钟');
    s = s.replace(new RegExp(NUM + '\\s*分钟'), function (all, n) {
      var v = cnNumToInt(n);
      return v == null ? all : v + '分钟';
    });
    // 单一的「半小时内」「半个钟头」
    s = s.replace(/半个?钟头?/g, '半小时');
    return s;
  }

  /**
   * 数字 + 量词/序号 的通用转换（周几、几号、月、几项等）
   * 周三 → 周三（不动）；星期三 → 周三；礼拜三 → 周三
   */
  function normalizeDateWords(text) {
    var s = String(text);
    s = s.replace(/下下?个?(?:周|星期|礼拜)天/g, '下下周天')
      .replace(/下个?(?:周|星期|礼拜)/g, '下周')
      .replace(/本个?(?:周|星期|礼拜)/g, '本周')
      .replace(/这(?:个)?(?:周|星期|礼拜)/g, '这周')
      .replace(/星期|礼拜/g, '周');
    // 周 + 中文数字：周三/周天 → 周3/周天（parser 支持 1-7 与 天/日）
    s = s.replace(/(下下|下周|本周|这周)?周([一二三四五六日天1-7])/g, function (all, pre, d) {
      return (pre || '') + '周' + d;
    });
    // 大后天 / 后天 / 明天 / 今天 保持；「明日」「今日」→ 明天/今天
    s = s.replace(/明日/g, '明天').replace(/今日/g, '今天');
    return s;
  }

  /**
   * 去掉口语填充词与语气词（保留“前/后/后”这类语义词）
   */
  function stripFillers(text) {
    var s = String(text);
    s = s.replace(/[嗯啊呃哦噢唔呐吧呀嘛呢]/g, '');
    s = s.replace(/(那个|这个|就是|然后|另外|对了|我想说|帮我|麻烦|请|一下子|稍微|大概|大概就是)/g, '');
    s = s.replace(/\s+/g, ' ').trim();
    // 去掉全角/半角标点（保留 - 与 : 用于时间段表达；保留「1.5小时」里数字之间的小数点）
    s = s.replace(/[，。；；、,;!！?？"'“”‘’（）()【】\[\]《》<>]/g, ' ').replace(/\.(?!\d)|(?<!\d)\./g, ' ');
    return s.replace(/\s+/g, ' ').trim();
  }

  function cleanupSpaces(text) {
    return String(text)
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/([,.;:!?])\s+/g, '$1 ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* 语音识别（Vosk）输出是按词切开的，如「明天下午 两点 八点 空 出来」；
     汉语词之间不写空格，因此把被空格拆开的中文词缝回去，同时保留数字/单位的写法。 */
  var GLUE_WORDS = [
    '空出来', '别排任务', '不排任务', '别占用', '不要排', '别安排',
    '出来', '重排', '排程', '时间', '上午', '下午', '晚上', '中午', '早上', '明天', '后天', '今天', '大后天',
    '星期', '小时', '分钟', '半小时', '钟头', '一个', '两个', '三个', '这个', '那个', '一下',
    '一点', '两点', '三点', '四点', '五点', '六点', '七点', '八点', '九点', '十点', '十一点', '十二点',
    '开会', '见客户', '客户', '周报', '报告', '方案', '整理', '阅读', '会议', '纪要', '提交', '评审', '项目'
  ];
  function escapeRe(t) { return String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function glueVoiceWords(text) {
    var s = String(text || '');
    GLUE_WORDS.slice().sort(function (a, b) { return b.length - a.length; }).forEach(function (w) {
      var pat = w.split('').map(escapeRe).join('\\s*');
      s = s.replace(new RegExp(pat, 'g'), w);
    });
    // 数字与时间单位之间：2 点 → 2点；2 小时 → 2小时
    s = s.replace(/([零〇一二两三四五六七八九十百\d])\s+(?=[点半时分秒个])/g, '$1');
    // 范围连接词两侧：两 到 四 → 两到四
    s = s.replace(/([点号日])\s+(?=[到至和跟-])/g, '$1');
    s = s.replace(/([到至和跟])\s+(?=[零〇一二两三四五六七八九十百\d])/g, '$1');
    // 「别 排/删/改/占用…」等否定口令缝回；「别排任务」「别安排」已在 GLUE_WORDS 中整体缝合
    s = s.replace(/(别|不要|不|没|未)\s+(?=[排删除改占用留动碰设加插拖移调])/g, '$1');
    // Vosk 偶尔把“别排任务”识别成「别 任务」：把「别」后紧跟的“任务”缝回去，避免被当成待办
    s = s.replace(/别\s+任务/g, '别排任务');
    // 不再统一删中文间的空格：保留词边界，让「重要/低」等词级标记能被解析器识别
    // 仅把连续空白收成一个
    s = s.replace(/[ \t]{2,}/g, ' ');
    return s;
  }

  /** 主入口：把语音识别文本整理成解析器能吃的文本 */
  function normalize(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    s = s.replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    s = stripFillers(s);
    s = glueVoiceWords(s);
    s = normalizeDateWords(s);
    s = normalizeDuration(s);
    s = normalizeClock(s);
    s = cleanupSpaces(s);
    return s;
  }

  /** 是否像一段“语音口令”而不是纯标题：含时间/时长/重要度/数字 */
  function hasVoiceSignal(text) {
    return /(\d|今天|明天|后天|周[一二三四五六日天1-7]|上午|下午|晚上|中午|早上|小时|分钟|高|中|低|重要|优先)/.test(String(text || ''));
  }

  return {
    normalize: normalize,
    normalizeClock: normalizeClock,
    normalizeDuration: normalizeDuration,
    normalizeDateWords: normalizeDateWords,
    stripFillers: stripFillers,
    glueVoiceWords: glueVoiceWords,
    cnNumToInt: cnNumToInt,
    hasVoiceSignal: hasVoiceSignal
  };
});
