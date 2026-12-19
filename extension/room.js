const GUEST_LIMIT = 7;
const RECONNECT_MS = 120000;

let peerLibrary;
function loadPeerJS() {
  peerLibrary ??= new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = 'vendor/peerjs.min.js';
    script.onload = () => resolve();
    script.onerror = () => {
      peerLibrary = null;
      reject(new Error('Could not load PeerJS.'));
    };
    document.head.append(script);
  });
  return peerLibrary;
}

/** One verified data channel per guest. On a guest, the sole member is the host. */
class Room {
  constructor(host, changed, receive, end) {
    this.host = host;
    this.changed = changed;
    this.receive = receive;
    this.end = end;
    this.members = new Map();
    this.pending = new Map();
    this.peers = new Set();
    this.sequence = 0;
    this.groupInvite = false;
    this.closed = false;
    this.renewing = false;
    this.displayName = '';
    this.self = host ? 'host' : null;
  }

  get requests() {
    return Array.from(this.pending.values()).filter(m => m.auth?.verified);
  }

  get locked() {
    return !this.invite || Date.now() >= this.invite.expires;
  }

  /** Rotate only the invitation endpoint. Admitted members keep their original reconnect address. */
  async open(code) {
    if (this.closed || this.renewing) return;
    this.renewing = true;
    const secret = code || invite();
    const [remote] = await Promise.all([address(secret), loadPeerJS()]);
    if (this.closed) return;
    const id = this.host ? remote : 'guest-' + invite();
    const peer = new Peer(id, {debug:0});
    this.peers.add(peer);
    const entry = {peer, code:secret, created:Date.now(), expires:Date.now()+INVITE_LIFETIME, remote};
    this.opening = entry;
    peer.on('open', () => {
      if (this.closed || this.opening !== entry) return;
      this.opening = null;
      this.renewing = false;
      this.invite = entry;
      if (this.host) this.changed('ready');
      else this.dial(entry);
    });
    peer.on('connection', link => {
      if (!this.host || this.closed) return this.refuse(link,'locked');
      const existing = this.members.get(link.peer);
      if (existing) {
        if (existing.entry !== entry || existing.link) return this.refuse(link,'locked');
        return this.attach(existing,link);
      }
      if (this.pending.has(link.peer)) return this.refuse(link,'locked');
      if (this.members.size >= GUEST_LIMIT) return this.refuse(link,'full');
      if (this.locked || this.invite !== entry) return this.refuse(link,'locked');
      if (this.members.size + this.pending.size >= (this.groupInvite ? GUEST_LIMIT : 1)) {
        return this.refuse(link,'busy');
      }
      const member = {entry, remote:link.peer};
      this.pending.set(link.peer,member);
      this.attach(member,link);
    });
    peer.on('error', err => {
      if (this.closed || !this.peers.has(peer)) return;
      if (this.opening === entry) return this.openFailed(entry);
      if (!this.host && err.type === 'peer-unavailable') {
        if (!this.upstream?.key) return this.end('Invite expired or unavailable. Ask the host for a new one.');
        this.lost(this.upstream);
      }
    });
  }

  openFailed(entry) {
    this.renewing = false;
    this.opening = null;
    this.peers.delete(entry.peer);
    entry.peer.destroy();
    if (this.members.size) this.changed('inviteFailed');
    else this.end('Could not reach the pairing service. Check your connection and try again.');
  }

  dial(entry) {
    const m = this.upstream ||= {entry, remote:entry.remote, id:'host', label:'Host'};
    if (!m.key) this.pending.set(m.remote,m);
    this.attach(m,entry.peer.connect(entry.remote, {reliable:true, serialization:'json'}));
  }

  refuse(link, reason) {
    const close = () => {
      link.send({type:reason});
      setTimeout(() => link.close(),350);
    };
    if (link.open) close();
    else link.on('open',close);
  }

  attach(m, link) {
    m.link = link;
    m.lastSeen = Date.now();
    const auth = m.auth = {nonce:randomToken()};
    const current = () => !this.closed && m.link === link;
    const broken = () => { if (current()) this.lost(m); };
    link.on('open', () => {
      if (current()) link.send({type:'challenge',nonce:auth.nonce});
    });
    // Web Crypto is asynchronous. Preserve order independently on each connection.
    let chain = Promise.resolve();
    let queued = 0;
    link.on('data', data => {
      if (++queued > 64) return broken();
      chain = chain.then(async () => {
        if (!current() || !data || typeof data.type !== 'string') return;
        if (m.auth) return this.authenticate(m, data, current);
        m.lastSeen = Date.now();
        if (data.type === 'leave' || data.type === 'removed' && !this.host) {
          return this.depart(m, data.type);
        }
        if (data.type !== 'heartbeat') await this.receive(m,data);
      }).catch(broken).finally(() => queued--);
    });
    link.on('close',broken);
    link.on('error',broken);
  }

  async authenticate(m, data, current) {
    const a = m.auth;
    if (!m.key && this.locked) return this.expire();
    if (!this.host) {
      const rejection = {
        full:'Party full. All eight places are taken.',
        locked:'This party is locked. Ask the host for a new invite.',
        busy:'The host is reviewing another request. Try again shortly.',
        expired:'Invite expired. Ask the host for a new link.',
        declined:'The host declined this request.'
      };
      if (Object.hasOwn(rejection,data.type)) return this.end(rejection[data.type]);
    }
    if (data.type === 'challenge' && !a.proof && !a.verified && !a.awaitName) {
      if (typeof data.nonce !== 'string') throw Error('Invalid challenge');
      const proof = await makeProof(m.link.peerConnection,this.host,m.key || m.entry.code,a.nonce,data.nonce);
      if (!current()) return;
      a.proof = proof;
      m.link.send({type:'proof', value:proof.proof, profiles:true});
      return;
    }
    if (data.type === 'proof' && a.proof && !a.verified) {
      if (!await a.proof.verify(data.value)) throw Error('Invalid proof');
      if (!current()) return;
      if (!m.key && this.locked) return this.expire();
      a.number = a.proof.number;
      a.proof = null;
      // Only disclose a guest name to a host that proved possession of the invite.
      // Original 3.0 clients omit the optional profiles flag.
      if (data.profiles === true && !m.key) {
        if (this.host) {
          a.awaitName = true;
          return;
        }
        m.link.send({type:'profile', name:this.displayName});
      }
      a.verified = true;
      if (!m.key) this.changed('review');
      else if (this.host) this.admit(m);
      return;
    }
    if (this.host && a.awaitName && data.type === 'profile') {
      a.awaitName = false;
      m.name = cleanName(data.name);
      a.verified = true;
      this.changed('review');
      return;
    }
    if (!this.host && a.verified && data.type === 'admitted') return this.admit(m,data);
    throw Error('Unexpected pairing message');
  }

  decide(requestId, approve) {
    const m = this.requests[0];
    if (!this.host || !m || m.auth.nonce !== requestId) return;
    if (this.locked) return this.expire();
    if (approve) return this.admit(m);
    this.reject(m,'declined');
    if (!this.groupInvite && !this.members.size) this.end('Request declined. Start a new party to issue a fresh code.');
    else this.changed('decline');
  }

  admit(m, data) {
    if (this.closed || !m.link?.open || !m.auth?.verified) return;
    const first = !m.key;
    if (first && this.locked) return this.expire();
    if (this.host) {
      if (first && (this.members.size >= GUEST_LIMIT || this.invite !== m.entry)) return this.reject(m,'full');
      if (first) {
        m.key = randomToken();
        m.id = crypto.randomUUID();
        m.label = 'Guest ' + (++this.sequence);
      }
      m.link.send({type:'admitted', id:m.id, key:first ? m.key : undefined});
    } else {
      if (typeof data.id !== 'string' || data.id.length !== 36 ||
          (!first && this.self !== data.id) || (first && !/^[a-f0-9]{64}$/.test(data.key))) throw Error('Invalid admission');
      this.self = data.id;
      if (first) m.key = data.key;
    }
    this.pending.delete(m.remote);
    this.members.set(m.remote,m);
    m.auth = null;
    m.lastSeen = Date.now();
    m.lostAt = null;
    if (first && (!this.groupInvite || this.members.size === GUEST_LIMIT)) this.lock();
    this.changed(first ? 'joined' : 'resumed',m);
  }

  send(m,data) {
    if (this.closed || !m?.key || m.auth || !m.link?.open || this.members.get(m.remote) !== m) return false;
    m.link.send(data);
    m.lastSent = Date.now();
    return true;
  }

  broadcast(data) {
    for (const member of this.members.values()) this.send(member,data);
  }

  reject(m,type) {
    this.pending.delete(m.remote);
    const link = m.link;
    m.link = null;
    if (link?.open) link.send({type});
    setTimeout(()=>link?.close(),350);
  }

  lost(m) {
    const link = m.link;
    m.link = null;
    m.auth = null;
    link?.close();
    if (!m.key) {
      this.pending.delete(m.remote);
      if (!this.host) this.end('Could not verify the party. Check the code and both extension versions.');
      else this.changed('withdrawn');
      return;
    }
    if (!m.lostAt) {
      m.lostAt = Date.now();
      this.changed('lost',m);
    }
    m.retryAt = Date.now()+2000;
  }

  depart(m,reason) {
    if (this.members.get(m.remote) !== m) return;
    if (!this.host) return this.end(reason==='removed' ? 'The host removed you from the party.' : 'The host ended the party.');
    if (reason === 'removed') this.send(m,{type:'removed'});
    this.members.delete(m.remote);
    const old = m.link;
    m.link = null;
    setTimeout(()=>old?.close(),350);
    this.retire(m.entry);
    this.changed('left',m);
  }

  retire(entry) {
    if (this.invite === entry || [...this.members.values()].some(m=>m.entry===entry)) return;
    this.peers.delete(entry.peer);
    setTimeout(()=>entry.peer.destroy(),500);
  }

  lock(reason='locked') {
    const entry = this.invite;
    if (!entry) return;
    this.invite = null;
    entry.code = null;
    for (const m of this.pending.values()) this.reject(m,reason);
    this.retire(entry);
  }

  expire() {
    this.lock('expired');
    if (!this.members.size) this.end('Invite expired. Start a new party for a fresh code.');
    else this.changed('expired');
  }

  tick() {
    const now = Date.now();
    if (this.invite && this.locked) this.expire();
    if (this.closed) return;
    if (this.opening && now-this.opening.created > 25000) this.openFailed(this.opening);
    for (const peer of this.peers) {
      if (peer.disconnected && !peer.destroyed && now >= (peer.nextRetry || 0)) {
        peer.nextRetry = now+5000;
        peer.reconnect();
      }
    }
    for (const m of this.pending.values()) {
      if (!m.auth?.verified && now-m.lastSeen > 25000) this.lost(m);
    }
    for (const m of this.members.values()) {
      if (m.lostAt) {
        if (now-m.lostAt > RECONNECT_MS) this.depart(m,'timeout');
        else if (m.link && now-m.lastSeen > 12000) this.lost(m);
        else if (!this.host && !m.link && m.entry.peer.open && now>=m.retryAt) this.dial(m.entry);
      } else if (now-m.lastSeen > 25000) this.lost(m);
      else if (!m.lastSent || now-m.lastSent >= 5000) this.send(m,{type:'heartbeat'});
    }
  }

  close() {
    this.broadcast({type:'leave'});
    this.closed = true;
    for (const peer of this.peers) setTimeout(()=>peer.destroy(),400);
  }
}
