let party;
let error = '';
const STATUS_REFRESH_MS = 5000;

async function worker(action, fields = {}) {
  const response = await chrome.runtime.sendMessage({to:'worker', action, ...fields});
  if (response?.error) throw Error(response.error);
  return response;
}

function player(s, action, fields = {}) {
  return worker('deliver', {target:s.target, data:{action, id:s.id, ...fields}});
}

let idleTimer;
function releaseIfIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!party) worker('idle').catch(()=>{});
  }, 1500);
}
releaseIfIdle();

function stop(reason = '') {
  const s = party;
  if (!s) return;
  party = null;
  error = reason;
  clearInterval(s.timer);
  clearTimeout(s.retry);
  if (s.grants.size) worker('release',{origins:[...s.grants]}).catch(()=>{});
  if (s.target) player(s, 'stop').catch(()=>{});
  s.room.close();
  worker('badge',{text:reason ? '!' : '', reason});
  releaseIfIdle();
}

function showBadge(s) {
  if (party !== s) return;
  const text = s.room.requests.length || s.pending ? '?' :
    s.stage === 'connecting' || s.stage === 'reconnecting' || s.stage === 'restoring' ? '…' :
    s.stage === 'waiting' ? '1' : s.stage === 'connected' ? String(s.members.length || 2) : '▶';
  if (text === s.badge) return;
  s.badge = text;
  worker('badge',{text});
}

function stage(s, value) {
  s.stage = value;
  showBadge(s);
}

function status() {
  if (!party) return {stage:'idle',error};
  const s = party;
  const room = s.room;
  const requests = room.requests;
  const request = requests[0];
  const stage = request ? 'review' : s.stage;
  return {
    host:s.host, stage, paired:s.paired, tabId:s.tabId, url:s.url, source:s.source,
    video:s.video, origins:s.origins, pending:!!s.pending, ad:s.ad, away:s.away,
    needsAccess:s.needsAccess, mismatch:s.mismatch,
    controls:stage === 'connected' && s.target && !s.away && !s.pending ? s.id : null,
    code:s.host && !room.locked ? room.invite.code : '', expires:room.invite?.expires,
    name:room.displayName, requestName:s.host ? request?.name : '',
    number:request?.auth.number, requestId:s.host ? request?.auth.nonce : undefined,
    requests:requests.length, count:s.host ? room.members.size+1 : s.members.length,
    group:s.group, wait:s.wait, waiting:s.waiting, blockers:s.blockers,
    members:s.members, memberId:room.self, groupInvite:room.groupInvite, locked:room.locked,
    renewing:room.renewing, notice:Date.now()<s.noticeUntil ? s.notice : ''
  };
}

function notice(s,text) {
  s.notice = text;
  s.noticeUntil = Date.now()+5000;
}

function detach(s,pause=true) {
  clearTimeout(s.retry);
  s.retries = 0;
  s.reported = null;
  if (s.target) player(s,'stop',{pause}).catch(()=>{});
  s.target = null;
  s.id = crypto.randomUUID();
  s.remoteDuration = null;
  s.mismatch = false;
  s.policy = null;
  s.video = null;
}

function send(s,m,data) {
  return party === s && s.room.send(m,{...data,round:s.round});
}

function tellHost(s,data) {
  return send(s,s.room.upstream,data);
}

function share(s,m) {
  if (m.lostAt || !s.round) return;
  m.shared = s.round;
  m.rosterAt = 0;
  send(s,m,{type:'title',url:s.url || '',group:s.group,wait:s.wait});
}

function resetMember(m) {
  m.shared = null;
  m.attached = false;
  m.state = 'loading';
}

// Only changes of title, playback authority, or the host's player reset all timelines.
function beginRound(s,pause=false) {
  detach(s,pause);
  s.round = crypto.randomUUID();
  s.waiting = false;
  s.blockers = [];
  for (const m of s.room.members.values()) resetMember(m);
  stage(s,'loading');
}

function select(s,url,pause) {
  s.url = url;
  s.checkpoint = null;
  s.pending = false;
  s.origins = [];
  s.ad = false;
  s.needsAccess = false;
  s.away = false;
  if (s.host) beginRound(s,pause);
  else detach(s,pause);
  stage(s,'loading');
}

function localState(s) {
  if (s.stage === 'reconnecting') return 'reconnecting';
  if (s.mismatch) return 'mismatch';
  if (!s.video || !s.target || s.needsAccess || s.away) return 'loading';
  if (s.video.blocked) return 'blocked';
  if (s.video.buffering) return 'buffering';
  return s.video.paused ? 'paused' : 'watching';
}

const states = ['watching','paused','buffering','blocked','loading','mismatch','reconnecting'];

function policy(s) {
  if (!s.target) return;
  const key = [s.id,s.waiting,s.wait].join('/');
  if (s.policy === key) return;
  s.policy = key;
  player(s,'policy',{waiting:s.waiting,wait:s.wait}).catch(()=>{ if(s.policy===key)s.policy=null; });
}

function roster(s) {
  if (!s.host || party !== s) return;
  const members = [{id:'host',label:'Host',name:s.room.displayName,state:localState(s)}];
  const blockers = [];
  for (const m of s.room.members.values()) {
    const state = m.lostAt ? 'reconnecting' : m.state;
    members.push({id:m.id,label:m.label,name:m.name || '',state});
    if (!m.attached || !['watching','paused'].includes(state)) blockers.push(m.label);
  }
  s.members = members;
  s.blockers = s.wait ? blockers : [];
  s.waiting = s.blockers.length > 0;
  policy(s);
  const data = {type:'roster',members,wait:s.wait,blockers:s.blockers};
  const key = JSON.stringify(data);
  const changed = key !== s.roster;
  s.roster = key;
  const now = Date.now();
  for (const m of s.room.members.values()) {
    if (!changed && now - m.rosterAt < STATUS_REFRESH_MS) continue;
    m.rosterAt = send(s,m,data) ? now : 0;
  }
  showBadge(s);
}

function changed(s,event,m) {
  if (party !== s) return;
  const count = s.room.members.size;
  if (event === 'ready' && !count) stage(s,'waiting');
  if (event === 'inviteFailed') notice(s,'Could not create an invite. Please try again.');
  if (event === 'expired') notice(s,'Invite expired. Existing viewers stay connected.');
  if (event === 'decline') notice(s,'Request declined.');
  if (event === 'left' && !count) {
    if (!s.room.groupInvite || s.room.locked) return stop('Your partner left the party.');
    detach(s,false);
    s.paired = false;
    s.group = false;
    s.checkpoint = null;
    stage(s,'waiting');
  }
  if (event === 'joined' || event === 'resumed') {
    s.paired = true;
    if (s.host) {
      resetMember(m);
      if ((count === 1 && event === 'joined') || s.group !== (count > 1)) {
        s.group = count > 1;
        beginRound(s,s.wait && s.group);
      }
    } else {
      s.awaitTitle = true;
      if (event === 'resumed') tellHost(s,{type:'rename',name:s.room.displayName});
      stage(s,'loading');
    }
  }
  if (s.host && event === 'left' && count===1 && s.group) {
    s.group = false;
    beginRound(s);
  }
  if (event === 'lost') {
    if (s.host) {
      resetMember(m);
      if (!s.group && s.wait) {
        detach(s);
        stage(s,'reconnecting');
      }
    } else {
      detach(s);
      s.awaitTitle = true;
      stage(s,'reconnecting');
    }
  }
  if (event === 'resumed' && s.host && !s.group && !s.target) {
    s.restorePosition = true;
    stage(s,'restoring');
  }
  if (s.host) roster(s);
  showBadge(s);
  if (s.paired && (event==='joined' || event==='resumed' || event==='left')) poll(s);
}

async function openTitle(s, confirmed = false) {
  const {url, id} = s;
  s.pending = false;
  // Rapid changes may arrive while Chrome is still creating the first guest tab.
  const previous = s.navigation;
  const task = (async () => {
    if (previous) await previous;
    if (s !== party || id !== s.id) return;
    if (!s.tabId) {
      s.tabId = await worker('open', {url, active:true});
    } else {
      const opened = await worker('navigate', {tabId:s.tabId, url, previous:s.opened, confirmed, route:s.approvedRoute});
      if (!opened) {
        if (s.id === id) s.pending = true;
        return;
      }
    }
    s.opened = url;
  })();
  s.navigation = task;
  try {
    await task;
  } finally {
    if (s.navigation === task) s.navigation = null;
  }
}

async function follow(s,data) {
  const url = titleLink(data.url);
  if (url !== data.url || typeof data.round !== 'string' || data.round.length !== 36) {
    return stop('Invalid shared video link.');
  }
  const changed = url !== (s.url || '');
  if (changed) select(s,url,true);
  else if (s.round !== data.round) detach(s,false);
  s.round = data.round;
  s.awaitTitle = false;
  s.group = data.group === true;
  s.wait = data.wait !== false;
  s.waiting = false;
  if (changed && url) {
    if (!canFollow(s.opened,url,s.approvedRoute)) s.pending = true;
    else await openTitle(s);
  }
  stage(s,'loading');
  poll(s);
}

function missing(s) {
  if (!s.target) return;
  if (s.host) {
    s.restorePosition = true;
    beginRound(s,true);
  } else {
    detach(s);
    tellHost(s,{type:'missing'});
  }
  stage(s,'restoring');
}

function report(s) {
  if (s.host) return roster(s);
  const state = localState(s);
  if (s.reported === state && Date.now() - s.reportedAt < STATUS_REFRESH_MS) return;
  if (tellHost(s,{type:'report',state})) {
    s.reported = state;
    s.reportedAt = Date.now();
  }
}

async function startPlayer(s) {
  const {tabId,documentId,time,rate,duration} = s.video;
  const id = s.id;
  s.target = {tabId,documentId};
  const resume = s.host && s.restorePosition ? s.checkpoint : null;
  const ok = await player(s,'start',{host:s.host,group:s.group,waiting:s.waiting,resume});
  if (party !== s || id !== s.id) return;
  if (!ok) return missing(s);
  s.restorePosition = false;
  if (s.host) {
    s.checkpoint ??= {time,rate,duration};
    stage(s,'connected');
  } else {
    tellHost(s,{type:'attached',duration});
  }
  policy(s);
}

async function poll(s) {
  if (party !== s || !s.paired || s.busy || !s.tabId || s.pending || s.navigation || s.awaitTitle) return;
  clearTimeout(s.retry);
  const id = s.id;
  s.busy = true;
  try {
    const result = await worker('poll',{host:s.host,source:s.source,series:s.series,tabId:s.tabId,url:s.url || '',target:s.target});
    if (party !== s || id !== s.id) return;
    s.pollErrors = 0;
    if (result.closed) return stop('The party tab was closed.');
    s.needsAccess = !!result.needsAccess;
    if (s.needsAccess) return missing(s);
    if ((s.url || '') !== result.url) {
      if (result.loading) return;
      if (s.host) {
        select(s,result.url,false);
        s.origins = result.origins || [];
      } else {
        s.away = true;
        missing(s);
      }
      return;
    }
    s.away = false;
    s.ad = !!result.ad;
    s.video = result.player;
    s.origins = result.origins || [];
    if (s.target && s.video?.id !== id) return missing(s);
    if (s.host) {
      for (const m of s.room.members.values()) {
        if (m.shared !== s.round) share(s,m);
        if (s.video && !m.attached) send(s,m,{type:'ready',duration:s.video.duration});
      }
    }
    if (!s.video) return;
    if (s.target) {
      const {time,rate,duration} = s.video;
      if (s.host && Number.isFinite(time) && Number.isFinite(rate) && Number.isFinite(duration)) s.checkpoint = {time,rate,duration};
      return;
    }
    if (s.host) {
      if (s.checkpoint && Math.abs(s.video.duration-s.checkpoint.duration)>1) return;
      const ready = [...s.room.members.values()].some(m=>m.attached);
      if (!s.group && !ready) return;
      roster(s);
    } else {
      if (!s.remoteDuration) return;
      s.mismatch = Math.abs(s.remoteDuration-s.video.duration)>1;
      if (s.mismatch) return;
    }
    await startPlayer(s);
  } catch {
    if (party !== s || id !== s.id) return;
    if (s.target) return missing(s);
    if (++s.pollErrors>=5) stop('WatchPair lost access to the video tab. Reopen it and try again.');
  } finally {
    s.busy = false;
    if (party === s && s.paired && s.round && !s.awaitTitle) {
      report(s);
      // Navigation can finish just after the first scan. Bound extra work on slow pages.
      if (s.url && !s.video && !s.away && !s.needsAccess && !s.ad && !s.origins?.length && s.retries < 2) {
        s.retry = setTimeout(()=>poll(s), s.retries++ === 0 ? 100 : 300);
      }
    }
  }
}

async function receive(s,m,data) {
  if (party !== s) return;
  if (s.host && data.type === 'rename') {
    // The verified connection owns this member. Ignore any ID in the payload.
    const name = cleanName(data.name);
    if (name !== m.name) {
      m.name = name;
      roster(s);
    }
    return;
  }
  if (!s.host && data.type === 'title') return follow(s,data);
  if (!s.host && data.type === 'roster') {
    if (!Array.isArray(data.members) || data.members.length>8 || !data.members.every(member=>
      typeof member.id==='string' && /^(Host|Guest [0-9]+)$/.test(member.label) && states.includes(member.state))) return;
    s.members = data.members.map(({id,label,name,state})=>({id,label,name:cleanName(name),state}));
    s.wait = data.wait !== false;
    s.blockers = s.members.filter(member=>member.id!=='host' && data.blockers?.includes(member.label)).map(member=>member.label);
    s.waiting = s.wait && s.blockers.length>0;
    policy(s);
    showBadge(s);
    return;
  }
  if (!s.round || s.round !== data.round) return;
  if (!s.host && data.type === 'ready' && Number.isFinite(data.duration) && data.duration>0) {
    const first = !s.remoteDuration;
    s.remoteDuration = data.duration;
    if (first && s.video && !s.target) poll(s);
    return;
  }
  if (s.host && data.type === 'attached') {
    if (!s.video || !Number.isFinite(data.duration) || Math.abs(s.video.duration-data.duration)>1) return;
    m.attached = true;
    m.state = 'paused';
    roster(s);
    if (!s.target) poll(s);
    else player(s,'snapshot').catch(()=>{});
    return;
  }
  if (s.host && data.type === 'missing') {
    m.attached = false;
    m.state = 'loading';
    roster(s);
    if (!s.group && s.wait) {
      s.restorePosition = true;
      detach(s);
      stage(s,'restoring');
    }
    return;
  }
  if (s.host && data.type === 'report') {
    if (!states.includes(data.state)) return;
    const before = m.state;
    m.state = data.state;
    if (!s.group) s.mismatch = data.state === 'mismatch';
    if (m.state!==before) roster(s);
    return;
  }
  if (data.type !== 'playback' || !data.payload || !s.target) return;
  const payload = data.payload;
  if (s.host && !m.attached) return;
  if (s.host && s.group) {
    if (payload.type === 'ping' && Number.isFinite(payload.sent)) {
      send(s,m,{type:'playback',payload:{type:'pong',sent:payload.sent}});
    } else if (payload.type === 'intent' && ['play','pause'].includes(payload.command)) {
      if (s.waiting && payload.command === 'play') return;
      await player(s,'control',{command:payload.command}).catch(()=>{});
    }
    return;
  }
  if (!['ping','pong','state'].includes(payload.type)) return;
  const id = s.id;
  try {
    await player(s,'playback',{data:payload});
    if (!s.host && payload.type==='state' && id===s.id) stage(s,'connected');
  } catch {
    if (s.id === id) missing(s);
  }
}

function relay(s,payload) {
  if (!s.round || !s.target) return;
  const message = {type:'playback',payload};
  if (!s.host) return tellHost(s,message);
  if (s.group && payload.type !== 'state') return;
  for (const m of s.room.members.values()) {
    if (m.attached && m.shared===s.round) send(s,m,message);
  }
}

async function accept(s, {tabId, url, follow}) {
  if (s !== party || !s.pending || s.host || url !== s.url) return;
  s.approvedRoute = follow ? episodeRoute(url) : '';
  s.pending = false;
  try {
    if (tabId) {
      s.tabId = tabId;
      s.opened = url;
    } else await openTitle(s, true);
    if (party === s) poll(s);
  } catch {
    if (party === s) stop('Could not open this video.');
  }
}

async function start({code,tabId,page,name},inviteDocument) {
  if (party || code && !INVITE_PATTERN.test(code)) return;
  error = '';
  const s = party = {
    host:!code,inviteDocument,paired:false,stage:'connecting',grants:new Set(),id:crypto.randomUUID(),
    group:false,members:[],wait:true,waiting:false,blockers:[],pollErrors:0
  };
  s.room = new Room(s.host,(event,m)=>changed(s,event,m),(m,data)=>receive(s,m,data),reason=>{
    if (party===s) stop(reason);
  });
  s.room.displayName = cleanName(name);
  showBadge(s);
  try {
    if (s.host) {
      s.tabId = tabId || await worker('open',{active:false});
      s.url = titleLink(page);
      s.series = episodeRoute(s.url);
      s.source = page ? new URL(page).origin : 'https://watchluna.com';
    }
    if (party !== s) return;
    s.timer = setInterval(()=>{
      s.room.tick();
      if (party === s) poll(s);
    },1000);
    await s.room.open(code);
  } catch {
    if (party === s) stop('Could not create the party. Please try again.');
  }
}

function manage(s,msg) {
  const room = s.room;
  switch (msg.action) {
    case 'approve':
    case 'decline':
      room.decide(msg.requestId,msg.action==='approve');
      break;
    case 'group':
      if (room.renewing || room.requests.length || room.members.size>=GUEST_LIMIT) return;
      if (!room.members.size) {
        room.groupInvite = msg.value !== false;
        if (!room.groupInvite) {
          for (const m of [...room.pending.values()].slice(1)) room.reject(m,'busy');
        }
      } else if (room.locked) {
        room.groupInvite = true;
        room.open().catch(()=>notice(s,'Could not create an invite.'));
      }
      break;
    case 'lock':
      if (s.paired) room.lock();
      break;
    case 'wait':
      if (typeof msg.value === 'boolean') {
        s.wait = msg.value;
        roster(s);
      }
      break;
    case 'remove': {
      const member = [...room.members.values()].find(m=>m.id===msg.memberId);
      if (member) {
        room.lock();
        room.depart(member,'removed');
      }
      break;
    }
  }
}

// Closing the invite withdraws an outstanding request. An approved party is independent of this tab.
chrome.runtime.onConnect.addListener(port => {
  if (port.sender?.url !== chrome.runtime.getURL('popup.html')) return;
  const documentId = port.sender.documentId;
  port.onDisconnect.addListener(() => {
    if (port.name === 'invite' && documentId && party?.inviteDocument === documentId && !party.paired) stop();
    if (!party) releaseIfIdle();
  });
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.to !== 'party') return;
  if (msg.action === 'idle') return void reply(!party);
  if (msg.action === 'playback') {
    if (party?.paired && sender.tab?.id === party.tabId && party.id === msg.id && sender.documentId === party.target?.documentId) {
      relay(party,msg.data);
    }
    reply(true);
    return;
  }
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  if (party?.host) manage(party,msg);
  if (msg.action === 'rename' && party?.paired && msg.memberId === party.room.self) {
    party.room.displayName = cleanName(msg.name);
    if (party.host) roster(party);
    else tellHost(party,{type:'rename',name:party.room.displayName});
  }
  if (msg.action === 'control') {
    const s = party;
    // A popup can still show the old video while the host is changing titles.
    if (!s?.target || s.id !== msg.controls || s.stage !== 'connected' || s.pending || s.away ||
        !['play','pause','back','forward'].includes(msg.command) ||
        (s.group && !s.host && ['back','forward'].includes(msg.command)) ||
        (s.waiting && msg.command==='play' && !s.video?.blocked)) {
      reply({...status(),controlError:true});
      return;
    }
    player(s, 'control', {command:msg.command}).then(video => {
      if (!video || s !== party || s.id !== msg.controls) return reply({...status(),controlError:true});
      s.video = video;
      reply(status());
    }).catch(() => reply({...status(),controlError:true}));
    return true;
  }
  if (msg.action === 'start') {
    if (msg.fromLink && party) {
      reply({stage:'busy'});
      return;
    }
    start(msg, msg.fromLink ? sender.documentId : undefined);
  }
  if (msg.action === 'accept' && party?.paired) accept(party, msg);
  if (msg.action === 'return' && party?.away && party.url === msg.url && !party.host) {
    const s = party;
    s.away = false;
    openTitle(s, true).catch(() => { if (party === s) s.away = true; });
  }
  if (msg.action === 'useTab' && party?.paired && party.host && msg.tabId && titleLink(msg.url) === msg.url && msg.url) {
    const moved = party.tabId !== msg.tabId;
    party.tabId = msg.tabId;
    party.source = new URL(msg.url).origin;
    party.series = episodeRoute(msg.url);
    select(party, msg.url, moved);
  }
  if (msg.action === 'stop') stop();
  if (msg.action === 'focus' && party?.tabId) worker('focus', {tabId:party.tabId}).catch(() => {});
  if (msg.action === 'scan' && party) {
    if (msg.grant && videoURL(msg.grant)?.origin + '/*' === msg.grant) party.grants.add(msg.grant);
    poll(party);
  }
  reply(status());
});
