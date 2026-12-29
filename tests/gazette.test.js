import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  extractHostContext,
  sliceDeltaLogs,
  analyzeDelta,
  composeIssue,
  renderStandaloneNewspaperHtml
} from '../src/gazette-engine.js';
import { mountPlugin, HOST_REQUIRED_ERROR } from '../src/plugin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ENTRY = path.resolve(__dirname, '../src/plugin.js');

function makeSnapshot(logs) {
  return {
    ob: true,
    view: {
      title: '暴雪山庄 · 午夜钟声',
      investigators: [
        { id: 'inv_1', name: '沈明远', occupation: '学者', avatar: 'av_1' },
        { id: 'inv_2', name: '林晚晴', occupation: '侦探', avatar: 'av_2' }
      ],
      npcs: [{ id: 'npc_1', name: '老管家陈伯', role: '守夜人', avatar: '' }],
      clues: [{ id: 'c1', title: '染血怀表', text: '刻着拉丁文', revealed: true }],
      locations: [{ id: 'l1', name: '壁炉厅', revealed: true }],
      log: logs
    }
  };
}

test('1. Refuses standalone execution and rejects invalid hostApi', () => {
  assert.throws(() => mountPlugin(null), new RegExp(HOST_REQUIRED_ERROR.slice(0, 12)));
  assert.throws(() => mountPlugin({ hostId: 'wrong-host' }), /LAN-coc-tool/);

  let exitedNonZero = false;
  try {
    execFileSync(process.execPath, [PLUGIN_ENTRY], { stdio: 'pipe' });
  } catch (err) {
    exitedNonZero = err.status !== 0 && /跑团助手/.test(String(err.stderr || ''));
  }
  assert.equal(exitedNonZero, true);
});

test('2. Incremental watermark slices ONLY events newer than last export and hides KP private logs', () => {
  // Newest-first log list
  const round1 = [
    { id: 'l4', t: '22:04', kind: 'dice', byName: '林晚晴', text: '林晚晴 侦查 掷 01/65 大成功' },
    { id: 'l3', t: '22:03', kind: 'dice', priv: 1, byName: 'KP', text: '🔒 暗骰秘密不能印进报纸' },
    { id: 'l2', t: '22:02', kind: 'dice', byName: '沈明远', text: '沈明远 聆听 掷 99/50 大失败' },
    { id: 'l1', t: '22:01', kind: 'note', byName: 'KP', npcId: 'npc_1', text: '老管家陈伯警告众人不要上二楼！' }
  ];

  const ctx1 = extractHostContext(makeSnapshot(round1));
  const d1 = sliceDeltaLogs(ctx1.logs, null);
  assert.equal(d1.logs.length, 3); // l3 private stripped
  assert.equal(d1.newestLogId, 'l4');
  assert.equal(d1.logs.some(x => x.id === 'l3'), false);

  // Round 2 adds two new events on top (newest-first)
  const round2 = [
    { id: 'l6', t: '22:10', kind: 'san', byName: '沈明远', text: '沈明远 SAN 检定 95/60 → 失败，扣 8，触发临时疯狂！' },
    { id: 'l5', t: '22:08', kind: 'note', byName: '林晚晴', text: '我撬开了书房的暗格，里面藏着一封血书！' },
    ...round1
  ];

  const ctx2 = extractHostContext(makeSnapshot(round2));
  const d2 = sliceDeltaLogs(ctx2.logs, { lastLogId: d1.newestLogId });
  assert.equal(d2.watermarkFound, true);
  assert.deepEqual(d2.logs.map(x => x.id), ['l5', 'l6']); // chronological, ONLY strictly newer events
  assert.equal(d2.newestLogId, 'l6');
});

test('3. Highlight analyzer classifies crits, fumbles, SAN madness, NPCs, awards & renders vintage standalone HTML', () => {
  const logs = [
    { id: 'e6', t: '23:06', vt: 1406, kind: 'burn', byName: '林晚晴', text: '林晚晴 燃运：扣幸运 12（65 → 53），侦查 检定 77/65 由失败改为成功' },
    { id: 'e5', t: '23:05', vt: 1405, kind: 'san', byName: '沈明远', text: '沈明远 SAN 检定 92/60 → 失败，扣 7（陷入临时疯狂）' },
    { id: 'e4', t: '23:04', vt: 1404, kind: 'dice', byName: '林晚晴', text: '林晚晴 侦查 掷 02/65 大成功' },
    { id: 'e3', t: '23:03', vt: 1403, kind: 'dice', byName: '沈明远', text: '沈明远 攀爬 掷 99/40 大失败' },
    { id: 'e2', t: '23:02', vt: 1402, kind: 'note', byName: 'KP', npcId: 'npc_1', text: '老管家陈伯颤抖着说：“地下室的门今夜绝对不能开！”' },
    { id: 'e1', t: '23:01', vt: 1401, kind: 'note', byName: '林晚晴', text: '等等，这面墙后面居然是空的？！' }
  ];

  const ctx = extractHostContext(makeSnapshot(logs));
  const delta = sliceDeltaLogs(ctx.logs, null);
  const analysis = analyzeDelta(delta.logs, ctx);

  assert.equal(analysis.stats.critCount, 1);
  assert.equal(analysis.stats.fumbleCount, 1);
  assert.equal(analysis.stats.burnCount, 1);
  assert.equal(analysis.stats.sanLossTotal, 7);
  assert.equal(analysis.stats.npcMentions, 1);
  assert.equal(analysis.stats.mvpCrit.name, '林晚晴');
  assert.equal(analysis.stats.mvpFumble.name, '沈明远');
  assert.ok(analysis.obituaries.length >= 1);
  assert.ok(analysis.quotes.length >= 1);

  const issue = composeIssue(delta, ctx, { styleKey: 'arkham', issueNo: 1 });
  const html = renderStandaloneNewspaperHtml(issue, { av_1: 'data:image/png;base64,AAA' });
  assert.match(html, /阿卡姆日报/);
  assert.match(html, /THE ARKHAM GAZETTE/);
  assert.match(html, /大失败|大成功/);
  assert.match(html, /window\.print\(\)/);
});

test('4. Mounted inside mock LAN-coc-tool host: incremental Issue 1 -> new events -> Issue 2 watermark progression & archive', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'coc-gazette-test-'));
  let handler = null;
  let disposer = null;

  let liveLogs = [
    { id: 'g2', t: '21:05', kind: 'dice', byName: '林晚晴', text: '林晚晴 侦查 掷 01/65 大成功' },
    { id: 'g1', t: '21:00', kind: 'note', byName: 'KP', npcId: 'npc_1', text: '老管家陈伯打开了大门。' }
  ];

  mountPlugin({
    hostId: 'LAN-coc-tool',
    hostName: '跑团助手',
    hostVersion: '1.5.0',
    pluginId: 'coc-gazette',
    mountPath: '/plugins/coc-gazette',
    dataDir: tmp,
    getPort: () => 0,
    getLanAddresses: () => [],
    getHostRooms: () => [{ room: 'r1', players: 2 }],
    getHostRoomSnapshot: name => (name === 'r1' ? makeSnapshot(liveLogs) : null),
    getHostMedia: () => '',
    registerHttpHandler: fn => { handler = fn; },
    onDispose: fn => { disposer = fn; },
    log: () => {}
  });

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const subPath = urlObj.pathname.replace(/^\/plugins\/coc-gazette/, '') || '/';
    Promise.resolve(handler(req, res, { urlObj, subPath })).catch(e => {
      res.writeHead(500);
      res.end(e.message);
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/plugins/coc-gazette`;

  try {
    // Issue 1 draft
    const d1 = await (await fetch(`${base}/api/kp/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'r1', styleKey: 'arkham' })
    })).json();
    assert.equal(d1.ok, true);
    assert.equal(d1.draft.issueNo, 1);
    assert.equal(d1.deltaSummary.newLogCount, 2);

    // Commit Issue 1 (advances watermark to g2)
    const c1 = await (await fetch(`${base}/api/kp/commit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'r1', issue: d1.draft, advanceWatermark: true })
    })).json();
    assert.equal(c1.ok, true);
    assert.equal(c1.watermark.lastLogId, 'g2');
    assert.equal(c1.nextIssueNo, 2);
    assert.match(c1.html, /阿卡姆日报/);

    // New exciting event happens in host room!
    liveLogs = [
      { id: 'g3', t: '21:20', kind: 'dice', byName: '沈明远', text: '沈明远 闪避 掷 100/45 大失败' },
      ...liveLogs
    ];

    // Issue 2 draft should ONLY pick up g3!
    const d2 = await (await fetch(`${base}/api/kp/draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'r1', styleKey: 'republic' })
    })).json();
    assert.equal(d2.ok, true);
    assert.equal(d2.draft.issueNo, 2);
    assert.equal(d2.deltaSummary.newLogCount, 1);
    assert.equal(d2.draft.stats.fumbleCount, 1);
    assert.equal(d2.draft.stats.critCount, 0); // g2 from Issue 1 is NOT re-counted!

    // Public editions endpoint serves Issue 1 to PL/OB, and KP can delete an archived edition
    const pub = await (await fetch(`${base}/api/editions?room=r1`)).json();
    assert.equal(pub.ok, true);
    assert.equal(pub.editions.length, 1);
    assert.equal(fs.existsSync(path.join(tmp, 'gazette-archive.json')), true);

    const del = await (await fetch(`${base}/api/kp/delete-edition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room: 'r1', editionId: c1.issue.id })
    })).json();
    assert.equal(del.ok, true);
    assert.equal(del.editions.length, 0);
  } finally {
    if (disposer) disposer();
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
