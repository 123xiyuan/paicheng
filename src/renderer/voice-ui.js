/*
 * 渲染层录音控制（依赖 window.api 的离线语音识别 IPC 与浏览器 Audio 采集能力）
 * 流程：
 *   start() → 请求麦克风 → AudioContext(16k 目标采样) → ScriptProcessor 采集 PCM → 降采样到 16k PCM16
 *           → 分块推给主进程 Vosk → 实时字幕/定时 → stop() 拿最终文本 → 经 Voice.normalize 纠错 → 回调
 * 说明：本机无麦克风时 start() 会失败并给出明确提示，不影响其他功能。
 * 降级：若离线引擎不可用（无模型/原生库），回退到浏览器 webkitSpeechRecognition（若可用）。
 *
 * 静音端点自动结束（autoStopSilenceMs > 0 时启用）：
 *   每帧 PCM 计算 RMS，检测到说话后若连续静音达到 autoStopSilenceMs，就 emit('autostop')，
 *   由调用方结束录音并进入核对态；未检测到说话（例如只是环境噪音）或录音过短（<1 秒）不会自动结束，
 *   避免误切长停顿。判定函数 vadStep 为纯函数，可在 Node 中直接测试。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VoiceCtl = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TARGET_RATE = 16000;
  var CHUNK_SAMPLES = 1600; // 100ms @16k
  var DEFAULT_VAD_THRESHOLD = 0.012;
  var MIN_AUTOSTOP_TOTAL_MS = 1000;

  /**
   * 静音端点判定（纯函数，会就地更新 st）
   * @param {{hasSpeech:boolean, lastVoiceAt:number, startedAt:number}} st
   * @param {number} rms 当前帧音量（RMS）
   * @param {number} nowMs 当前时间戳
   * @param {{threshold?:number, silenceMs?:number}} opts
   * @returns {boolean} 是否应该自动结束录音
   */
  function vadStep(st, rms, nowMs, opts) {
    if (!st || !opts || !(opts.silenceMs > 0)) return false;
    var th = opts.threshold > 0 ? opts.threshold : DEFAULT_VAD_THRESHOLD;
    if (rms >= th) {
      st.hasSpeech = true;
      st.lastVoiceAt = nowMs;
      return false;
    }
    if (!st.hasSpeech) return false;
    if (st.lastVoiceAt == null) { st.lastVoiceAt = nowMs; return false; }
    if (nowMs - st.lastVoiceAt < opts.silenceMs) return false;
    if (nowMs - st.startedAt < MIN_AUTOSTOP_TOTAL_MS) return false;
    return true;
  }

  function VoiceCtl(opts) {
    opts = opts || {};
    this.callbacks = opts;
    this.state = 'idle'; // idle | starting | recording | processing
    this.stream = null;
    this.ctx = null;
    this.source = null;
    this.node = null;
    this.chunks = [];
    this.sampleSum = 0;
    this.sampleCount = 0;
    this.pushed = 0;
    this._srcPos = 0;
    this._nextG = 0;
    this.recognizer = null; // 'vosk' | 'webkit'
    this.webRec = null;
    this.timer = null;
    this.t0 = 0;
    this.finalText = '';
    this.partialText = '';
    this.lastError = '';
    this.face = null; // face 模式：收集面部平整度数据（若启用）
    this.autoStopSilenceMs = opts.autoStopSilenceMs || 0; // 0 = 关闭静音端点自动结束
    this.vadThreshold = opts.vadThreshold || DEFAULT_VAD_THRESHOLD;
    this._vadState = { hasSpeech: false, lastVoiceAt: null, startedAt: 0 };
    this.autostopped = false;
  }

  VoiceCtl.prototype._setState = function (st) {
    this.state = st;
    this.emit('state', st);
  };

  VoiceCtl.prototype.emit = function (name, arg) {
    var cb = this.callbacks && this.callbacks[name];
    if (typeof cb === 'function') {
      try { cb(arg); } catch (e) { console.warn('voice callback error', e); }
    }
  };

  VoiceCtl.prototype._audioConstraints = function () {
    return {
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    };
  };

  /** 获取麦克风；返回 { stream } 或抛出带可读信息的 Error */
  VoiceCtl.prototype._getMic = async function () {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前环境不支持麦克风采集');
    }
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(this._audioConstraints());
    } catch (e) {
      var name = e && e.name ? e.name : '';
      var msg;
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        msg = '未检测到麦克风设备，请插入麦克风后重试';
      } else if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        msg = '麦克风权限被拒绝，请在系统设置中允许本应用访问麦克风';
      } else if (name === 'NotReadableError') {
        msg = '麦克风被其他程序占用，请关闭占用后重试';
      } else {
        msg = '无法访问麦克风（' + (name || (e && e.message) || '未知错误') + '）';
      }
      var err = new Error(msg);
      err.code = name || 'mic-error';
      throw err;
    }
    return stream;
  };

  /** 启动录音会话 */
  VoiceCtl.prototype.start = async function () {
    if (this.state === 'recording' || this.state === 'starting') return { ok: true };
    if (this._starting) return { ok: true };
    this._starting = true;
    try { return await this._start(); } finally { this._starting = false; }
  };
  VoiceCtl.prototype._start = async function () {
    this._setState('starting');
    this.lastError = '';
    this.finalText = '';
    this.partialText = '';
    this.chunks = [];
    this.sampleSum = 0;
    this.sampleCount = 0;
    this.pushed = 0;
    this._srcPos = 0;
    this._nextG = 0;
    this.recognizer = null;
    this.autostopped = false;
    this._vadState = { hasSpeech: false, lastVoiceAt: null, startedAt: 0 };

    var self = this;
    var api = window.api;

    // 1) 先确认离线引擎状态（首次会加载模型 ~300ms）
    var status = null;
    try {
      if (api && api.voiceStatus) status = await api.voiceStatus();
    } catch (e) { status = null; }

    // 2) 获取麦克风（本机无麦克风时这里会立即失败并给出提示）
    var stream;
    try {
      stream = await this._getMic();
    } catch (e) {
      this._setState('idle');
      this.lastError = e.message;
      this.emit('error', e.message);
      return { ok: false, error: e.message };
    }
    this.stream = stream;

    // 3) 决定识别通道：优先离线 Vosk；不可用时尝试浏览器语音识别
    if (status && status.available && api && api.voiceStart) {
      var r = await api.voiceStart();
      if (r && r.ok) {
        this.recognizer = 'vosk';
      }
    }
    if (!this.recognizer) {
      this.recognizer = this._startWebkitRecognition();
      if (!this.recognizer) {
        this._cleanupAudio(true);
        this._setState('idle');
        var why = (status && status.error) || '语音识别引擎不可用';
        this.lastError = why;
        this.emit('error', why);
        return { ok: false, error: why };
      }
    }

    // 4) 采集 PCM（离线识别时）
    if (this.recognizer === 'vosk') {
      try {
        this._setupAudio(stream);
      } catch (e) {
        this._cleanupAudio(true);
        this._setState('idle');
        this.lastError = '音频采集初始化失败：' + (e && e.message ? e.message : e);
        this.emit('error', this.lastError);
        return { ok: false, error: this.lastError };
      }
    }

    this._setState('recording');
    this.t0 = Date.now();
    this._vadState = { hasSpeech: false, lastVoiceAt: null, startedAt: this.t0 };
    this._startTimer();
    this.emit('start', { recognizer: this.recognizer });
    return { ok: true, recognizer: this.recognizer };
  };

  /** 建立音频图：AudioContext → 源 → ScriptProcessor(4096) → 静音输出 */
  VoiceCtl.prototype._setupAudio = function (stream) {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('缺少 AudioContext');
    // 部分环境允许指定 16k 采样率；不支持时用设备默认采样率并在后续降采样
    var ctx;
    try { ctx = new AC({ sampleRate: TARGET_RATE }); }
    catch (e) { ctx = new AC(); }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e2) {} }
    this.ctx = ctx;

    var source = ctx.createMediaStreamSource(stream);
    this.source = source;

    var self = this;
    var node = ctx.createScriptProcessor(4096, 1, 1);
    this.node = node;

    node.onaudioprocess = function (ev) {
      if (self.state !== 'recording') return;
      var input = ev.inputBuffer.getChannelData(0);
      var pcm16 = self._toPcm16(input, ctx.sampleRate);
      if (pcm16 && pcm16.byteLength) {
        self.chunks.push(pcm16);
        self._flushChunks(false);
      }
      // 实时音量（供浮层声波使用）与静音端点检测
      var vol = 0;
      for (var i = 0; i < input.length; i += 8) { vol += input[i] * input[i]; }
      vol = Math.sqrt(vol / Math.max(1, Math.floor(input.length / 8)));
      self.emit('level', Math.min(1, vol * 4));
      self._vad(vol, Date.now());
    };

    // 直接连接到 destination 以驱动处理器；输出几乎为 0 的音量，避免回声
    var mute = ctx.createGain();
    mute.gain.value = 0;
    this._mute = mute;
    source.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
  };

  /** Float32（任意采样率）→ 16kHz PCM16 Buffer；按全局采样位置线性抽样，跨块连续 */
  VoiceCtl.prototype._toPcm16 = function (input, srcRate) {
    var ratio = srcRate / TARGET_RATE;
    var blockStart = this._srcPos || 0;
    var blockLen = input.length;
    var out = [];
    // 用全局位置 g（可能是小数）表示下一个输出样本的位置
    var g = this._nextG != null ? this._nextG : 0;
    var guard = 0;
    while (g < blockStart + blockLen && guard < 200000) {
      guard++;
      var local = g - blockStart;
      if (local < 0) { g += ratio; continue; }
      var i0 = Math.floor(local);
      var f = local - i0;
      var a = input[i0] != null ? input[i0] : 0;
      var b = input[i0 + 1] != null ? input[i0 + 1] : a;
      var val = a + (b - a) * f;
      val = Math.max(-1, Math.min(1, val));
      out.push(val < 0 ? Math.round(val * 0x8000) : Math.round(val * 0x7fff));
      g += ratio;
    }
    this._srcPos = blockStart + blockLen;
    this._nextG = g;
    if (out.length === 0) return null;
    var buf = new ArrayBuffer(out.length * 2);
    var view = new Int16Array(buf);
    for (var i = 0; i < out.length; i++) view[i] = out[i];
    return buf;
  };

  /** 把累积的 PCM 以 100ms（1600 样本 = 3200 字节）为块推给识别服务 */
  VoiceCtl.prototype._flushChunks = function (forceAll) {
    var api = window.api;
    if (!api || !api.voiceChunk || this.recognizer !== 'vosk') return;
    var self = this;
    // 合并所有待推送块为一个大 ArrayBuffer
    var total = 0;
    for (var i = 0; i < this.chunks.length; i++) total += this.chunks[i].byteLength;
    if (total === 0) return;
    var merged = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < this.chunks.length; j++) {
      merged.set(new Uint8Array(this.chunks[j]), off);
      off += this.chunks[j].byteLength;
    }
    this.chunks = [];
    var bytesPerChunk = CHUNK_SAMPLES * 2;
    var pos = 0;
    while (pos + bytesPerChunk <= merged.length) {
      api.voiceChunk(merged.slice(pos, pos + bytesPerChunk).buffer);
      pos += bytesPerChunk;
    }
    if (pos < merged.length) {
      // 尾部不足一块的残片保留到下次
      this.chunks.push(merged.slice(pos).buffer);
    }
  };

  /** 浏览器内置语音识别（降级） */
  VoiceCtl.prototype._startWebkitRecognition = function () {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    try {
      var rec = new SR();
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;
      var self = this;
      rec.onresult = function (ev) {
        var finalTxt = '', interim = '';
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var r = ev.results[i];
          if (r.isFinal) finalTxt += r[0].transcript;
          else interim += r[0].transcript;
        }
        if (finalTxt) {
          self.finalText = (self.finalText ? self.finalText + ' ' : '') + finalTxt.trim();
          self.emit('text', { partial: self.partialText, finalText: self.finalText, live: true });
        }
        self.partialText = (self.finalText + ' ' + interim).trim();
        self.emit('text', { partial: self.partialText, finalText: '', live: true });
      };
      rec.onerror = function (ev) {
        self.emit('error', '浏览器语音识别出错：' + (ev && ev.error ? ev.error : '未知'));
      };
      rec.onend = function () {
        if (self.state === 'recording' && self.recognizer === 'webkit' && !self._stoppingWeb) {
          // 浏览器会因静音自动结束，自动续上（连续模式）
          try { rec.start(); } catch (e) { /* ignore */ }
        }
      };
      rec.start();
      this.webRec = rec;
      return 'webkit';
    } catch (e) {
      return null;
    }
  };

  VoiceCtl.prototype._startTimer = function () {
    var self = this;
    this.stopTimer();
    this.timer = setInterval(function () {
      var sec = Math.floor((Date.now() - self.t0) / 1000);
      self.emit('tick', { elapsed: sec });
    }, 250);
  };
  VoiceCtl.prototype.stopTimer = function () {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  };

  /**
   * 静音端点检测：连续静音达到 autoStopSilenceMs 时 emit('autostop')（只触发一次）
   * 仅在 autoStopSilenceMs > 0、正在录音且之前检测到说话时生效
   */
  VoiceCtl.prototype._vad = function (rms, nowMs) {
    if (!this.autoStopSilenceMs || this.autostopped) return;
    if (this.state !== 'recording') return;
    var st = this._vadState;
    if (!st.startedAt) st.startedAt = nowMs;
    var fire = vadStep(st, rms, nowMs, { threshold: this.vadThreshold, silenceMs: this.autoStopSilenceMs });
    if (fire) {
      this.autostopped = true;
      st.lastVoiceAt = nowMs; // 防止重复触发
      this.emit('autostop', { silenceMs: this.autoStopSilenceMs, at: nowMs });
    }
  };

  /** 结束录音：返回 { text, error } */
  VoiceCtl.prototype.stop = async function () {
    if (this.state !== 'recording' && this.state !== 'starting') return { text: '', error: '当前没有在录音' };
    if (this.state === 'starting') {
      this._setState('idle');
      return { text: '', error: '录音尚未开始' };
    }
    this._setState('processing');
    this.stopTimer();
    var api = window.api;
    var text = '';
    var error = '';
    var self = this;

    if (this.recognizer === 'vosk') {
      // 推送完剩余数据
      this._flushChunks(true);
      // 尾部残片补零到整块，保证识别器收到
      if (this.chunks && this.chunks.length) {
        var rest = this.chunks[0];
        var padded = new Uint8Array(Math.ceil(rest.byteLength / 3200) * 3200);
        padded.set(new Uint8Array(rest), 0);
        this.chunks = [];
        if (api && api.voiceChunk) api.voiceChunk(padded.buffer);
      }
      try {
        var r = await api.voiceStop();
        if (r && r.ok) text = r.text || '';
        else error = (r && r.error) || '识别失败';
      } catch (e) { error = '识别失败：' + (e && e.message ? e.message : e); }
      if (!text) text = this.finalText || '';
    } else if (this.recognizer === 'webkit') {
      this._stoppingWeb = true;
      try { if (this.webRec) this.webRec.stop(); } catch (e) { /* ignore */ }
      // 等待一小段时间让 onresult 最后一帧到达
      await new Promise(function (res) { setTimeout(res, 320); });
      text = (this.finalText || this.partialText || '').trim();
      this._stoppingWeb = false;
    }

    this._cleanupAudio(true);
    this._setState('idle');
    this.lastError = error || '';
    var normalized = '';
    if (text && window.Voice) normalized = window.Voice.normalize(text);
    return { text: text, normalized: normalized || text, error: error };
  };

  /** 取消录音：丢弃识别内容 */
  VoiceCtl.prototype.cancel = async function () {
    if (this.state === 'idle') return { ok: true };
    var api = window.api;
    this._setState('idle');
    this.stopTimer();
    if (this.recognizer === 'vosk' && api && api.voiceCancel) {
      try { await api.voiceCancel(); } catch (e) { /* ignore */ }
    } else if (this.recognizer === 'webkit' && this.webRec) {
      this._stoppingWeb = true;
      try { this.webRec.abort(); } catch (e) { /* ignore */ }
    }
    this._cleanupAudio(true);
    this.finalText = '';
    this.partialText = '';
    this.emit('cancel');
    return { ok: true };
  };

  VoiceCtl.prototype._cleanupAudio = function (releaseStream) {
    try { if (this.node) { this.node.onaudioprocess = null; try { this.node.disconnect(); } catch (e) {} } } catch (e2) {}
    try { if (this.source) this.source.disconnect(); } catch (e3) {}
    try { if (this._mute) this._mute.disconnect(); } catch (e4) {}
    try { if (this.ctx) this.ctx.close(); } catch (e5) {}
    if (releaseStream && this.stream) {
      try { this.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e6) {}
      this.stream = null;
    }
    this.node = null; this.source = null; this.ctx = null; this._mute = null;
    this.chunks = [];
    this.webRec = null;
    this._vadState = { hasSpeech: false, lastVoiceAt: null, startedAt: 0 };
    this.autostopped = false;
  };

  /** 主进程推回来的实时识别结果 */
  VoiceCtl.prototype.handleResult = function (r) {
    if (!r) return;
    if (r.ok === false && r.error) {
      this.lastError = r.error;
      this.emit('error', r.error);
      return;
    }
    if (r.final) {
      this.finalText = this.finalText ? (this.finalText + ' ' + r.final).trim() : r.final.trim();
      this.partialText = '';
      this.emit('text', { partial: '', finalText: this.finalText, live: true });
    } else if (r.partial) {
      this.partialText = r.partial.trim();
      this.emit('text', { partial: this.partialText, finalText: this.finalText, live: true });
    }
  };

  VoiceCtl.vadStep = vadStep;
  VoiceCtl.MIN_AUTOSTOP_TOTAL_MS = MIN_AUTOSTOP_TOTAL_MS;
  VoiceCtl.DEFAULT_VAD_THRESHOLD = DEFAULT_VAD_THRESHOLD;
  return VoiceCtl;
});
