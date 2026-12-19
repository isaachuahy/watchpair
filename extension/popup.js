const $ = id => document.getElementById(id);
let timer, tab, previousOptions, current, copyTimer, noticeTimer;
let requestNumber = 0;
let actionPending = false;
let notice = '';
let ticket, popupPort, linkPage = false;
let membersKey = '';
let pendingDecision = null;
const form = document.querySelector('form');

function feedback(text, duration = 4000) {
  clearTimeout(noticeTimer);
  notice = text;
  $('error').textContent = text;
  if (text && duration) noticeTimer = setTimeout(() => feedback(''), duration);
}

function showHelp(open) {
  $('guide').hidden = !open;
  $('app').hidden = open;
  $('help').setAttribute('aria-expanded', String(open));
  $('help').setAttribute('aria-label', open ? 'Close help' : 'How to use WatchPair');
  document.body.toggleAttribute('data-compact', open || !!current?.paired);
  if (!open) $('help').focus();
}

$('help').onclick = () => showHelp($('guide').hidden);
$('done').onclick = () => showHelp(false);
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('guide').hidden) {
    event.preventDefault();
    showHelp(false);
  }
});
const canMove = s => s.paired && s.host && s.stage !== 'connecting' && s.stage !== 'reconnecting' &&
  titleLink(tab.url) && (s.tabId !== tab.id || !s.url && !automatic(tab.url));

function destination(value, label) {
  $('destination').hidden = !value;
  $('linkLabel').textContent = label;
  if ($('link').textContent !== (value || '')) $('link').textContent = value || '';
}

function clock(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const parts = [Math.floor(seconds / 60) % 60, Math.floor(seconds % 60)];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(t => String(t).padStart(2, '0')).join(':');
}

function screen(title, detail, visible = []) {
  if ($('title').textContent !== title) $('title').textContent = title;
  if ($('detail').textContent !== detail) $('detail').textContent = detail;
  $('nameField').hidden = !(visible.includes('setup') || visible.includes('invitation') && !$('joinLink').hidden);
  for (const id of ['setup', 'waiting', 'invitation', 'review', 'paired', 'leave']) $(id).hidden = !visible.includes(id);
}

function option(text, action) {
  const button = document.createElement('button');
  button.textContent = text;
  if ($('options').childElementCount) button.className = 'secondary';
  button.onclick = action;
  $('options').append(button);
}

function options(state) {
  const focus = state.tabId && (state.url ? state.tabId !== tab.id : state.host);
  const origins = state.origins || [];
  const key = JSON.stringify([state.needsAccess,focus, state.url, origins, state.stage, state.pending, state.source, state.away, state.tabId]);
  if (key === previousOptions) return;
  previousOptions = key;
  $('options').replaceChildren();
  if (!state.paired) {
    if (state.stage === 'waiting' && state.tabId !== tab.id) option('Choose video', () => request('focus'));
    return;
  }
  if (canMove(state)) option('Host this tab instead', () => request('useTab', {tabId:tab.id, url:titleLink(tab.url)}));
  if (state.away) {
    option('Return to party video', () => request('return', {url:state.url}));
    return;
  }
  if (state.pending) {
    if (titleLink(tab.url) === state.url) option('Use this tab', () => request('accept', {tabId:tab.id, url:state.url}));
    option(state.tabId ? 'Open in party tab' : 'Open video in new tab', () => request('accept', {url:state.url}));
    if (episodeRoute(state.url)) option('Open and follow this series', () => request('accept', {url:state.url, follow:true}));
    return;
  }
  if (focus) option(state.url ? 'Go to video' : 'Choose video', () => request('focus'));
  function allow(origin) {
    option('Allow ' + new URL(origin).hostname, async () => {
      try {
        if (await chrome.permissions.request({origins:[origin]})) {
          await request('scan', {grant:origin});
        }
        else feedback('Access declined. Choose another player or try again.');
      } catch { feedback('Reopen WatchPair on the video tab to grant access.'); }
    });
  }
  if (origins.length) allow(origins[0]);
  if (origins.length > 1) option('Other embedded sites', event => {
    event.target.remove();
    origins.slice(1).forEach(allow);
  });
}

function render(s) {
  if (current?.stage !== s.stage) {
    feedback('');
    if ($('guide').hidden && current) window.scrollTo(0, 0);
  }
  current = s;
  document.body.toggleAttribute('data-compact', !$('guide').hidden || !!s.paired);
  options(s);
  renderParty(s);
  if (s.stage === 'waiting' && $('expiry').parentNode !== $('waiting')) $('waiting').append($('manualLink'), $('expiry'), $('fallback'));
  if (!s.host || !s.code || s.stage === 'review') {
    $('code').value = $('manualLink').value = '';
    $('manualLink').hidden = true;
    $('fallback').open = false;
  }
  if (s.stage !== 'review') {
    pendingDecision = null;
    $('number').textContent = '';
    $('approve').onclick = $('decline').onclick = null;
  }
  const page = titleLink(tab.url);
  if (s.pending) destination(s.url, 'Your partner shared this page');
  else if (canMove(s)) destination(page, 'Switching tabs will share this link');
  else if (s.stage === 'idle' && page && !automatic(page)) destination(page, 'Hosting shares this link');
  else if (s.away) destination(s.url, 'Party video');
  else destination('', '');
  const error = notice || s.error || s.notice || '';
  if ($('error').textContent !== error) $('error').textContent = error;
  const leaveLabel = s.paired ? s.group && s.host ? 'End party' : 'Leave party' : 'Cancel';
  if ($('leave').textContent !== leaveLabel) $('leave').textContent = leaveLabel;
  if (s.stage === 'idle') {
    clearInterval(timer);
    if (linkPage) {
      $('error').textContent = '';
      return inviteScreen('Party ended', s.error || 'You can close this invite now.');
    }
    screen('Watch together', '', ['setup']);
  } else if (s.stage === 'waiting') {
    screen(s.groupInvite ? 'Invite your guests' : 'Invite your guest', s.groupInvite ?
      'Share one link privately. Compare and approve each guest’s number separately.' :
      'Share privately with someone who has WatchPair. Reopen this popup to approve them.', ['waiting','leave']);
  } else if (s.stage === 'review') {
    screen(s.host ? (s.requestName ? 'Approve ' + s.requestName + '?' : 'Approve this guest?') : 'Waiting for approval',
      s.host ? 'Compare these digits in a call or private chat. Approve only if they match.' :
        'Compare these digits with your host in private. Cancel if they don’t match.',
      s.host ? ['review'] : ['review','leave']);
    const digits = s.number.slice(0,3) + ' ' + s.number.slice(3);
    if ($('number').textContent !== digits) $('number').textContent = digits;
    if (s.host && s.requests > 1) $('detail').textContent += ' ' + s.requests + ' requests pending.';
    $('decision').hidden = !s.host;
    if (s.host && s.requestId !== pendingDecision) {
      const next = !!pendingDecision;
      pendingDecision = s.requestId;
      for (const action of ['approve','decline']) {
        const button = $(action);
        button.disabled = next;
        if (next) setTimeout(() => {
          if (pendingDecision === s.requestId) button.disabled = false;
        }, 800);
        button.onclick = () => {
          $('approve').disabled = $('decline').disabled = true;
          request(action,{requestId:s.requestId});
        };
      }
    }
  } else if (s.stage === 'connecting') {
    screen('Connecting…', 'Keep WatchPair open to compare your numbers.', ['leave']);
  } else if (s.stage === 'reconnecting') {
    screen('Reconnecting…', 'Keep the video tab open. WatchPair will retry for up to two minutes.', ['leave']);
  } else if (s.pending) {
    screen('Review the video link', episodeRoute(s.url) ? 'Open just this video, or allow numbered episodes in this series for this party.' : 'Check the address before opening this video.', ['leave']);
  } else if (s.needsAccess) {
    screen('Open the video tab', 'Click WatchPair there to allow temporary access.', ['leave']);
  } else if (s.away) {
    screen('You left the video', 'Return to the host’s video to resume syncing.', ['leave']);
  } else if (s.mismatch) {
    screen('Video lengths differ', 'Wait for both players to load. If the lengths still differ, choose the same source.', ['leave']);
  } else if (s.stage === 'restoring') {
    screen(s.ad ? 'Waiting for the ad' : 'Restoring playback…', s.ad ? 'Sync will resume after the ad finishes.' : 'If the player reloaded, press play to load it. Both videos will pause at the last shared position.', ['leave']);
  } else if (s.stage === 'connected' && s.video && (s.group || Number.isFinite(s.video.otherTime))) {
    const v = s.video;
    const me = s.members?.find(m=>m.id===s.memberId);
    let detail = s.group ? (s.host ? 'Everyone can play or pause. You control seeking and speed.' :
      'Everyone can play or pause. The host controls seeking and speed.') :
      'You both control playback.';
    if (v.note === 'buffering') detail = 'Press play when both videos are ready.';
    if (s.waiting) {
      const waiting = s.members.filter(m=>s.blockers.includes(m.label)).map(m=>memberName(m,s.members));
      detail = 'Waiting for ' + (waiting.length > 2 ? waiting.length + ' guests' : waiting.join(' and ')) + '. Press play when everyone is ready.';
    }
    if (v.blocked || v.note === 'blocked') detail = 'Chrome blocked playback. Press play on the video page.';
    screen(s.waiting ? 'Waiting for everyone' : v.paused ? 'Paused together' : 'Watching together', detail, ['paired','leave']);
    $('times').hidden = !s.group && !Number.isFinite(v.otherTime);
    $('groupTime').hidden = !s.group;
    $('remote').hidden = $('remoteLabel').hidden = !!s.group;
    $('localLabel').hidden = !!s.group;
    const partner = s.members.find(m=>m.id!==s.memberId);
    $('localName').textContent = me?.name ? memberName(me,s.members) + ' (you)' : 'You';
    $('remoteName').textContent = partner?.name ? memberName(partner,s.members) : 'Your partner';
    $('role').textContent = me ? (me.name ? me.name + ' · ' : '') + me.label : s.host ? 'Host' : 'Guest';
    $('elapsed').textContent = clock(v.time) + ' / ' + clock(v.duration);
    $('back').hidden = $('forward').hidden = !!s.group && !s.host;
    $('toggle').disabled = !!(s.waiting && !v.blocked);
    $('toggle').setAttribute('aria-label', v.paused ? 'Play' : 'Pause');
    $('toggle').title = (v.paused ? 'Play' : 'Pause') + (s.group ? ' for everyone' : ' for both');
    $('mine').textContent = clock(v.time);
    $('theirs').textContent = clock(v.otherTime);
    $('local').max = $('remote').max = v.duration;
    $('local').value = v.time;
    $('remote').value = v.otherTime ?? 0;
  } else {
    const visible = ['leave'];
    if (!s.url) {
      if (s.host) screen(s.paired ? 'Choose what to watch' : 'Invite your partner',
        'Choose a video in the party tab. It will open for your partner.', visible);
      else screen('Waiting for the host', s.tabId ? 'The next video will open in the party tab.' : 'When the host chooses a title, it will open in a new tab.', visible);
    } else if (s.ad) {
      screen('Waiting for the ad', 'Sync will start when the video is ready.', visible);
    } else if (!s.video) {
      screen('Load the video', s.origins?.length ?
        'Open WatchPair on the video tab. For embedded players, allow only the site hosting the video.' :
        'Press play to load a video you can seek through. Live streams aren’t supported.', visible);
    } else {
      screen(s.group ? 'Waiting for the host' : 'Waiting for both players', 'Playback will sync when the players are ready.', visible);
    }
  }
  if (s.host && s.code && s.stage !== 'review') {
    const code = s.code.match(/.{4}/g).join('-');
    if ($('code').value !== code) {
      $('code').value = code;
      clearTimeout(copyTimer);
      copyTimer = null;
      $('copy').textContent = 'Copy code';
      $('copyLink').textContent = 'Copy invite link';
    }
    const seconds = Math.max(0, Math.ceil((s.expires-Date.now())/1000));
    $('expiry').toggleAttribute('data-soon',seconds<60);
    $('expiry').textContent = 'Expires in ' + Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0');
  }
}

function renderParty(s) {
  $('groupChoice').hidden = s.stage !== 'waiting';
  $('groupOpt').checked = !!s.groupInvite;
  const visible = s.paired && s.stage !== 'review';
  $('partyDetails').hidden = !visible;
  if (!visible) {
    $('partyDetails').open = false;
    $('renamePanel').hidden = true;
    return;
  }
  $('hostSettings').hidden = !s.host;
  const count = s.count || 2;
  $('partySummary').textContent = (s.host ? 'People and settings' : 'People') + ' (' + count + ')';
  $('waitAll').checked = s.wait !== false;
  const more = $('inviteMore');
  if (!copyTimer || !s.code) more.textContent = s.renewing ? 'Creating invite…' :
    count >= 8 ? 'Party full' : s.code ? 'Copy invite link' : 'Invite more';
  more.disabled = !!s.renewing || count >= 8;
  $('lockInvite').hidden = !s.code || !!s.locked;
  $('liveInvite').hidden = !s.code;
  if (s.host && s.code && $('expiry').parentNode !== $('liveInvite')) {
    $('liveInvite').append($('manualLink'),$('expiry'),$('fallback'));
  }
  const key = JSON.stringify([s.members, s.memberId, s.host]);
  if (key !== membersKey) {
    membersKey = key;
    const list = $('members');
    list.replaceChildren();
    for (const member of s.members || []) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      const name = document.createElement('bdi');
      name.textContent = member.name || member.label;
      label.append(name);
      const me = member.id === s.memberId;
      if (member.name || me) {
        const role = document.createElement('small');
        role.textContent = [member.name ? member.label : '',me ? 'you' : ''].filter(Boolean).join(' · ');
        label.append(role);
      }
      const state = document.createElement('span');
      state.textContent = member.state;
      state.className = 'condition';
      item.append(label,state);

      if (me) {
        const edit = document.createElement('button');
        edit.className = 'quiet editName';
        edit.textContent = 'Edit name';
        edit.onclick = () => {
          $('renamePanel').hidden = false;
          $('newName').value = current.name || '';
          $('newName').focus();
          $('newName').select();
        };
        item.append(edit);
      } else if (s.host && member.id !== 'host') {
        const remove = document.createElement('button');
        remove.className = 'quiet';
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', 'Remove ' + memberName(member,s.members));
        remove.onclick = () => request('remove', {memberId:member.id});
        item.append(remove);
      }
      list.append(item);
    }
  }
}
// The popup and invite tab share extension storage. Keep other viewers' names in memory.
const nameKey = 'displayName';
function loadName() {
  try {
    $('name').value = cleanName(localStorage.getItem(nameKey));
  } catch {
    $('nameHint').textContent = 'Optional · this party only';
  }
}

function rememberName(name) {
  $('name').value = name;
  try {
    if (name) localStorage.setItem(nameKey,name);
    else localStorage.removeItem(nameKey);
  } catch {
    feedback(name ? 'Couldn’t save your name in this browser.' : 'Couldn’t clear your saved name.');
  }
}

window.addEventListener('storage', event => {
  if ((event.key === nameKey || event.key === null) && !$('name').matches(':focus') &&
      $('name').value === cleanName(event.oldValue)) loadName();
});

function readName(field) {
  const name = cleanName(field.value);
  if (!name && field.value.trim()) {
    feedback('Use a name other than You, Host or Guest.',0);
    field.focus();
    return null;
  }
  return name;
}

$('cancelName').onclick = () => { $('renamePanel').hidden = true; feedback(''); };
$('newName').onkeydown = event => {
  if (event.key === 'Enter') $('saveName').click();
  if (event.key === 'Escape') $('cancelName').click();
};
$('saveName').onclick = () => {
  const name = readName($('newName'));
  if (name === null) return;
  $('renamePanel').hidden = true;
  feedback('');
  request('rename',{memberId:current.memberId,name});
};

$('groupOpt').onchange = event => request('group', {value:event.target.checked});
$('waitAll').onchange = event => request('wait', {value:event.target.checked});
$('inviteMore').onclick = () => current?.code ? copyInvite(true) : request('group');
$('lockInvite').onclick = () => request('lock');

async function request(action, fields = {}) {
  const monitor = action === 'status';
  if (actionPending) return;
  if (!monitor) actionPending = true;
  const sequence = ++requestNumber;
  try {
    const state = await chrome.runtime.sendMessage({to:'party', action, ...fields});
    if (sequence !== requestNumber) return;
    if (!state) throw Error();
    if (state.stage === 'busy') return inviteScreen('Already in a party', 'Leave your current party in WatchPair before opening this link again.');
    if (state.name === fields.name && (action === 'start' ||
        action === 'rename' && state.memberId === fields.memberId)) rememberName(state.name);
    if (action === 'start') {
      clearInterval(timer);
      timer = setInterval(() => request('status'), 500);
    }
    render(state);
    if (state.controlError) feedback('The player changed. Try again when the video is ready.');
  } catch {
    feedback('Reopen WatchPair to reconnect.', 0);
  } finally {
    if (!monitor) actionPending = false;
  }
}

for (const command of ['back','forward','toggle']) {
  $(command).onclick = () => {
    if (!current?.controls) return;
    const name = command === 'toggle' ? current.video.paused ? 'play' : 'pause' : command;
    request('control', {command:name, controls:current.controls});
  };
}

function cleaned(value) {
  const link = parseInvite(value.trim());
  if (link) return link.expires > Date.now() ? link.code : '';
  return value.toUpperCase().replace(/[-\s]/g, '');
}
const validCode = value => INVITE_PATTERN.test(value);

function resetInput() {
  $('input').value = '';
  $('input').removeAttribute('aria-invalid');
  form.removeAttribute('data-ready');
}

$('input').oninput = () => {
  const input = $('input');
  const code = cleaned(input.value);
  form.toggleAttribute('data-ready', validCode(code));
  if (validCode(code)) input.value = code.match(/.{4}/g).join('-');
  input.removeAttribute('aria-invalid');
  feedback('');
};

$('create').onclick = () => {
  const name = readName($('name'));
  if (name === null) return;
  const page = titleLink(tab.url) || (automatic(tab.url) ? new URL(tab.url).origin + '/' : '');
  resetInput();
  request('start', page ? {tabId:tab.id, page, name} : {name});
};
form.onsubmit = event => {
  event.preventDefault();
  const code = cleaned($('input').value);
  if (!validCode(code)) {
    feedback(!$('input').value.trim() ? 'Paste your invite link or code.' :
      parseInvite($('input').value.trim()) ? 'Invite expired. Ask the host for a new link.' :
      $('input').value.includes('://') ? 'Use the full WatchPair invite link.' :
      code.length === 20 ? 'Check the code. It can’t contain I, O, 0 or 1.' :
      'Paste the full 20-character party code.', 0);
    $('input').setAttribute('aria-invalid','true');
    $('input').focus();
    $('input').select();
    return;
  }
  const name = readName($('name'));
  if (name === null) return;
  resetInput();
  request('start', {code,name});
};
$('code').onclick = () => $('code').select();
async function copyInvite(asLink) {
  if (!current?.code || current.expires <= Date.now()) return request('status');
  const code = current.code;
  const value = asLink ? inviteLink(code, current.expires) : $('code').value;
  const button = asLink ? (current.paired ? $('inviteMore') : $('copyLink')) : $('copy');
  const reset = () => {
    copyTimer = null;
    if (current.code) $('inviteMore').textContent = 'Copy invite link';
    $('copyLink').textContent = 'Copy invite link';
    $('copy').textContent = 'Copy code';
  };
  try {
    await navigator.clipboard.writeText(value);
    if (current.code !== code) return;
    feedback('');
    $('manualLink').hidden = true;
    reset();
    button.textContent = asLink ? 'Link copied' : 'Code copied';
    if (asLink && current.paired) feedback('Invite link copied.');
    clearTimeout(copyTimer);
    copyTimer = setTimeout(reset, 2200);
  } catch {
    if (current.code !== code) return;
    const field = asLink ? $('manualLink') : $('code');
    field.hidden = false;
    field.value = value;
    field.select();
    feedback('Copy the selected invite with your keyboard.');
  }
}
$('copyLink').onclick = () => copyInvite(true);
$('copy').onclick = () => copyInvite(false);
$('leave').onclick = () => {
  resetInput();
  request('stop');
};

function inviteScreen(title, detail, joinable = false) {
  clearInterval(timer);
  if (!joinable) ticket = null;
  $('joinLink').hidden = !joinable;
  screen(title, detail, ['invitation']);
}

function expired() {
  inviteScreen('Invite expired', 'Ask your host for a new WatchPair link.');
}

$('dismiss').onclick = async () => {
  const self = await chrome.tabs.getCurrent();
  if (self) await chrome.tabs.remove(self.id);
};
$('joinLink').onclick = () => {
  if (!ticket || ticket.expires <= Date.now()) return expired();
  const name = readName($('name'));
  if (name === null) return;
  const {code} = ticket;
  ticket = null;
  clearInterval(timer);
  $('joinLink').disabled = true;
  request('start', {code, name, fromLink:true});
};

async function init() {
  loadName();
  [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  const response = await chrome.runtime.sendMessage({to:'worker', action:'prepare'});
  if (!response?.ready) throw Error();
  popupPort = chrome.runtime.connect({name:response.invite ? 'invite' : 'popup'});
  if (response.invite) {
    linkPage = true;
    window.opener = null;
    document.documentElement.classList.add('invite-page');
    document.title = 'WatchPair invitation';
    ticket = response.invite;
    if (ticket.invalid) return inviteScreen('Incomplete invite', 'Open the original link or ask your host for the party code.');
    if (ticket.expires <= Date.now()) return expired();
    inviteScreen('You’re invited', 'Join only if you trust the sender. Your host may see your IP address.', true);
    timer = setInterval(() => {
      if (ticket && ticket.expires <= Date.now()) expired();
    }, 1000);
    return;
  }
  timer = setInterval(() => request('status'), 500);
  await request('status');
  if (current?.stage === 'idle' && !current.error && response.reason) $('error').textContent = response.reason;
}
init().catch(() => screen('Could not open WatchPair', 'Reload the extension and try again.'));
