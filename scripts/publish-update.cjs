#!/usr/bin/env node
/*
 * 发布脚本：打包并发布到 GitHub Releases（自动更新源）。
 *
 * 用法：
 *   node scripts/publish-update.cjs            # 用当前 package.json 的版本打包并发布
 *   node scripts/publish-update.cjs --draft    # 发布为草稿（先人工检查再手动发布）
 *
 * 前置条件：
 *   1. 已在 package.json 的 build.publish 里配置好 github owner/repo。
 *   2. 已设置 GH_TOKEN 环境变量（GitHub Personal Access Token，需要 repo 权限）。
 *   3. 每次发布前把 package.json 的 version 递增（如 0.1.0 → 0.1.1），
 *      否则 electron-updater 检测不到新版本。
 *
 * 原理：
 *   electron-builder 的 --publish 会在打包同时生成 latest.yml（含版本、sha512、安装包名），
 *   并连同安装包一起上传到 GitHub Release。客户端 electron-updater 拉取 latest.yml 比对版本。
 */
const { spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const draft = process.argv.includes('--draft');

const pub = pkg.build && Array.isArray(pkg.build.publish) && pkg.build.publish[0];
if (!pub || pub.provider !== 'github') {
  console.error('[错误] 未配置 GitHub 发布源。请在 package.json 的 build.publish 里填写：');
  console.error('  {"provider":"github","owner":"你的用户名","repo":"仓库名"}');
  process.exit(1);
}
if (!pub.owner || !pub.repo || pub.owner === 'your-github-username' || pub.repo === 'float-scheduler') {
  console.error('[错误] 请先替换 build.publish 里的占位 owner/repo 为你的真实 GitHub 用户名与仓库名。');
  process.exit(1);
}
if (!process.env.GH_TOKEN) {
  console.error('[错误] 未设置 GH_TOKEN 环境变量（GitHub Personal Access Token，需 repo 权限）。');
  console.error('  设置方法（PowerShell）：$env:GH_TOKEN="ghp_xxxx"');
  process.exit(1);
}

console.log('发布版本：v' + pkg.version + ' → ' + pub.owner + '/' + pub.repo + (draft ? '（草稿）' : ''));

const args = ['--win', 'nsis', '--x64', '--publish', 'always'];
if (draft) args.push('--config.publish[0].releaseType=draft');

const r = spawnSync('npx', ['electron-builder'].concat(args), { cwd: root, stdio: 'inherit', shell: true });
if (r.status !== 0) {
  console.error('\n[失败] 打包/发布未成功（退出码 ' + r.status + '）。');
  process.exit(r.status || 1);
}

console.log('\n[完成] 已打包并发布 v' + pkg.version + '。客户端下次启动会自动检测到更新。');
console.log('发布地址：https://github.com/' + pub.owner + '/' + pub.repo + '/releases');
