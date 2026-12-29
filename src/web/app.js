(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const qs = new URLSearchParams(location.search);

  const STATE = {
    info: null,
    kpToken: '',
    room: qs.get('room') || '',
    mode: qs.get('mode') || '',
    draft: null,
    mediaOptions: [],
    editions: [],
    selectedEditionId: '',
    lastTopEditionId: '',
    watermark: null,
    es: null,
    renderDebounce: null
  };

  function toast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function apiGet(path) {
    const headers = {};
    if (STATE.kpToken) headers['X-Gazette-Kp-Token'] = STATE.kpToken;
    const res = await fetch(path, { headers, cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  async function apiPost(path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (STATE.kpToken) headers['X-Gazette-Kp-Token'] = STATE.kpToken;
    const res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body || {}) });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  function downloadHtml(filename, htmlText) {
    const blob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function renderModeTabs() {
    const host = $('modeTabs');
    host.innerHTML = '';
    const tabs = STATE.info && STATE.info.kpAllowed
      ? [
          { key: 'desk', label: '✍ KP 编辑部' },
          { key: 'stand', label: '📚 往期报亭' }
        ]
      : [{ key: 'stand', label: '🗞 阿卡姆报亭' }];

    for (const t of tabs) {
      const btn = document.createElement('button');
      btn.className = 'mode-tab' + (STATE.mode === t.key ? ' active' : '');
      btn.textContent = t.label;
      btn.onclick = () => {
        STATE.mode = t.key;
        renderModeTabs();
        syncVisibility();
      };
      host.appendChild(btn);
    }
  }

  function syncVisibility() {
    $('kpDesk').style.display = STATE.mode === 'desk' ? '' : 'none';
    $('standView').style.display = STATE.mode === 'stand' ? '' : 'none';
    if (STATE.mode === 'stand') renderStand();
  }

  function populateRooms() {
    const sel = $('roomSelect');
    const rooms = (STATE.info && Array.isArray(STATE.info.rooms)) ? STATE.info.rooms : [];
    const opts = rooms.map(r => ({ value: r.room, label: `房间：${r.room}（${r.players || 0} 人）` }));
    opts.push({ value: '__demo__', label: '演示房间：暴雪山庄（随时试排）' });

    if (!STATE.room) STATE.room = rooms.length ? rooms[0].room : '__demo__';
    if (!opts.some(o => o.value === STATE.room)) opts.unshift({ value: STATE.room, label: `房间：${STATE.room}` });

    sel.innerHTML = opts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
    sel.value = STATE.room;
    sel.onchange = () => {
      STATE.room = sel.value;
      STATE.draft = null;
      connectRoom();
    };
  }

  async function connectRoom() {
    if (STATE.es) { STATE.es.close(); STATE.es = null; }
    const es = new EventSource('./api/stream?room=' + encodeURIComponent(STATE.room));
    STATE.es = es;
    es.addEventListener('editions', ev => {
      try {
        const d = JSON.parse(ev.data);
        const nextList = Array.isArray(d.editions) ? d.editions : [];
        const newTop = nextList[0] ? nextList[0].id : '';
        const gotFreshRelease = STATE.lastTopEditionId && newTop && newTop !== STATE.lastTopEditionId;
        STATE.editions = nextList;
        STATE.lastTopEditionId = newTop;
        if (gotFreshRelease) {
          STATE.selectedEditionId = newTop;
          toast('🗞 《阿卡姆日报》最新一期号外已发行！');
        }
        if (STATE.mode === 'stand') renderStand();
      } catch {}
    });

    try {
      const ed = await apiGet('./api/editions?room=' + encodeURIComponent(STATE.room));
      STATE.editions = ed.editions || [];
      STATE.lastTopEditionId = STATE.editions[0] ? STATE.editions[0].id : '';
      STATE.watermark = ed.watermark || null;
      updateWatermarkBadge();
      if (STATE.mode === 'desk') await grabDraft(false);
      else renderStand();
    } catch (e) {
      toast(e.message);
    }
  }

  function updateWatermarkBadge() {
    const b = $('wmBadge');
    if (!b) return;
    if (STATE.watermark && STATE.watermark.lastLogId) {
      const dt = STATE.watermark.updatedAt ? new Date(STATE.watermark.updatedAt).toLocaleTimeString() : '';
      b.textContent = `上次导出水位线：${dt || STATE.watermark.lastLogId}`;
    } else {
      b.textContent = '水位线：首次抓取（将收录全部公开日志）';
    }
  }

  async function grabDraft(fullHistory) {
    try {
      const res = await apiPost('./api/kp/draft', {
        room: STATE.room,
        styleKey: $('styleSelect').value,
        fullHistory: !!fullHistory
      });
      STATE.draft = res.draft;
      STATE.mediaOptions = Array.isArray(res.mediaOptions) ? res.mediaOptions : [];
      STATE.watermark = res.watermark || null;
      updateWatermarkBadge();

      const ds = res.deltaSummary || {};
      const st = (res.draft && res.draft.stats) || {};
      $('deltaSummaryBar').textContent = fullHistory
        ? `📚 已抓取全量公开实录 ${ds.newLogCount || 0} 条（🌟 大成功 ${st.critCount || 0} · 💥 大失败 ${st.fumbleCount || 0} · 🌀 掉 SAN ${st.sanLossTotal || 0} · 👤 NPC ${st.npcMentions || 0}）`
        : (ds.hadPreviousWatermark
            ? `⚡ 距上次导出新增公开事件 ${ds.newLogCount || 0} 条（🌟 大成功 ${st.critCount || 0} · 💥 大失败 ${st.fumbleCount || 0} · 🌀 掉 SAN ${st.sanLossTotal || 0} · 👤 NPC ${st.npcMentions || 0}）`
            : `🗞 创刊号抓取 ${ds.newLogCount || 0} 条公开事件（🌟 大成功 ${st.critCount || 0} · 💥 大失败 ${st.fumbleCount || 0} · 🌀 掉 SAN ${st.sanLossTotal || 0} · 👤 NPC ${st.npcMentions || 0}）`);

      populateEditorFromDraft();
      schedulePreview();
    } catch (e) {
      toast(e.message);
    }
  }

  function populateEditorFromDraft() {
    const d = STATE.draft;
    if (!d) { $('editorForm').style.display = 'none'; return; }
    $('editorForm').style.display = '';
    const m = d.masthead || {};
    const lead = d.leadStory || {};
    $('edTitle').value = m.title || '';
    $('edEditionLabel').value = m.editionLabel || '';
    $('edDateLine').value = m.dateLine || '';
    $('edWeather').value = m.weather || '';
    $('edLeadKicker').value = lead.kicker || '';
    $('edLeadHeadline').value = lead.headline || '';
    $('edLeadBody').value = lead.body || '';

    const imgSel = $('edLeadImg');
    if (imgSel) {
      const opts = [{ id: '', label: '（无配图）' }, ...(STATE.mediaOptions || [])];
      if (lead.imgId && !opts.some(o => o.id === lead.imgId)) {
        opts.push({ id: lead.imgId, label: '当前配图：' + lead.imgId });
      }
      imgSel.innerHTML = opts.map(o => `<option value="${esc(o.id)}">${esc(o.label)}</option>`).join('');
      imgSel.value = lead.imgId || '';
    }

    renderFeatureEditors();
    renderQuoteEditors();
    renderAdEditors();
  }

  function renderFeatureEditors() {
    const host = $('featureEditorList');
    const list = (STATE.draft && STATE.draft.featureStories) || [];
    host.innerHTML = list.length
      ? list.map((s, idx) => `
          <div class="story-card" data-sidx="${idx}">
            <div class="story-card-head">
              <input class="st-kicker" value="${esc(s.kicker || '')}" placeholder="角标（如 💥 大失败快报）" />
              <button class="btn sm ghost st-top" title="升为头版头条">⬆ 设头条</button>
              <button class="btn sm danger st-del" title="删除此篇">×</button>
            </div>
            <input class="st-head" value="${esc(s.headline || '')}" placeholder="新闻标题" style="width:100%;margin-bottom:5px" />
            <textarea class="st-body" rows="3" placeholder="新闻正文">${esc(s.body || '')}</textarea>
          </div>
        `).join('')
      : '<div style="font-size:12px;color:var(--muted)">暂无专题报道，可点右上角「+ 新增报道」。</div>';

    host.querySelectorAll('.story-card').forEach(card => {
      const idx = Number(card.getAttribute('data-sidx'));
      card.querySelector('.st-kicker').oninput = e => { STATE.draft.featureStories[idx].kicker = e.target.value; schedulePreview(); };
      card.querySelector('.st-head').oninput = e => { STATE.draft.featureStories[idx].headline = e.target.value; schedulePreview(); };
      card.querySelector('.st-body').oninput = e => { STATE.draft.featureStories[idx].body = e.target.value; schedulePreview(); };
      card.querySelector('.st-top').onclick = () => {
        syncDraftFields();
        const prevLead = Object.assign({}, STATE.draft.leadStory);
        const chosen = Object.assign({}, STATE.draft.featureStories[idx]);
        STATE.draft.leadStory = Object.assign({}, chosen, { imgId: chosen.avatar || prevLead.imgId || '' });
        STATE.draft.featureStories[idx] = prevLead;
        populateEditorFromDraft();
        schedulePreview();
        toast('已将该篇报道升为头版头条');
      };
      card.querySelector('.st-del').onclick = () => {
        STATE.draft.featureStories.splice(idx, 1);
        renderFeatureEditors();
        schedulePreview();
      };
    });
  }

  function renderQuoteEditors() {
    const host = $('quoteEditorList');
    const list = (STATE.draft && STATE.draft.quotes) || [];
    host.innerHTML = list.length
      ? list.map((q, idx) => `
          <div class="mini-row" data-qidx="${idx}">
            <input class="q-sp" style="max-width:110px" value="${esc(q.speaker || '')}" placeholder="人物" />
            <input class="q-tx" value="${esc(q.text || '')}" placeholder="精彩语录" />
            <button class="btn sm danger q-del">×</button>
          </div>
        `).join('')
      : '<div style="font-size:12px;color:var(--muted)">暂无名言条目。</div>';

    host.querySelectorAll('[data-qidx]').forEach(row => {
      const idx = Number(row.getAttribute('data-qidx'));
      row.querySelector('.q-sp').oninput = e => { STATE.draft.quotes[idx].speaker = e.target.value; schedulePreview(); };
      row.querySelector('.q-tx').oninput = e => { STATE.draft.quotes[idx].text = e.target.value; schedulePreview(); };
      row.querySelector('.q-del').onclick = () => { STATE.draft.quotes.splice(idx, 1); renderQuoteEditors(); schedulePreview(); };
    });
  }

  function renderAdEditors() {
    const host = $('adEditorList');
    const list = (STATE.draft && STATE.draft.classifieds) || [];
    host.innerHTML = list.map((ad, idx) => `
      <div class="mini-row" data-aidx="${idx}">
        <input class="a-tx" value="${esc(ad)}" placeholder="分类广告 / 暗线启事" />
        <button class="btn sm danger a-del">×</button>
      </div>
    `).join('');

    host.querySelectorAll('[data-aidx]').forEach(row => {
      const idx = Number(row.getAttribute('data-aidx'));
      row.querySelector('.a-tx').oninput = e => { STATE.draft.classifieds[idx] = e.target.value; schedulePreview(); };
      row.querySelector('.a-del').onclick = () => { STATE.draft.classifieds.splice(idx, 1); renderAdEditors(); schedulePreview(); };
    });
  }

  function syncDraftFields() {
    if (!STATE.draft) return;
    STATE.draft.styleKey = $('styleSelect').value;
    STATE.draft.masthead.title = $('edTitle').value;
    STATE.draft.masthead.editionLabel = $('edEditionLabel').value;
    STATE.draft.masthead.dateLine = $('edDateLine').value;
    STATE.draft.masthead.weather = $('edWeather').value;
    STATE.draft.leadStory.kicker = $('edLeadKicker').value;
    STATE.draft.leadStory.headline = $('edLeadHeadline').value;
    STATE.draft.leadStory.body = $('edLeadBody').value;
    if ($('edLeadImg')) STATE.draft.leadStory.imgId = $('edLeadImg').value;
  }

  function schedulePreview() {
    clearTimeout(STATE.renderDebounce);
    STATE.renderDebounce = setTimeout(renderPreviewNow, 160);
  }

  async function renderPreviewNow() {
    if (!STATE.draft) return;
    syncDraftFields();
    try {
      const res = await apiPost('./api/kp/render-html', { issue: STATE.draft });
      $('previewFrame').srcdoc = res.html;
      const st = STATE.draft.stats || {};
      $('previewStats').textContent = `第 ${STATE.draft.issueNo} 期 · ${st.totalLogs || 0} 条实录`;
    } catch (e) {
      toast(e.message);
    }
  }

  async function renderStand() {
    const list = STATE.editions || [];
    $('editionCountBadge').textContent = `${list.length} 期`;
    const host = $('editionList');
    if (!list.length) {
      host.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:16px 4px">守密人尚未发行本团报纸，发行后将实时出现在这里。</div>';
      $('readerFrame').srcdoc = '<html><body style="background:#1c1712;color:#a69882;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:90vh">等待《阿卡姆日报》创刊发行…</body></html>';
      $('readerDownloadLink').style.display = 'none';
      $('printReaderBtn').style.display = 'none';
      return;
    }
    if (!STATE.selectedEditionId || !list.some(e => e.id === STATE.selectedEditionId)) {
      STATE.selectedEditionId = list[0].id;
    }

    const canDelete = !!(STATE.info && STATE.info.kpAllowed);
    host.innerHTML = list.map(ed => `
      <div class="edition-item ${ed.id === STATE.selectedEditionId ? 'active' : ''}" data-edid="${esc(ed.id)}">
        <div class="row-between">
          <div class="edition-title">${esc((ed.masthead && ed.masthead.title) || '阿卡姆日报')} · 第 ${ed.issueNo || 1} 期</div>
          ${canDelete ? `<button class="btn sm ghost ed-del" data-del-ed="${esc(ed.id)}" title="删除此期">🗑</button>` : ''}
        </div>
        <div class="edition-meta">${esc((ed.leadStory && ed.leadStory.headline) || '')}</div>
        <div class="edition-meta">${esc((ed.masthead && ed.masthead.dateLine) || '')}</div>
      </div>
    `).join('');

    host.querySelectorAll('[data-edid]').forEach(el => {
      el.onclick = () => {
        STATE.selectedEditionId = el.getAttribute('data-edid');
        renderStand();
      };
    });
    host.querySelectorAll('[data-del-ed]').forEach(btn => {
      btn.onclick = async ev => {
        ev.stopPropagation();
        try {
          const res = await apiPost('./api/kp/delete-edition', {
            room: STATE.room,
            editionId: btn.getAttribute('data-del-ed')
          });
          STATE.editions = res.editions || [];
          renderStand();
          toast('已删除该期报纸');
        } catch (e) { toast(e.message); }
      };
    });

    const cur = list.find(e => e.id === STATE.selectedEditionId);
    if (!cur) return;
    $('readerTitle').textContent = `🗞 ${(cur.masthead && cur.masthead.title) || '阿卡姆日报'} · 第 ${cur.issueNo || 1} 期`;
    const dlUrl = `./api/edition-html/${encodeURIComponent(cur.id)}?room=${encodeURIComponent(STATE.room)}`;
    $('readerDownloadLink').href = dlUrl;
    $('readerDownloadLink').style.display = '';
    $('printReaderBtn').style.display = '';

    try {
      const html = await (await fetch(dlUrl, { cache: 'no-store' })).text();
      $('readerFrame').srcdoc = html;
    } catch {}
  }

  function bindHandlers() {
    $('grabDeltaBtn').onclick = () => grabDraft(false);
    $('grabFullBtn').onclick = () => grabDraft(true);
    $('styleSelect').onchange = () => {
      if (!STATE.draft) return grabDraft(false);
      const st = STATE.info && STATE.info.styles && STATE.info.styles[$('styleSelect').value];
      if (st) {
        STATE.draft.styleKey = st.key;
        STATE.draft.masthead.title = st.title;
        STATE.draft.masthead.subTitle = st.subTitle;
        STATE.draft.masthead.motto = st.motto;
        STATE.draft.masthead.price = st.price;
        STATE.draft.masthead.weather = st.weather;
        populateEditorFromDraft();
        schedulePreview();
      }
    };

    ['edTitle', 'edEditionLabel', 'edDateLine', 'edWeather', 'edLeadKicker', 'edLeadHeadline', 'edLeadBody'].forEach(id => {
      $(id).oninput = schedulePreview;
    });
    if ($('edLeadImg')) $('edLeadImg').onchange = schedulePreview;

    $('printPreviewBtn').onclick = () => {
      const f = $('previewFrame');
      if (f && f.contentWindow) f.contentWindow.print();
    };
    $('printReaderBtn').onclick = () => {
      const f = $('readerFrame');
      if (f && f.contentWindow) f.contentWindow.print();
    };

    $('addStoryBtn').onclick = () => {
      if (!STATE.draft) return;
      STATE.draft.featureStories.push({ id: 'custom_' + Date.now(), kicker: '📰 独家专电', headline: '新事件标题', body: '在此补充本阶段趣闻或 NPC 动态……' });
      renderFeatureEditors();
      schedulePreview();
    };
    $('addQuoteBtn').onclick = () => {
      if (!STATE.draft) return;
      STATE.draft.quotes.push({ id: 'q_' + Date.now(), speaker: '目击者', text: '“我发誓我看见雾里有什么东西在动！”' });
      renderQuoteEditors();
      schedulePreview();
    };
    $('addAdBtn').onclick = () => {
      if (!STATE.draft) return;
      STATE.draft.classifieds.push('【神秘启事】今夜子时，旧灯塔下见，带好银怀表。');
      renderAdEditors();
      schedulePreview();
    };

    $('publishAndExportBtn').onclick = async () => {
      if (!STATE.draft) return toast('请先抓取生成一期草稿');
      syncDraftFields();
      try {
        const res = await apiPost('./api/kp/commit', {
          room: STATE.room,
          issue: STATE.draft,
          advanceWatermark: true
        });
        STATE.watermark = res.watermark;
        updateWatermarkBadge();
        downloadHtml(`arkham-gazette-issue-${res.issue.issueNo || 1}.html`, res.html);
        toast(`📢 第 ${res.issue.issueNo} 期已发行给全房并导出！下次抓取将仅包含新事件`);
      } catch (e) { toast(e.message); }
    };

    $('downloadOnlyBtn').onclick = async () => {
      if (!STATE.draft) return toast('请先抓取生成一期草稿');
      syncDraftFields();
      try {
        const res = await apiPost('./api/kp/render-html', { issue: STATE.draft });
        downloadHtml(`arkham-gazette-draft-${STATE.draft.issueNo || 1}.html`, res.html);
        toast('💾 已下载预览版 HTML（未推进水位线）');
      } catch (e) { toast(e.message); }
    };

    $('resetWmBtn').onclick = async () => {
      if (!confirm('重置本房间水位线？重置后下次抓取将重新从头统计公开日志（已发行往期合订本保留）。')) return;
      try {
        const res = await apiPost('./api/kp/reset-watermark', { room: STATE.room, clearEditions: false });
        STATE.watermark = res.watermark;
        updateWatermarkBadge();
        toast('已重置水位线');
        await grabDraft(false);
      } catch (e) { toast(e.message); }
    };

    $('copyShareBtn').onclick = async () => {
      const lan = (STATE.info && STATE.info.lanAddresses && STATE.info.lanAddresses[0])
        ? STATE.info.lanAddresses[0].url
        : location.origin;
      const url = `${lan}${STATE.info ? STATE.info.mountPath : '/plugins/coc-gazette'}/?mode=stand&room=${encodeURIComponent(STATE.room)}`;
      try { await navigator.clipboard.writeText(url); toast('报亭链接已复制，发给玩家即可实时阅报'); }
      catch { toast(url); }
    };
  }

  async function init() {
    if (location.protocol === 'file:') {
      $('hostBlock').style.display = 'flex';
      return;
    }
    try {
      const info = await apiGet('./api/info');
      if (info.hostId !== 'LAN-coc-tool') throw new Error('invalid host');
      STATE.info = info;
      STATE.kpToken = info.kpToken || qs.get('kpToken') || '';
      if (!STATE.mode) STATE.mode = info.kpAllowed ? 'desk' : 'stand';
      if (STATE.mode === 'desk' && !info.kpAllowed) STATE.mode = 'stand';
    } catch {
      $('hostBlock').style.display = 'flex';
      return;
    }

    bindHandlers();
    renderModeTabs();
    populateRooms();
    syncVisibility();
    await connectRoom();
  }

  init();
})();
