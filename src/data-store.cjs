/*
 * 本地数据存储（主进程，纯 Node 模块，可独立单测）
 * 目标：写入原子化 + 失败可回退，避免异常退出 / 掉电 / 磁盘写入中断导致任务数据损坏。
 *
 * - save(data)：先写临时文件 .tmp → 校验并备份当前文件为 .bak → rename 覆盖主文件
 * - load()：主文件损坏时回退到 .bak，并把损坏文件改名为 .corrupt-<时间>（最多保留 2 份）
 * - 主文件被用户删除时（即使存在 .bak）返回 null，不擅自“复活”旧数据
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_NAME = 'float-scheduler-data.json';
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const MAX_CORRUPT_FILES = 2;

function isPlainObject(o) {
  return !!o && typeof o === 'object' && !Array.isArray(o);
}

/**
 * @param {string} dir 存储目录（通常是 userData）
 * @param {string} [name] 主文件名
 * @param {{ maxBytes?: number }} [opts]
 */
function createStore(dir, name, opts) {
  name = name || DEFAULT_NAME;
  opts = opts || {};
  const maxBytes = (typeof opts.maxBytes === 'number' && opts.maxBytes > 0) ? opts.maxBytes : DEFAULT_MAX_BYTES;
  const file = path.join(dir, name);
  const backup = file + '.bak';
  const tmp = file + '.tmp';

  function readObj(f) {
    try {
      if (!fs.existsSync(f)) return null;
      const st = fs.statSync(f);
      if (!st.isFile() || st.size > maxBytes) return null;
      const raw = fs.readFileSync(f, 'utf8');
      const obj = JSON.parse(raw);
      return isPlainObject(obj) ? obj : null;
    } catch (_) {
      return null;
    }
  }

  /** 把损坏的主文件改名留证并限制数量，避免磁盘上无限堆积 */
  function quarantine() {
    try {
      if (!fs.existsSync(file)) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const dst = file + '.corrupt-' + stamp;
      fs.renameSync(file, dst);
      const prefix = name + '.corrupt-';
      const list = fs.readdirSync(dir).filter(function (n) { return n.indexOf(prefix) === 0; }).sort();
      while (list.length > MAX_CORRUPT_FILES) {
        const old = list.shift();
        try { fs.unlinkSync(path.join(dir, old)); } catch (_) { /* ignore */ }
      }
    } catch (_) { /* quarantining is best-effort */ }
  }

  /** 原子保存；成功返回 true，失败返回 false 且不破坏已有文件 */
  function save(data) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const json = JSON.stringify(data, null, 2);
      if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > maxBytes) return false;
      fs.writeFileSync(tmp, json, 'utf8');
      // 仅在当前主文件可读时才备份，避免用损坏内容覆盖最后一份好备份
      try {
        if (readObj(file)) fs.copyFileSync(file, backup);
      } catch (_) { /* backup is best-effort */ }
      fs.renameSync(tmp, file);
      return true;
    } catch (_) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_e) { /* ignore */ }
      return false;
    }
  }

  /** 读取最新可用数据；主文件损坏时回退备份并隔离损坏文件 */
  function load() {
    if (!fs.existsSync(file)) return null;
    const cur = readObj(file);
    if (cur) return cur;
    // 主文件存在但无法解析：先尝试备份，再隔离损坏文件（保留现场）
    const bak = readObj(backup);
    quarantine();
    return bak;
  }

  function hasBackup() {
    try { return fs.existsSync(backup); } catch (_) { return false; }
  }

  return { dir: dir, file: file, backup: backup, tmp: tmp, save: save, load: load, hasBackup: hasBackup };
}

module.exports = { createStore: createStore, DEFAULT_NAME: DEFAULT_NAME, DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES };
