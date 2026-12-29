// COC-GAZETTE Plugin Entrypoint — Strictly Dependent on LAN-coc-tool (跑团助手) Host
// Cannot run standalone: must be mounted by LAN-coc-tool's plugin-host via mountPlugin(hostApi).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  NEWSPAPER_STYLES,
  extractHostContext,
  sliceDeltaLogs,
  composeIssue,
  renderStandaloneNewspaperHtml
} from './gazette-engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR = path.resolve(__dirname, './web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp'
};

export const HOST_REQUIRED_ERROR =
  'COC-GAZETTE 是「跑团助手 (LAN-coc-tool)」的专属插件，不能独立运行。请先启动跑团助手，在「🧩 插件管理」中加载本插件目录后使用。';

function assertValidHost(hostApi) {
  if (
    !hostApi ||
    hostApi.hostId !== 'LAN-coc-tool' ||
    typeof hostApi.registerHttpHandler !== 'function' ||
    !hostApi.dataDir
  ) {
    throw new Error(HOST_REQUIRED_ERROR);
  }
}

function isLocalAddress(req) {
  const addr = String((req && req.socket && req.socket.remoteAddress) || '');
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function readJson(req, limitBytes = 6 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', c => {
      total += c.length;
      if (total > limitBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON 格式错误')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function serveStatic(res, subPath) {
  const rel = subPath === '/' || !subPath ? 'index.html' : subPath.replace(/^\/+/, '');
  const full = path.resolve(WEB_DIR, rel);
  if (!full.startsWith(WEB_DIR + path.sep) && full !== WEB_DIR) return false;
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
  const ext = path.extname(full).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(full).pipe(res);
  return true;
}

function buildDemoSnapshot() {
  return {
    ob: true,
    view: {
      title: '暴雪山庄 · 午夜钟声（日报演示）',
      investigators: [
        { id: 'inv_1', name: '沈明远', occupation: '大学历史讲师', san: { cur: 59, max: 70 }, hp: { cur: 8, max: 11 } },
        { id: 'inv_2', name: '林晚晴', occupation: '私家侦探', san: { cur: 64, max: 65 }, hp: { cur: 11, max: 11 } }
      ],
      npcs: [
        { id: 'npc_1', name: '老管家陈伯', role: '山庄守夜人' }
      ],
      locations: [
        { id: 'loc_1', name: '山庄一楼壁炉厅', revealed: true }
      ],
      clues: [
        { id: 'c_1', title: '染血的银怀表', text: '表盖内侧刻着十年前失踪案的日期。', revealed: true }
      ],
      // Newest-first
      log: [
        { id: 'd9', t: '23:25:00', vt: 1405, kind: 'note', byName: '沈明远', text: '等等！这只怀表背面的刻字，根本不是十年前失踪的人，是我导师的签名！' },
        { id: 'd8', t: '23:24:10', vt: 1404, kind: 'san', byName: '沈明远', text: '沈明远 SAN 检定 91/65 → 失败，扣 6，SAN 65 → 59（触发临时疯狂！）' },
        { id: 'd7', t: '23:22:30', vt: 1402, kind: 'dice', byName: '林晚晴', text: '林晚晴 侦查 掷 02/65 大成功' },
        { id: 'd6', t: '23:21:15', vt: 1401, kind: 'note', priv: 1, byName: 'KP', text: '🔒 [暗骰] 潜伏者 潜行 05/70 极难成功（绝不能印进报纸）' },
        { id: 'd5', t: '23:20:00', vt: 1400, kind: 'note', byName: 'KP', npcId: 'npc_1', text: '老管家陈伯脸色惨白地拦在楼梯口：“二楼书房十年前就封死了，谁进去谁就别想活着下来！”' },
        { id: 'd4', t: '23:18:45', vt: 1398, kind: 'dice', byName: '沈明远', text: '沈明远 聆听 掷 99/50 大失败' },
        { id: 'd3', t: '23:17:20', vt: 1397, kind: 'note', sys: 1, refs: [{ t: 'c', id: 'c_1' }], text: '守密人公开了线索：「染血的银怀表」' },
        { id: 'd2', t: '23:16:00', vt: 1396, kind: 'note', byName: '林晚晴', text: '陈伯说话时手一直在抖，我去扒一下壁炉里的灰烬看看！' },
        { id: 'd1', t: '23:15:00', vt: 1395, kind: 'note', byName: 'KP', text: '1926 年冬夜，暴风雪封锁了山庄唯一的山路。' }
      ]
    }
  };
}

export function mountPlugin(hostApi) {
  assertValidHost(hostApi);

  const stateFile = path.join(hostApi.dataDir, 'gazette-archive.json');
  const kpToken = crypto.randomBytes(16).toString('hex');
  const roomStores = new Map(); // roomName -> { watermark: { lastLogId, updatedAt }, nextIssueNo: 1, editions: [] }
  const streams = new Map(); // roomName -> Set<res>

  function loadStore() {
    try {
      if (!fs.existsSync(stateFile)) return;
      const raw = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (raw && raw.rooms && typeof raw.rooms === 'object') {
        for (const [k, v] of Object.entries(raw.rooms)) {
          roomStores.set(k, {
            watermark: (v && v.watermark) || { lastLogId: '', updatedAt: 0 },
            nextIssueNo: Math.max(1, Number(v && v.nextIssueNo) || 1),
            editions: Array.isArray(v && v.editions) ? v.editions.slice(0, 60) : []
          });
        }
      }
    } catch (err) {
      hostApi.log(`读取报社存档失败：${err.message}`);
    }
  }

  function persistStore() {
    try {
      const out = { rooms: {} };
      for (const [k, v] of roomStores.entries()) out.rooms[k] = v;
      fs.writeFileSync(stateFile, JSON.stringify(out, null, 2), 'utf8');
    } catch (err) {
      hostApi.log(`保存报社存档失败：${err.message}`);
    }
  }

  function ensureRoomStore(name) {
    const key = String(name || '__demo__').trim() || '__demo__';
    if (!roomStores.has(key)) {
      roomStores.set(key, { watermark: { lastLogId: '', updatedAt: 0 }, nextIssueNo: 1, editions: [] });
    }
    return roomStores.get(key);
  }

  function getSnapshotForRoom(name) {
    if (name === '__demo__') return buildDemoSnapshot();
    const snap = typeof hostApi.getHostRoomSnapshot === 'function' ? hostApi.getHostRoomSnapshot(name) : null;
    return snap || buildDemoSnapshot();
  }

  function isKpAuthorized(req, urlObj) {
    if (isLocalAddress(req)) return true;
    const tok = req.headers['x-gazette-kp-token'] || (urlObj && urlObj.searchParams.get('kpToken')) || '';
    return tok && tok === kpToken;
  }

  function collectMediaForIssue(issue) {
    const map = {};
    if (typeof hostApi.getHostMedia !== 'function') return map;
    const ids = new Set();
    if (issue && issue.leadStory && issue.leadStory.imgId) ids.add(issue.leadStory.imgId);
    if (issue && Array.isArray(issue.featureStories)) {
      for (const s of issue.featureStories) {
        if (s && s.avatar) ids.add(s.avatar);
      }
    }
    for (const id of ids) {
      const data = hostApi.getHostMedia(id);
      if (data) map[id] = data;
    }
    return map;
  }

  function broadcastEditions(roomName) {
    const set = streams.get(roomName);
    if (!set || !set.size) return;
    const store = ensureRoomStore(roomName);
    const payload = JSON.stringify({ room: roomName, editions: store.editions });
    for (const res of Array.from(set)) {
      try { res.write(`event: editions\ndata: ${payload}\n\n`); } catch { set.delete(res); }
    }
  }

  loadStore();

  hostApi.registerHttpHandler(async (req, res, { urlObj, subPath }) => {
    const method = req.method || 'GET';

    // 1. Info & rooms
    if (method === 'GET' && subPath === '/api/info') {
      const hostRooms = typeof hostApi.getHostRooms === 'function' ? hostApi.getHostRooms() : [];
      const kpAllowed = isKpAuthorized(req, urlObj);
      return sendJson(res, 200, {
        ok: true,
        pluginId: hostApi.pluginId,
        hostId: hostApi.hostId,
        hostName: hostApi.hostName,
        hostVersion: hostApi.hostVersion,
        mountPath: hostApi.mountPath,
        lanAddresses: typeof hostApi.getLanAddresses === 'function' ? hostApi.getLanAddresses() : [],
        kpAllowed,
        kpToken: kpAllowed ? kpToken : undefined,
        rooms: hostRooms,
        styles: NEWSPAPER_STYLES
      });
    }

    // 2. Public published editions for a room (PL/OB/KP)
    if (method === 'GET' && subPath === '/api/editions') {
      const roomName = urlObj.searchParams.get('room') || '__demo__';
      const store = ensureRoomStore(roomName);
      return sendJson(res, 200, {
        ok: true,
        room: roomName,
        watermark: isKpAuthorized(req, urlObj) ? store.watermark : undefined,
        nextIssueNo: store.nextIssueNo,
        editions: store.editions
      });
    }

    // 4. SSE stream for real-time newspaper releases to PL/OB
    if (method === 'GET' && subPath === '/api/stream') {
      const roomName = urlObj.searchParams.get('room') || '__demo__';
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
      });
      res.write(': connected\n\n');
      const store = ensureRoomStore(roomName);
      res.write(`event: editions\ndata: ${JSON.stringify({ room: roomName, editions: store.editions })}\n\n`);
      if (!streams.has(roomName)) streams.set(roomName, new Set());
      streams.get(roomName).add(res);
      const ping = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { clearInterval(ping); }
      }, 20000);
      req.on('close', () => {
        clearInterval(ping);
        const set = streams.get(roomName);
        if (set) { set.delete(res); if (!set.size) streams.delete(roomName); }
      });
      return;
    }

    // 5. KP-only: generate draft from delta since last export watermark
    if (method === 'POST' && subPath === '/api/kp/draft') {
      if (!isKpAuthorized(req, urlObj)) return sendJson(res, 403, { ok: false, error: '需要 KP 权限' });
      const body = await readJson(req);
      const roomName = String(body.room || '__demo__');
      const store = ensureRoomStore(roomName);
      const snap = getSnapshotForRoom(roomName);
      const hostCtx = extractHostContext(snap);
      const delta = sliceDeltaLogs(hostCtx.logs, store.watermark, {
        fullHistory: !!body.fullHistory,
        includePrivate: !!body.includePrivate
      });
      const draft = composeIssue(delta, hostCtx, {
        styleKey: body.styleKey || 'arkham',
        issueNo: store.nextIssueNo,
        inGameDate: body.inGameDate || ''
      });
      const mediaOptions = [];
      const seenImg = new Set();
      const pushOpt = (id, label) => {
        if (!id || seenImg.has(id)) return;
        seenImg.add(id);
        mediaOptions.push({ id, label });
      };
      for (const c of hostCtx.clues) if (c.revealed && c.imgId) pushOpt(c.imgId, `线索图：${c.title}`);
      for (const i of hostCtx.investigators) if (i.avatar) pushOpt(i.avatar, `调查员立绘：${i.name}`);
      for (const n of hostCtx.npcs) if (n.avatar) pushOpt(n.avatar, `NPC 立绘：${n.name}`);
      return sendJson(res, 200, {
        ok: true,
        draft,
        mediaOptions,
        watermark: store.watermark,
        deltaSummary: {
          newLogCount: delta.logs.length,
          newestLogId: delta.newestLogId,
          hadPreviousWatermark: delta.hadPreviousWatermark
        }
      });
    }

    // 6. KP-only: commit/publish/export edition & advance watermark
    if (method === 'POST' && subPath === '/api/kp/commit') {
      if (!isKpAuthorized(req, urlObj)) return sendJson(res, 403, { ok: false, error: '需要 KP 权限' });
      const body = await readJson(req);
      const roomName = String(body.room || '__demo__');
      const issue = body.issue;
      if (!issue || typeof issue !== 'object') return sendJson(res, 400, { ok: false, error: '缺少报纸数据' });
      const store = ensureRoomStore(roomName);
      const savedIssue = Object.assign({}, issue, {
        id: String(issue.id || ('iss_' + Date.now().toString(36))),
        issueNo: Number(issue.issueNo) || store.nextIssueNo,
        publishedAt: Date.now()
      });
      const idx = store.editions.findIndex(e => e.id === savedIssue.id);
      if (idx >= 0) store.editions[idx] = savedIssue;
      else store.editions.unshift(savedIssue);
      if (store.editions.length > 60) store.editions.length = 60;

      // Advance incremental watermark so NEXT export only picks up newer events!
      if (body.advanceWatermark !== false) {
        const newestId = (savedIssue.deltaMeta && savedIssue.deltaMeta.newestLogId) || '';
        if (newestId) {
          store.watermark = { lastLogId: newestId, updatedAt: Date.now() };
        }
        store.nextIssueNo = Math.max(store.nextIssueNo, savedIssue.issueNo + 1);
      }

      persistStore();
      broadcastEditions(roomName);
      const mediaMap = collectMediaForIssue(savedIssue);
      const html = renderStandaloneNewspaperHtml(savedIssue, mediaMap);
      return sendJson(res, 200, {
        ok: true,
        issue: savedIssue,
        watermark: store.watermark,
        nextIssueNo: store.nextIssueNo,
        html
      });
    }

    // 7. KP-only: render standalone HTML for any draft/edition without advancing watermark
    if (method === 'POST' && subPath === '/api/kp/render-html') {
      if (!isKpAuthorized(req, urlObj)) return sendJson(res, 403, { ok: false, error: '需要 KP 权限' });
      const body = await readJson(req);
      if (!body.issue) return sendJson(res, 400, { ok: false, error: '缺少报纸数据' });
      const mediaMap = collectMediaForIssue(body.issue);
      const html = renderStandaloneNewspaperHtml(body.issue, mediaMap);
      return sendJson(res, 200, { ok: true, html });
    }

    // 8. KP-only: reset watermark (e.g., when starting a fresh scenario in the same room)
    if (method === 'POST' && subPath === '/api/kp/reset-watermark') {
      if (!isKpAuthorized(req, urlObj)) return sendJson(res, 403, { ok: false, error: '需要 KP 权限' });
      const body = await readJson(req);
      const roomName = String(body.room || '__demo__');
      const store = ensureRoomStore(roomName);
      store.watermark = { lastLogId: '', updatedAt: 0 };
      if (body.clearEditions) {
        store.editions = [];
        store.nextIssueNo = 1;
      }
      persistStore();
      broadcastEditions(roomName);
      return sendJson(res, 200, { ok: true, watermark: store.watermark, nextIssueNo: store.nextIssueNo });
    }

    // 8. KP-only: delete a single edition from archive
    if (method === 'POST' && subPath === '/api/kp/delete-edition') {
      if (!isKpAuthorized(req, urlObj)) return sendJson(res, 403, { ok: false, error: '需要 KP 权限' });
      const body = await readJson(req);
      const roomName = String(body.room || '__demo__');
      const editionId = String(body.editionId || '').trim();
      if (!editionId) return sendJson(res, 400, { ok: false, error: '缺少 editionId' });
      const store = ensureRoomStore(roomName);
      store.editions = store.editions.filter(e => e.id !== editionId);
      persistStore();
      broadcastEditions(roomName);
      return sendJson(res, 200, { ok: true, editions: store.editions });
    }

    // 9. Public download of a published edition as standalone HTML
    if (method === 'GET' && subPath.startsWith('/api/edition-html/')) {
      const roomName = urlObj.searchParams.get('room') || '__demo__';
      const id = decodeURIComponent(subPath.slice('/api/edition-html/'.length));
      const store = ensureRoomStore(roomName);
      const ed = store.editions.find(e => e.id === id);
      if (!ed) return sendJson(res, 404, { ok: false, error: '未找到该期报纸' });
      const html = renderStandaloneNewspaperHtml(ed, collectMediaForIssue(ed));
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="arkham-gazette-issue-${ed.issueNo || 1}.html"`
      });
      res.end(html);
      return;
    }

    if (method === 'GET' && serveStatic(res, subPath)) return;

    return sendJson(res, 404, { ok: false, error: 'not found' });
  });

  hostApi.onDispose(() => {
    for (const set of streams.values()) {
      for (const r of set) {
        try { r.end(); } catch {}
      }
    }
    streams.clear();
  });

  hostApi.log('《阿卡姆日报》动态时代日报生成器已挂载');
}

// Guard against accidental standalone execution
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  console.error('\n[拒绝启动] ' + HOST_REQUIRED_ERROR + '\n');
  process.exit(1);
}
