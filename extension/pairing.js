const INVITE_LIFETIME = 10 * 60 * 1000;
const encoder = new TextEncoder();

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function invite() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), n => alphabet[n % 32]).join('');
}

// Use a separate address space so older clients cannot misinterpret a group session.
async function address(code) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode('WatchPair 3 address ' + code));
  return 'wp3-' + hex(bytes.slice(0, 16));
}

// Each proof covers the certificates of this WebRTC connection. A relayed proof from
// a different connection cannot authenticate this channel.
async function channelFingerprints(connection) {
  const local = connection.localDescription?.sdp.match(/^a=fingerprint:sha-256 ([0-9a-f:]+)\r?$/im);
  const remote = connection.sctp?.transport.getRemoteCertificates()[0];
  if (!local || !remote) throw Error('Missing WebRTC certificate');
  const own = local[1].replaceAll(':','').toLowerCase();
  if (own.length !== 64) throw Error('Unexpected fingerprint');
  return [own, hex(await crypto.subtle.digest('SHA-256', remote))];
}

/** Verify possession of a shared secret on this specific data channel before admission. */
async function makeProof(connection, host, secret, nonce, peerNonce) {
  if (!/^[a-f0-9]{64}$/.test(peerNonce)) throw Error('Invalid challenge');
  const fingerprints = await channelFingerprints(connection);
  const challenges = [nonce, peerNonce];
  if (!host) {
    fingerprints.reverse();
    challenges.reverse();
  }
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    {name:'HMAC', hash:'SHA-256'}, false, ['sign','verify']);
  const message = label => encoder.encode(JSON.stringify(['WatchPair 3', label, ...fingerprints, ...challenges]));
  const sign = label => crypto.subtle.sign('HMAC', key, message(label));
  const compare = new DataView(await sign('compare')).getUint32(0) % 1000000;
  return {
    number: String(compare).padStart(6,'0'),
    proof: hex(await sign(host ? 'host' : 'guest')),
    verify(value) {
      if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
      const bytes = Uint8Array.from(value.match(/../g), v => parseInt(v,16));
      return crypto.subtle.verify('HMAC', key, bytes, message(host ? 'guest' : 'host'));
    }
  };
}
