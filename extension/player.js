(() => {
  if (globalThis.watchPair) return globalThis.watchPair.scan();

  let session;
  const youtube = /(^|\.)youtube(?:-nocookie)?\.com$/.test(location.hostname);
  const inAd = () => youtube && !!document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting');
  const isLive = () => youtube && !!document.querySelector('#movie_player.ytp-live');

  function available(video) {
    return video?.isConnected && !!video.readyState && !video.error &&
      Number.isFinite(video.duration) && video.duration > 0 && !video.srcObject;
  }

  function score(video) {
    if (!available(video)) return 0;
    const { width, height } = video.getBoundingClientRect();
    if (!width || !height || video.checkVisibility?.() === false) return 0;
    const main = youtube && video.matches('#movie_player video.html5-main-video');
    return (main ? 1e12 : 0) + width * height * (!video.paused ? 8 : video.played.length ? 4 : 1);
  }

  function findPlayer() {
    if (inAd() || isLive()) return;
    const root = youtube ? document.querySelector('#movie_player') : null;
    let best, highest = 0;
    function consider(video) {
      const rank = score(video);
      if (rank > highest) {
        best = video;
        highest = rank;
      }
    }
    // Walk open shadow roots without taking a snapshot of every node in the page.
    function visit(tree) {
      const walker = document.createTreeWalker(tree, NodeFilter.SHOW_ELEMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.localName === 'video') consider(node);
        if (node.shadowRoot) visit(node.shadowRoot);
      }
    }
    if (root) {
      for (const video of root.getElementsByTagName('video')) consider(video);
    } else visit(document);
    return best;
  }

  function inspect() {
    if (inAd()) return {ad:true};
    const video = session?.video || findPlayer();
    return {
      score: video ? score(video) : 0, id: session?.id,
      time: video?.currentTime, rate: video?.playbackRate, duration: video?.duration, paused: video?.paused,
      otherTime: session?.otherTime, note: session?.note,
      buffering: !!session?.buffering, blocked: !!session?.blocked,
      loaded: available(video) && !isLive()
    };
  }

  function scan() {
    const state = inspect();
    const embeds = new Map();
    if (!state.score) {
      for (const frame of document.getElementsByTagName('iframe')) {
        if (!frame.hasAttribute('src')) continue;
        const {width,height} = frame.getBoundingClientRect();
        if (width < 120 || height < 68) continue;
        try {
          const url = new URL(frame.src);
          if (url.protocol === 'https:') embeds.set(url.origin, Math.max(embeds.get(url.origin) || 0, width*height));
        } catch { /* Discard malformed frame URLs. */ }
      }
    }
    return {...state, page:location.origin + location.pathname + (youtube ? location.search : ''),
      embeds:Array.from(embeds, ([site,area])=>({site,area}))};
  }

  function stop() {
    if (!session) return;
    session.events.abort();
    clearInterval(session.timer);
    session = null;
  }

  function start(id, host, resume, group, waiting) {
    stop();
    const video = findPlayer();
    if (!video) return false;
    if (resume) {
      video.pause();
      video.playbackRate = resume.rate;
      video.currentTime = Math.min(video.duration, resume.time);
    }
    const s = session = {video, id, events:new AbortController()};
    let gated = !!waiting;
    s.wait = true;
    const duration = video.duration;
    const pageKey = () => location.pathname + (youtube ? new URLSearchParams(location.search).get('v') : '');
    const initialPage = pageKey();
    const canSync = () => pageKey() === initialPage && !inAd() && !isLive() && available(video) && Math.abs(video.duration - duration) <= 1;
    const now = () => performance.now();
    let latency = 0;
    let revision = 0;
    let leading = host;
    let initialized = host;
    let autoplayUntil = 0;
    let expectedPause = video.paused;
    let expectedRate = video.playbackRate;
    let remoteSeek = resume?.time ?? null;
    let stalledAt = null;

    function send(data) {
      if (session !== s || !canSync()) return;
      chrome.runtime.sendMessage({to:'party', action:'playback', id, data}).catch(() => {
        // The next periodic state update retries after a transient messaging failure.
      });
    }

    function broadcast() {
      send({ type: 'state', revision, time: video.currentTime, paused: video.paused,
        rate: video.playbackRate, moving: video.readyState >= 3 && !video.seeking,
        note: s.note });
    }

    // Both ends can lead. For concurrent edits the host wins a tie at the same revision.
    function change(note = '') {
      if (session !== s || !canSync() || !initialized) return;
      if (group && !host) {
        // Guests request a pause or play. Only the host can publish a group timeline.
        if (expectedPause !== video.paused && !video.seeking && !video.ended) {
          expectedPause = video.paused;
          send({type:'intent', command:video.paused ? 'pause' : 'play'});
        }
        return;
      }
      expectedPause = video.paused;
      expectedRate = video.playbackRate;
      s.note = note;
      leading = true;
      revision++;
      broadcast();
    }

    function hold(note) {
      if (note === 'blocked') s.blocked = true;
      if (!host && (group || !s.wait)) {
        if (note === 'blocked') send({type:'problem', reason:note});
        return;
      }
      video.pause();
      stalledAt = null;
      change(note);
    }

    function apply(data) {
      if (!Number.isSafeInteger(data.revision) || data.revision < revision ||
          (data.revision === revision && leading && host) ||
          typeof data.paused !== 'boolean' || !Number.isFinite(data.time) ||
          data.time < 0 || data.time > duration + 2 ||
          !Number.isFinite(data.rate) || data.rate < 0.0625 || data.rate > 16) return;
      const fresh = !initialized || data.revision !== revision || leading;
      if (!initialized && youtube) autoplayUntil = now() + 3000;
      initialized = true;
      revision = data.revision;
      leading = false;
      s.note = ['blocked', 'buffering'].includes(data.note) ? data.note : '';
      s.otherTime = data.time;
      const advance = !data.paused && data.moving ? latency * data.rate : 0;
      const target = Math.min(duration, data.time + advance);
      expectedPause = data.paused;
      expectedRate = data.rate;
      if (data.paused && !video.paused) video.pause();
      if (video.playbackRate !== data.rate) video.playbackRate = data.rate;
      const tolerance = data.paused ? 0.0001 : fresh ? 0.035 : 0.12;
      if ((fresh || (!video.seeking && stalledAt === null)) &&
          Math.abs(video.currentTime - target) > tolerance) {
        remoteSeek = target;
        video.currentTime = target;
      }
      if (!data.paused && video.paused && !s.blocked) {
        video.play().catch(error => {
          if (session === s && !expectedPause && video.paused && error.name !== 'AbortError') hold('blocked');
        });
      }
    }

    function connectPlayer() {
      expectedPause = video.paused;
      expectedRate = video.playbackRate;
      const listen = (type, fn) => video.addEventListener(type, fn, { signal: s.events.signal });
      // A newly loaded YouTube tab can restart autoplay after receiving the host's pause.
      for (const type of ['pointerdown', 'keydown']) {
        document.addEventListener(type, () => { autoplayUntil = 0; }, {capture:true, signal:s.events.signal});
      }
      for (const type of ['play', 'pause', 'ratechange']) {
        listen(type, () => {
          if (type === 'play' && !video.paused) {
            s.blocked = false;
            if (host && gated) {
              video.pause();
              change();
              return;
            }
          }
          if (expectedPause && !video.paused && now() < autoplayUntil && canSync()) {
            video.pause();
            return;
          }
          if (video.paused !== expectedPause || video.playbackRate !== expectedRate) change();
        });
      }
      // A paused streaming player may wait for a new segment before firing seeked.
      listen('seeking', () => {
        if (remoteSeek !== null && Math.abs(video.currentTime - remoteSeek) < 0.25) return;
        remoteSeek = null;
        change();
      });
      listen('seeked', () => {
        const echo = remoteSeek !== null && Math.abs(video.currentTime - remoteSeek) < 0.25;
        remoteSeek = null;
        if (!echo) change();
      });
      listen('waiting', () => { stalledAt ??= now(); });
      listen('playing', () => { stalledAt = null; s.buffering = false; s.blocked = false; });
      listen('canplay', () => { stalledAt = null; s.buffering = false; });
      listen('emptied', () => stop());
      send({ type: 'ping', sent: now(), time: video.currentTime });
    }

    s.receive = data => {
      if (!canSync()) return;
      if (data.type === 'state') apply(data);
      if (data.type === 'ping' && Number.isFinite(data.sent)) {
        if (Number.isFinite(data.time)) s.otherTime = data.time;
        send({ type: 'pong', sent: data.sent });
      }
      if (data.type === 'pong' && Number.isFinite(data.sent)) {
        const sample = (now() - data.sent) / 2000;
        if (sample >= 0 && sample < 1) latency = latency ? latency * 0.7 + sample * 0.3 : sample;
      }
    }

    s.policy = (holdForGuests, wait) => {
      gated = host && holdForGuests;
      s.wait = wait;
      if (gated && canSync() && !video.paused) {
        video.pause();
        change();
      }
    };
    s.control = command => {
      if (!initialized || !canSync()) return null;
      if (group && !host && command !== 'play' && command !== 'pause') return null;
      if (gated && command === 'play') return null;
      autoplayUntil = 0;
      if (command === 'pause') video.pause();
      else if (command === 'play') {
        video.play().catch(error => {
          if (session === s && video.paused && error.name !== 'AbortError') hold('blocked');
        });
      } else if (command === 'back' || command === 'forward') {
        const step = command === 'back' ? -10 : 10;
        video.currentTime = Math.max(0, Math.min(duration, video.currentTime + step));
      } else return null;
      return inspect();
    };

    s.snapshot = () => {
      if (!canSync()) return;
      if (leading) broadcast();
      else if (host) change();
    };
    connectPlayer();
    if (host) {
      if (gated && !video.paused) video.pause();
      broadcast();
    }
    s.timer = setInterval(() => {
      if (!canSync()) return stop();
      if (video.paused || video.readyState >= 3) stalledAt = null;
      else stalledAt ??= now();
      if (video.readyState >= 3) s.buffering = false;
      if (!s.buffering && stalledAt !== null && now() - stalledAt > 1200) {
        s.buffering = true;
        hold('buffering');
      }
      send({ type: 'ping', sent: now(), time: video.currentTime });
      if (leading && !video.seeking) broadcast();
    }, 1000);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.url !== chrome.runtime.getURL('badge.js') && sender.url !== undefined) return;
    if (msg.action === 'inspect') return void reply(inspect());
    if (msg.action === 'start') return void reply(start(msg.id, msg.host, msg.resume, msg.group, msg.waiting));
    if (session && msg.id === session.id) {
      if (msg.action === 'snapshot') session.snapshot();
      if (msg.action === 'policy') session.policy(msg.waiting, msg.wait);
      if (msg.action === 'control') return void reply(session.control(msg.command));
      if (msg.action === 'stop') {
        const video = session.video;
        stop();
        if (msg.pause && !inAd()) video.pause();
      }
      if (msg.action === 'playback') session.receive(msg.data);
      reply(true);
    }
  });
  window.addEventListener('pagehide', stop);
  globalThis.watchPair = {scan};
  return scan();
})();
