importScripts('links.js', 'invite.js');

// Keep the secret out of the extension page URL. Only the navigating tab can
// redeem this short-lived handoff, even if another popup opens at the same time.
const incoming = new Map();

function routeInvite(tabId, url) {
  if (!url || (url !== INVITE_PAGE && !url.startsWith(INVITE_PAGE + '#')) || incoming.has(tabId)) return;
  const entry = parseInvite(url) || {invalid:true};
  incoming.set(tabId, entry);
  const clear = () => { if (incoming.get(tabId) === entry) incoming.delete(tabId); };
  setTimeout(clear, 30000);
  chrome.tabs.update(tabId, {url:chrome.runtime.getURL('popup.html')}).catch(clear);
}

chrome.tabs.onCreated.addListener(tab => routeInvite(tab.id, tab.pendingUrl || tab.url));
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (change.url || change.status === 'loading') routeInvite(id, tab.pendingUrl || change.url || tab.url);
});
chrome.tabs.onRemoved.addListener(id => incoming.delete(id));

// Serialize opening a popup with cleanup triggered by the preceding popup closing.
function connectionPage(open) {
  return navigator.locks.request('connection-page', async () => {
    const contexts = await chrome.runtime.getContexts({});
    const running = contexts.some(c => c.contextType === 'OFFSCREEN_DOCUMENT');
    if (open && !running) {
      await chrome.offscreen.createDocument({
        url:'party.html', reasons:['WEB_RTC'],
        justification:'Keep viewers connected while they choose and load a video.'
      });
    } else if (!open && running && !contexts.some(c => c.documentUrl === chrome.runtime.getURL('popup.html'))) {
      // A viewer may have started a party since cleanup was scheduled.
      if (await chrome.runtime.sendMessage({to:'party',action:'idle'})) await chrome.offscreen.closeDocument();
    }
  });
}

function deliver(target, data) {
  return chrome.tabs.sendMessage(target.tabId, data, {documentId:target.documentId});
}

async function scan(tabId, page) {
  // Chrome limits injection to frames covered by activeTab or a specific site grant.
  const results = await chrome.scripting.executeScript({target:{tabId, allFrames:true}, files:['player.js']});
  const top = results.find(entry => entry.frameId === 0);
  if (!top || titleLink(top.result?.page) !== page) return {};
  const origins = new Map();
  let player;
  let ad = false;
  for (const {result, documentId} of results) {
    if (result?.ad) ad = true;
    if (result?.score && (!player || result.score > player.score)) {
      const {page:ignored, embeds, ...state} = result;
      player = {...state, tabId, documentId};
    }
    for (const {site, area} of result?.embeds || []) {
      const url = videoURL(site);
      if (!url || url.origin === new URL(page).origin || url.hostname === 'challenges.cloudflare.com') continue;
      const origin = url.origin + '/*';
      if (!await chrome.permissions.contains({origins:[origin]})) {
        origins.set(origin, Math.max(area, origins.get(origin) || 0));
      }
    }
  }
  return {player:ad ? null : player, ad, origins: player || ad ? [] : [...origins].sort((a,b) => b[1]-a[1]).map(([site]) => site)};
}

async function handle(msg, sender) {
  switch (msg.action) {
    case 'prepare': {
      const tabId = sender.tab?.id;
      const invite = incoming.get(tabId);
      incoming.delete(tabId);
      await connectionPage(true);
      const title = await chrome.action.getTitle({});
      return {ready:true, invite, reason:title === 'WatchPair' ? '' : title};
    }
    case 'idle':
      return connectionPage(false);
    case 'badge': {
      const text = msg.text;
      await chrome.action.setTitle({title:msg.reason || 'WatchPair'});
      await chrome.action.setBadgeBackgroundColor({color:text === '!' ? '#A22D3E' : '#166353'});
      await chrome.action.setBadgeText({text});
      return true;
    }
    case 'open': {
      const url = msg.url ? titleLink(msg.url) : 'https://watchluna.com/';
      if (!url || msg.url && msg.url !== url) throw Error('Invalid video link.');
      return (await chrome.tabs.create({url, active:msg.active})).id;
    }
    case 'navigate': {
      const url = titleLink(msg.url);
      if (!url || url !== msg.url) throw Error('Invalid video link.');
      const tab = await chrome.tabs.get(msg.tabId);
      const current = tab.url;
      if (titleLink(current) === url) return true;
      // Do not redirect a tab the guest has since repurposed for another site.
      if (!msg.confirmed && (titleLink(current) !== msg.previous || !canFollow(msg.previous, url, msg.route))) return false;
      await chrome.tabs.update(msg.tabId, {url});
      return true;
    }
    case 'release':
      if (msg.origins.length) await chrome.permissions.remove({origins:msg.origins});
      return true;
    case 'focus': {
      const tab = await chrome.tabs.update(msg.tabId, {active:true});
      await chrome.windows.update(tab.windowId, {focused:true});
      return true;
    }
    case 'poll': {
      const tab = await chrome.tabs.get(msg.tabId).catch(() => null);
      if (!tab) return {closed:true};
      if (!msg.host && !msg.url) return {url:''};
      if (!tab.url) return {needsAccess:true};
      const current = tab.url;
      const url = titleLink(current);
      if (url !== msg.url) {
        if (!msg.host || tab.status === 'loading') return {url, loading:tab.status === 'loading'};
        if (url && !automatic(url)) {
          // Browsing a profile or search page must not send its path to the guest.
          if (new URL(url).origin !== msg.source || !msg.series || episodeRoute(url) !== msg.series) return {url:''};
          const result = await scan(msg.tabId, url);
          if (!result.player) return {url:'', origins:result.origins};
        }
        return {url};
      }
      if (!url) return {url:''};
      if (msg.target) {
        const player = await deliver(msg.target, {action:'inspect'}).catch(() => null);
        if (player?.ad) return {url, ad:true};
        if (player?.loaded && player.id) return {url, player:{...player, ...msg.target}};
      }
      return {url, ...await scan(msg.tabId, url)};
    }
    case 'deliver':
      return deliver(msg.target, msg.data);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.to !== 'worker') return;
  const trusted = msg.action === 'prepare' ? 'popup.html' : 'party.html';
  if (sender.url !== chrome.runtime.getURL(trusted)) return;
  handle(msg, sender).then(reply, e => reply({error:e.message}));
  return true;
});
