// COC-GAZETTE Core Engine — Incremental Watermark Highlight Extractor & Vintage Broadsheet Composer
// Pure, deterministic logic with zero external dependencies.

export const NEWSPAPER_STYLES = {
  arkham: {
    key: 'arkham',
    title: '阿卡姆日报',
    subTitle: 'THE ARKHAM GAZETTE · 马萨诸塞州独立晨报',
    motto: '“照亮新英格兰迷雾中的每一桩奇闻与真相”',
    price: '售价：两美分',
    weather: '阿卡姆港浓雾弥漫，气压骤降，夜间或有骤雨',
    paperTone: 'parchment'
  },
  miskatonic: {
    key: 'miskatonic',
    title: '密斯卡托尼克周刊',
    subTitle: 'MISKATONIC UNIVERSITY CHRONICLE · 校园与民俗纪事',
    motto: '“理性之灯，永不熄灭”',
    price: '校内赠阅 / 外部一美分',
    weather: '校园钟楼上空阴云低垂，微风偏冷',
    paperTone: 'cream'
  },
  republic: {
    key: 'republic',
    title: '申城奇闻报',
    subTitle: '民国画报体 · 街头巷尾实录',
    motto: '“世态炎凉尽收眼底，奇人异事一纸尽览”',
    price: '大洋三分',
    weather: '黄浦江畔细雨霏霏，夜雾未散',
    paperTone: 'aged'
  },
  modern: {
    key: 'modern',
    title: '午夜都市快讯',
    subTitle: 'MIDNIGHT EXPRESS · 突发与异闻专栏',
    motto: '“城市沉睡之后，真相才刚刚醒来”',
    price: '特刊号外',
    weather: '城区能见度较低，局部有雷阵雨',
    paperTone: 'newsprint'
  }
};

const DEFAULT_CLASSIFIEDS = [
  '【寻人启事】诚寻上周三在老码头失踪的怀表匠一名，提供有效线索者酬谢二十美元，请致电阿卡姆警署。',
  '【古籍收购】密斯卡托尼克河畔旧书店高价收购拉丁文手抄本与私人航海日记，绝不问来路。',
  '【夜间提醒】市政厅公告：近期老城区路灯检修频繁，市民夜间出行请结伴而行，切勿靠近废弃礼拜堂。'
];

export function stripHtml(str) {
  return String(str || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .trim();
}

export function escHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatVtClock(vt) {
  if (typeof vt !== 'number' || !Number.isFinite(vt)) return '';
  const totalMin = Math.max(0, Math.floor(vt));
  const day = Math.floor(totalMin / 1440) + 1;
  const hh = String(Math.floor((totalMin % 1440) / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `第 ${day} 日 ${hh}:${mm}`;
}

export function extractHostContext(rawSnapshot) {
  const snap = (rawSnapshot && rawSnapshot.view && typeof rawSnapshot.view === 'object')
    ? rawSnapshot.view
    : ((rawSnapshot && typeof rawSnapshot === 'object') ? rawSnapshot : {});

  const investigators = Array.isArray(snap.investigators)
    ? snap.investigators.filter(i => i && i.id).map(i => ({
        id: String(i.id),
        name: String(i.name || '调查员'),
        occupation: String(i.occupation || ''),
        avatar: String(i.avatar || ''),
        san: i.san || { cur: 60, max: 99 },
        hp: i.hp || { cur: 10, max: 10 },
        status: i.status || {}
      }))
    : [];

  const npcs = Array.isArray(snap.npcs)
    ? snap.npcs.filter(n => n && n.id).map(n => ({
        id: String(n.id),
        name: String(n.name || '神秘人物'),
        role: String(n.role || ''),
        avatar: String(n.avatar || '')
      }))
    : [];

  const clues = Array.isArray(snap.clues)
    ? snap.clues.filter(c => c && c.id).map(c => ({
        id: String(c.id),
        title: String(c.title || '线索'),
        text: stripHtml(c.text || ''),
        revealed: c.revealed !== false,
        imgId: Array.isArray(c.imgs) && c.imgs[0] ? String(c.imgs[0].id || '') : ''
      }))
    : [];

  const locations = Array.isArray(snap.locations)
    ? snap.locations.filter(l => l && l.id).map(l => ({
        id: String(l.id),
        name: String(l.name || '未知地点'),
        desc: stripHtml(l.desc || ''),
        revealed: l.revealed !== false
      }))
    : [];

  // LAN-coc-tool stores log newest-first
  const rawLogs = Array.isArray(snap.log) ? snap.log : (Array.isArray(snap.logs) ? snap.logs : []);
  const logs = rawLogs
    .filter(l => l && (l.text || l.id))
    .map((l, idx) => ({
      id: String(l.id || ('log_' + idx)),
      t: String(l.t || ''),
      vt: typeof l.vt === 'number' ? l.vt : null,
      kind: String(l.kind || 'note'),
      priv: !!l.priv,
      sys: !!l.sys,
      byName: stripHtml(l.byName || ''),
      npcId: l.npcId ? String(l.npcId) : '',
      refs: Array.isArray(l.refs) ? l.refs : [],
      text: stripHtml(l.text || '')
    }));

  return {
    title: String(snap.title || '未命名团本'),
    clock: snap.clock || null,
    investigators,
    npcs,
    clues,
    locations,
    logs
  };
}

/**
 * Slice ONLY logs added AFTER watermark.lastLogId (remember: logs arrive newest-first).
 * Returns chronological array (oldest -> newest) plus the newestLogId candidate to advance watermark.
 */
export function sliceDeltaLogs(allLogsNewestFirst, watermark, opts = {}) {
  const list = Array.isArray(allLogsNewestFirst) ? allLogsNewestFirst : [];
  const includePrivate = !!opts.includePrivate;
  const fullHistory = !!opts.fullHistory;
  const wmId = (!fullHistory && watermark && watermark.lastLogId) ? String(watermark.lastLogId) : '';

  let rawSlice = list;
  let watermarkFound = false;
  if (wmId) {
    const idx = list.findIndex(l => l && String(l.id) === wmId);
    if (idx >= 0) {
      rawSlice = list.slice(0, idx);
      watermarkFound = true;
    }
  }

  const newestLogId = list.length && list[0] && list[0].id ? String(list[0].id) : wmId;
  const filtered = rawSlice.filter(l => l && (includePrivate || !l.priv) && l.text);
  // Reverse to chronological order (earliest in this period -> latest)
  const chronological = filtered.slice().reverse();

  return {
    logs: chronological,
    rawNewCount: rawSlice.length,
    newestLogId,
    watermarkFound,
    hadPreviousWatermark: !!wmId
  };
}

function matchActor(entry, hostCtx) {
  const invMap = new Map(hostCtx.investigators.map(i => [i.name, i]));
  const npcById = new Map(hostCtx.npcs.map(n => [n.id, n]));
  const npcByName = new Map(hostCtx.npcs.map(n => [n.name, n]));

  if (entry.npcId && npcById.has(entry.npcId)) {
    const n = npcById.get(entry.npcId);
    return { name: n.name, type: 'npc', avatar: n.avatar, role: n.role };
  }
  if (entry.byName && invMap.has(entry.byName)) {
    const inv = invMap.get(entry.byName);
    return { name: inv.name, type: 'pc', avatar: inv.avatar, role: inv.occupation };
  }
  if (entry.byName && npcByName.has(entry.byName)) {
    const n = npcByName.get(entry.byName);
    return { name: n.name, type: 'npc', avatar: n.avatar, role: n.role };
  }
  // Check if text begins with an investigator or NPC name
  for (const inv of hostCtx.investigators) {
    if (inv.name && entry.text.includes(inv.name)) {
      return { name: inv.name, type: 'pc', avatar: inv.avatar, role: inv.occupation };
    }
  }
  for (const n of hostCtx.npcs) {
    if (n.name && entry.text.includes(n.name)) {
      return { name: n.name, type: 'npc', avatar: n.avatar, role: n.role };
    }
  }
  return { name: entry.byName || '现场目击', type: 'kp', avatar: '', role: '' };
}

function parseSkillAndRoll(text) {
  // Matches e.g. "林晚晴 侦查 掷 02/65 大成功" or "沈明远 SAN 检定 88/65 → 失败，扣 6"
  const m = /([^\s，,。：:]+)\s*(?:掷|检定)?\s*(\d{1,3})\s*\/\s*(\d{1,3})/.exec(text);
  const sanLoss = /扣\s*(\d+)/.exec(text);
  return {
    skill: m ? m[1] : '',
    roll: m ? Number(m[2]) : null,
    target: m ? Number(m[3]) : null,
    sanLoss: sanLoss ? Number(sanLoss[1]) : 0
  };
}

function buildReactionBlurb(category, entry, actor, parsed) {
  const who = actor.name || '某位人士';
  const sk = parsed.skill ? `【${parsed.skill}】` : '';
  const rollTag = (parsed.roll != null && parsed.target != null) ? `（掷出 ${parsed.roll}/${parsed.target}）` : '';

  if (category === 'fumble') {
    return {
      headline: `荒唐乌龙！${who}${sk}惨遭大失败`,
      kicker: '💥 突发糗事 · 大失败现场',
      body: `本报记者获悉，${who} 在关键时刻尝试${sk || '行动'}却离奇失手${rollTag}。原文实录：“${entry.text}”。据现场旁观者称，那一瞬间的场面之尴尬与凶险，足以载入阿卡姆年度失误名录。`
    };
  }
  if (category === 'crit') {
    return {
      headline: `神乎其技！${who}${sk}惊现大成功壮举`,
      kicker: '🌟 高光奇迹 · 大成功快报',
      body: `令人瞠目结舌的一幕在现场上演！${who} 在${sk || '关键抉择'}中展现超凡直觉${rollTag}。原文实录：“${entry.text}”。在场众人无不啧啧称奇，称此举堪称教科书级别的调查员风范。`
    };
  }
  if (category === 'extreme') {
    return {
      headline: `妙手偶得：${who}${sk}达成极难突破`,
      kicker: '✨ 精彩表现 · 极难成功',
      body: `${who} 凭借过人技艺完成了一次几乎不可能的${sk || '检定'}${rollTag}——“${entry.text}”，瞬间扭转了现场局势。`
    };
  }
  if (category === 'casualty') {
    const isDead = /死亡|阵亡/.test(entry.text);
    return {
      headline: isDead ? `噩耗传来：调查员${who}不幸殒命` : `血染现场！${who}遭遇重创险象环生`,
      kicker: isDead ? '🕯 沉痛讣告' : '🩸 突发急报 · 人员重伤',
      body: `本报最新急电：${entry.text}。警方与院方尚未对事件背后的诡异细节作出正式说明，市民请务必提高警惕。`
    };
  }
  if (category === 'san') {
    const mad = /疯狂/.test(entry.text);
    return {
      headline: mad ? `精神崩溃！${who}目睹不可名状之物陷入疯狂` : `寒意袭人：${who}理智受挫心神剧震`,
      kicker: mad ? '🌀 精神异变 · 疯狂目击' : '🌀 诡异冲击 · 理智动摇',
      body: `目击报告记录了令人毛骨悚然的一刻：“${entry.text}”。医学界人士表示，近期城内类似精神骤然失常的病例正在悄然攀升。`
    };
  }
  if (category === 'burn') {
    return {
      headline: `绝境逢生！${who}倾尽幸运逆天改命`,
      kicker: '🔥 险象环生 · 燃运逆转',
      body: `千钧一发之际，${who} 仿佛得到命运女神眷顾，硬生生扭转了败局：“${entry.text}”。目击者称这简直是拿运气换命的豪赌。`
    };
  }
  if (category === 'combat') {
    return {
      headline: `冲突升级！${who}卷入激烈交火`,
      kicker: '⚔ 突发冲突 · 战况速递',
      body: `现场突然爆发激烈冲突：“${entry.text}”。周围市民纷纷掩耳避让，局势正迅速滑向失控边缘。`
    };
  }
  if (category === 'npc') {
    return {
      headline: `城中人物动向：「${who}」现身并留下耐人寻味之语`,
      kicker: '👤 关键人物 · NPC 实录',
      body: `在本次调查风波中，备受关注的${actor.role ? actor.role + ' ' : ''}「${who}」成为焦点：“${entry.text}”。此言究竟是善意忠告还是另有隐情，仍有待查证。`
    };
  }
  if (category === 'discovery') {
    return {
      headline: `调查迎来新突破：关键线索与地点浮出水面`,
      kicker: '🔎 现场直击 · 线索简讯',
      body: `前方最新消息：“${entry.text}”。随着新物证与新地点进入视野，整起离奇事件的拼图正逐渐合拢。`
    };
  }
  return {
    headline: `${who}现场纪实：事态出现新波澜`,
    kicker: '📰 现场花絮',
    body: `${entry.text}`
  };
}

export function analyzeDelta(deltaLogs, hostCtx) {
  const highlights = [];
  const quotes = [];
  const obituaries = [];

  const stats = {
    totalLogs: deltaLogs.length,
    diceCount: 0,
    critCount: 0,
    fumbleCount: 0,
    burnCount: 0,
    sanLossTotal: 0,
    madnessCount: 0,
    npcMentions: 0,
    critByActor: {},
    fumbleByActor: {}
  };

  for (const entry of deltaLogs) {
    const t = entry.text || '';
    if (!t) continue;
    const actor = matchActor(entry, hostCtx);
    const parsed = parseSkillAndRoll(t);

    const isDice = entry.kind === 'dice' || /掷\s*\d+\s*\/\s*\d+/.test(t);
    if (isDice) stats.diceCount += 1;

    const isBurn = entry.kind === 'burn' || /燃运/.test(t);
    const isCombat = /造成\s*[^\s]+\s*伤害：|对抗/.test(t);
    const isFumble = /大失败/.test(t);
    const isCrit = /大成功/.test(t);
    const isExtreme = !isCrit && /极难成功/.test(t);
    const isDeath = /死亡|阵亡/.test(t) && !/复活|取消/.test(t);
    const isWound = /重伤/.test(t) && !/取消/.test(t);
    const isMad = (/临时疯狂|长期疯狂|不定性疯狂|陷入疯狂/.test(t)) && !/取消/.test(t);
    const isSan = entry.kind === 'san' || /SAN\s*检定|理智检定/.test(t) || isMad;
    const isNpcEvent = actor.type === 'npc';
    const isDiscovery = /公开了线索|展示了.*地点|发现.*线索|新地点/.test(t) || (entry.refs && entry.refs.length > 0);

    if (isBurn) stats.burnCount += 1;
    if (isCrit) {
      stats.critCount += 1;
      stats.critByActor[actor.name] = (stats.critByActor[actor.name] || 0) + 1;
    }
    if (isFumble) {
      stats.fumbleCount += 1;
      stats.fumbleByActor[actor.name] = (stats.fumbleByActor[actor.name] || 0) + 1;
    }
    if (isSan && parsed.sanLoss > 0) stats.sanLossTotal += parsed.sanLoss;
    if (isMad) stats.madnessCount += 1;
    if (isNpcEvent) stats.npcMentions += 1;

    let category = null;
    let score = 0;

    if (!entry.sys && !isDice && !isSan && !isBurn && t.length >= 8 && /[！!？?……“”"]/.test(t)) {
      quotes.push({
        id: entry.id,
        speaker: actor.name || entry.byName || '佚名',
        speakerType: actor.type,
        text: t.slice(0, 140),
        t: entry.t
      });
    }

    if (isDeath) { category = 'casualty'; score = 100; }
    else if (isFumble) { category = 'fumble'; score = 96; }
    else if (isCrit) { category = 'crit'; score = 94; }
    else if (isMad) { category = 'san'; score = 90; }
    else if (isWound) { category = 'casualty'; score = 86; }
    else if (isBurn) { category = 'burn'; score = 84; }
    else if (isCombat) { category = 'combat'; score = 81; }
    else if (isNpcEvent && !entry.sys) { category = 'npc'; score = 79; }
    else if (isExtreme) { category = 'extreme'; score = 76; }
    else if (isDiscovery) { category = 'discovery'; score = 74; }
    else if (isSan && parsed.sanLoss >= 3) { category = 'san'; score = 72; }
    else if (!entry.sys && !isDice && actor.type === 'pc' && t.length >= 24) {
      category = 'speech';
      score = 52;
    }

    if (category) {
      const blurb = buildReactionBlurb(category, entry, actor, parsed);
      const item = {
        id: 'st_' + entry.id,
        sourceLogId: entry.id,
        category,
        score,
        kicker: blurb.kicker,
        headline: blurb.headline,
        body: blurb.body,
        rawText: t,
        actorName: actor.name,
        actorType: actor.type,
        avatar: actor.avatar || '',
        t: entry.t,
        vt: entry.vt
      };
      highlights.push(item);
      if (isDeath || isMad || isWound) {
        obituaries.push({
          title: isDeath ? `🕯 沉痛讣告 · ${actor.name}` : (isMad ? `🌀 疗养院急诊 · ${actor.name}` : `🩸 急诊快讯 · ${actor.name}`),
          text: t
        });
      }
    }
  }

  // Sort highlights by newsworthiness score descending (ties keep chronological freshness)
  highlights.sort((a, b) => b.score - a.score);

  const pickTop = obj => {
    let bestName = '';
    let bestVal = 0;
    for (const [k, v] of Object.entries(obj)) {
      if (v > bestVal) { bestName = k; bestVal = v; }
    }
    return bestVal > 0 ? { name: bestName, count: bestVal } : null;
  };

  stats.mvpCrit = pickTop(stats.critByActor);
  stats.mvpFumble = pickTop(stats.fumbleByActor);

  return { highlights, quotes: quotes.slice(-6).reverse(), obituaries: obituaries.slice(0, 3), stats };
}

export function composeIssue(deltaResult, hostCtx, opts = {}) {
  const style = NEWSPAPER_STYLES[opts.styleKey] || NEWSPAPER_STYLES.arkham;
  const issueNo = Math.max(1, Number(opts.issueNo) || 1);
  const analysis = analyzeDelta(deltaResult.logs, hostCtx);

  const latestVt = deltaResult.logs.reduce((acc, l) => (typeof l.vt === 'number' ? l.vt : acc), null);
  const vtText = latestVt != null ? formatVtClock(latestVt) : '';
  const todayStr = new Date().toISOString().slice(0, 10);
  const inGameDate = opts.inGameDate || (vtText ? `团内时刻 · ${vtText}` : `1926 年 · ${todayStr}`);

  // Pick lead story & up to 5 feature stories
  const stories = analysis.highlights.slice(0, 6);
  const leadStory = stories[0] || {
    id: 'st_empty',
    category: 'quiet',
    kicker: '📰 城中简讯',
    headline: `${hostCtx.title}：风暴前的短暂宁静`,
    body: deltaResult.logs.length
      ? `本阶段共记录 ${deltaResult.logs.length} 条动态，尚未出现剧烈冲突或极端检定，但暗流似乎正在街角涌动。守密人可直接在此编辑头版头条。`
      : '距离上一期日报发行后暂未抓取到新的公开日志。您也可以手动撰写一期特别号外或切换为「全量回顾」重新抓取。',
    actorName: '',
    avatar: ''
  };
  const featureStories = stories.slice(1, 6);

  // Attach a revealed clue image to leadStory if it has no avatar
  let leadImgId = leadStory.avatar || '';
  if (!leadImgId) {
    const clueWithImg = hostCtx.clues.find(c => c.revealed && c.imgId);
    if (clueWithImg) leadImgId = clueWithImg.imgId;
  }

  return {
    id: 'iss_' + Date.now().toString(36) + '_' + issueNo,
    issueNo,
    createdAt: Date.now(),
    roomTitle: hostCtx.title,
    styleKey: style.key,
    masthead: {
      title: style.title,
      subTitle: style.subTitle,
      motto: style.motto,
      price: style.price,
      dateLine: inGameDate,
      weather: style.weather,
      editionLabel: `第 ${issueNo} 期 · ${deltaResult.hadPreviousWatermark ? '增量快报' : '创刊号'}`
    },
    deltaMeta: {
      newLogCount: deltaResult.logs.length,
      newestLogId: deltaResult.newestLogId,
      fromWatermark: deltaResult.hadPreviousWatermark
    },
    leadStory: Object.assign({}, leadStory, { imgId: leadImgId }),
    featureStories,
    quotes: analysis.quotes,
    obituaries: analysis.obituaries,
    classifieds: DEFAULT_CLASSIFIEDS.slice(),
    stats: analysis.stats
  };
}

export function renderStandaloneNewspaperHtml(issue, mediaMap = {}) {
  const m = issue.masthead || {};
  const lead = issue.leadStory || {};
  const features = Array.isArray(issue.featureStories) ? issue.featureStories : [];
  const quotes = Array.isArray(issue.quotes) ? issue.quotes : [];
  const obits = Array.isArray(issue.obituaries) ? issue.obituaries : [];
  const ads = Array.isArray(issue.classifieds) ? issue.classifieds : [];
  const st = issue.stats || {};

  const leadImg = lead.imgId && mediaMap[lead.imgId] ? mediaMap[lead.imgId] : '';
  const toneColors = {
    parchment: { bg: '#ede3cb', ink: '#1e1914', accent: '#6d1f1f', border: '#3a2e22' },
    cream: { bg: '#f2ecdc', ink: '#1c1d1f', accent: '#1d3c52', border: '#2e343a' },
    aged: { bg: '#e6d8b8', ink: '#221810', accent: '#7c2418', border: '#453220' },
    newsprint: { bg: '#e8e8e6', ink: '#141416', accent: '#991b1b', border: '#26262a' }
  };
  const pal = toneColors[(NEWSPAPER_STYLES[issue.styleKey] || NEWSPAPER_STYLES.arkham).paperTone] || toneColors.parchment;

  const featureHtml = features.map(f => {
    const img = f.avatar && mediaMap[f.avatar] ? `<img class="thumb" src="${mediaMap[f.avatar]}" alt="" />` : '';
    return `
      <article class="story">
        <div class="kicker">${escHtml(f.kicker || '📰 现场速递')}</div>
        <h3>${escHtml(f.headline || '')}</h3>
        ${img}
        <p>${escHtml(f.body || '').replace(/\n/g, '<br>')}</p>
      </article>
    `;
  }).join('');

  const obitHtml = obits.length ? `
    <section class="obit-box">
      <div class="box-title">🕯 突发急报 / 伤亡与精神异变栏</div>
      ${obits.map(o => `<div class="obit-item"><b>${escHtml(o.title)}</b><div>${escHtml(o.text)}</div></div>`).join('')}
    </section>
  ` : '';

  const quoteHtml = quotes.length ? `
    <section class="side-box">
      <div class="box-title">🎙 本期街头名言墙</div>
      ${quotes.map(q => `<blockquote>“${escHtml(q.text)}”<cite>—— ${escHtml(q.speaker)}</cite></blockquote>`).join('')}
    </section>
  ` : '';

  const awardsHtml = `
    <section class="side-box stats-box">
      <div class="box-title">📊 本期跑团风向标</div>
      <div class="stat-grid">
        <div><span>收录事件</span><b>${st.totalLogs || 0}</b></div>
        <div><span>掷骰次数</span><b>${st.diceCount || 0}</b></div>
        <div><span>🌟 大成功</span><b>${st.critCount || 0}</b></div>
        <div><span>💥 大失败</span><b>${st.fumbleCount || 0}</b></div>
        <div><span>🌀 掉 SAN</span><b>${st.sanLossTotal || 0}</b></div>
        <div><span>👤 NPC 登场</span><b>${st.npcMentions || 0}</b></div>
      </div>
      ${st.mvpCrit ? `<div class="award-line">🏆 本期幸运之星：<b>${escHtml(st.mvpCrit.name)}</b>（${st.mvpCrit.count} 次大成功）</div>` : ''}
      ${st.mvpFumble ? `<div class="award-line">💀 本期厄运之王：<b>${escHtml(st.mvpFumble.name)}</b>（${st.mvpFumble.count} 次大失败）</div>` : ''}
    </section>
  `;

  const adsHtml = ads.length ? `
    <section class="side-box ads-box">
      <div class="box-title">📌 分类广告与城中启事</div>
      ${ads.map(a => `<div class="ad-item">${escHtml(a)}</div>`).join('')}
    </section>
  ` : '';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(m.title || '阿卡姆日报')} · ${escHtml(m.editionLabel || '')}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 24px 12px;
      background: #231e19;
      color: ${pal.ink};
      font-family: "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif;
    }
    .print-bar {
      max-width: 980px; margin: 0 auto 14px; display: flex; justify-content: flex-end; gap: 10px;
    }
    .print-bar button {
      background: #3b2e1d; color: #f7e6bf; border: 1px solid #c8a24b; padding: 7px 14px;
      border-radius: 6px; cursor: pointer; font-family: "Microsoft YaHei", sans-serif; font-size: 13px;
    }
    .sheet {
      max-width: 980px; margin: 0 auto;
      background: radial-gradient(circle at 20% 20%, rgba(255,255,255,0.28), transparent 60%),
                  radial-gradient(circle at 80% 85%, rgba(120,90,45,0.14), transparent 55%),
                  ${pal.bg};
      border: 2px solid ${pal.border};
      box-shadow: 0 18px 50px rgba(0,0,0,0.55);
      padding: 26px 30px 30px;
    }
    .masthead {
      text-align: center;
      border-bottom: 4px double ${pal.border};
      padding-bottom: 12px;
      margin-bottom: 14px;
    }
    .masthead-top {
      display: flex; justify-content: space-between; font-size: 12px;
      border-bottom: 1px solid ${pal.border}; padding-bottom: 5px; margin-bottom: 10px;
      font-family: "Microsoft YaHei", sans-serif;
    }
    .masthead h1 {
      margin: 0; font-size: clamp(32px, 5vw, 54px); letter-spacing: 8px; font-weight: 900;
    }
    .masthead .sub { font-size: 13px; letter-spacing: 2px; margin-top: 4px; opacity: 0.85; }
    .masthead .motto { font-style: italic; font-size: 12px; margin-top: 6px; opacity: 0.78; }
    .meta-strip {
      display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px;
      border-top: 1px solid ${pal.border}; border-bottom: 2px solid ${pal.border};
      padding: 6px 2px; margin-bottom: 18px; font-size: 12px;
      font-family: "Microsoft YaHei", sans-serif;
    }
    .main-grid {
      display: grid; grid-template-columns: 2.1fr 1fr; gap: 22px;
    }
    @media (max-width: 760px) { .main-grid { grid-template-columns: 1fr; } }
    .lead {
      border-bottom: 2px solid ${pal.border}; padding-bottom: 16px; margin-bottom: 16px;
    }
    .kicker {
      font-size: 12px; font-weight: 700; color: ${pal.accent};
      letter-spacing: 1px; margin-bottom: 4px; font-family: "Microsoft YaHei", sans-serif;
    }
    .lead h2 {
      margin: 0 0 10px; font-size: clamp(24px, 3.2vw, 34px); line-height: 1.25;
    }
    .lead-photo {
      float: right; width: 170px; max-height: 190px; object-fit: cover;
      margin: 4px 0 10px 14px; border: 2px solid ${pal.border};
      filter: sepia(0.55) contrast(1.08);
    }
    .lead p {
      margin: 0; font-size: 15px; line-height: 1.85; text-align: justify;
      column-count: 2; column-gap: 20px;
    }
    @media (max-width: 600px) { .lead p { column-count: 1; } }
    .features {
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px;
    }
    @media (max-width: 600px) { .features { grid-template-columns: 1fr; } }
    .story {
      border-top: 1px solid ${pal.border}; padding-top: 10px;
    }
    .story h3 { margin: 0 0 6px; font-size: 18px; line-height: 1.3; }
    .story p { margin: 0; font-size: 13.5px; line-height: 1.75; text-align: justify; }
    .thumb {
      float: left; width: 54px; height: 54px; object-fit: cover; margin: 2px 10px 4px 0;
      border: 1px solid ${pal.border}; filter: sepia(0.55);
    }
    .sidebar { border-left: 1px solid ${pal.border}; padding-left: 18px; display: flex; flex-direction: column; gap: 14px; }
    @media (max-width: 760px) { .sidebar { border-left: none; padding-left: 0; border-top: 2px solid ${pal.border}; padding-top: 14px; } }
    .side-box { border: 1px solid ${pal.border}; padding: 11px 12px; background: rgba(255,255,255,0.18); }
    .obit-box { border: 4px double #1a1410; padding: 11px 12px; background: rgba(26, 20, 16, 0.08); }
    .box-title {
      font-weight: 800; font-size: 13px; border-bottom: 1px solid ${pal.border};
      padding-bottom: 5px; margin-bottom: 8px; font-family: "Microsoft YaHei", sans-serif;
    }
    .obit-item { font-size: 12.5px; line-height: 1.6; margin-bottom: 7px; }
    blockquote {
      margin: 0 0 9px; padding: 6px 8px; border-left: 3px solid ${pal.accent};
      font-size: 13px; line-height: 1.6; background: rgba(0,0,0,0.04);
    }
    blockquote cite { display: block; text-align: right; font-size: 11.5px; opacity: 0.78; margin-top: 3px; }
    .stat-grid {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; text-align: center;
      font-family: "Microsoft YaHei", sans-serif; margin-bottom: 8px;
    }
    .stat-grid div { border: 1px dashed ${pal.border}; padding: 5px 2px; }
    .stat-grid span { display: block; font-size: 10.5px; opacity: 0.78; }
    .stat-grid b { font-size: 16px; color: ${pal.accent}; }
    .award-line { font-size: 12px; margin-top: 4px; font-family: "Microsoft YaHei", sans-serif; }
    .ad-item { font-size: 12px; line-height: 1.6; border-bottom: 1px dotted ${pal.border}; padding: 5px 0; }
    .ad-item:last-child { border-bottom: none; }
    .footer-note {
      margin-top: 20px; border-top: 2px solid ${pal.border}; padding-top: 8px;
      display: flex; justify-content: space-between; font-size: 11.5px; opacity: 0.75;
      font-family: "Microsoft YaHei", sans-serif;
    }
    @media print {
      body { background: #fff; padding: 0; }
      .print-bar { display: none; }
      .sheet { box-shadow: none; max-width: none; }
    }
  </style>
</head>
<body>
  <div class="print-bar">
    <button onclick="window.print()">🖨 打印 / 另存为 PDF</button>
  </div>
  <div class="sheet">
    <header class="masthead">
      <div class="masthead-top">
        <span>${escHtml(m.editionLabel || '')}</span>
        <span>团本：${escHtml(issue.roomTitle || '')}</span>
        <span>${escHtml(m.price || '')}</span>
      </div>
      <h1>${escHtml(m.title || '阿卡姆日报')}</h1>
      <div class="sub">${escHtml(m.subTitle || '')}</div>
      <div class="motto">${escHtml(m.motto || '')}</div>
    </header>
    <div class="meta-strip">
      <span>📅 ${escHtml(m.dateLine || '')}</span>
      <span>☁ ${escHtml(m.weather || '')}</span>
    </div>
    <div class="main-grid">
      <div>
        <section class="lead">
          <div class="kicker">${escHtml(lead.kicker || '头版头条')}</div>
          <h2>${escHtml(lead.headline || '')}</h2>
          ${leadImg ? `<img class="lead-photo" src="${leadImg}" alt="" />` : ''}
          <p>${escHtml(lead.body || '').replace(/\n/g, '<br>')}</p>
        </section>
        <div class="features">${featureHtml}</div>
      </div>
      <aside class="sidebar">
        ${obitHtml}
        ${awardsHtml}
        ${quoteHtml}
        ${adsHtml}
      </aside>
    </div>
    <footer class="footer-note">
      <span>由「跑团助手 (LAN-coc-tool)」× COC-GAZETTE 自动排版生成</span>
      <span>本期汇总 ${st.totalLogs || 0} 条实录</span>
    </footer>
  </div>
</body>
</html>`;
}
