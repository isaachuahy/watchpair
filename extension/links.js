function isLuna(value) {
  return /^https:\/\/(www\.)?watchluna\.com\//i.test(value);
}

function isYouTube(value) {
  return /^https:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be|(?:www\.)?youtube-nocookie\.com)\//i.test(value);
}

function automatic(value) {
  return isLuna(value) || isYouTube(value);
}

// Block local names, IP literals and nonstandard ports before asking the viewer to open a link.
function videoURL(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\x00-\x20\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^(?:[a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname) ||
        /\.(?:invalid|localhost|local|internal|lan|home|onion|arpa)$/.test(url.hostname)) return;
    return url;
  } catch { return; }
}

function titleLink(value) {
  const url = videoURL(value);
  if (!url) return '';
  const path = url.pathname.replace(/\/$/, '');
  if (isLuna(url.href)) {
    if (!/^\/(movies\/[a-z0-9_-]+-\d+|tv\/[a-z0-9_-]+-\d+\/season-\d+-episode-\d+)$/i.test(path)) return '';
    return 'https://watchluna.com' + path;
  }
  if (isYouTube(url.href)) {
    const id = url.hostname === 'youtu.be' ? path.slice(1) : path === '/watch' ?
      url.searchParams.get('v') : path.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1];
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v=' + id : '';
  }
  if (/^\/\/|%(?:2f|5c|00|0d|0a)/i.test(url.pathname)) return '';
  return url.origin + url.pathname;
}

// Automatic following outside built-in sites requires an explicit, narrow numbered series.
function episodeRoute(value) {
  if (!value || automatic(value) || value !== titleLink(value)) return '';
  const path = new URL(value).pathname;
  if (!/^\/(?:[\w-]+\/)*(?:episode|lesson|part|video)[-_]?\d{1,6}\/?$/i.test(path)) return '';
  return value.replace(/\d+\/?$/, '');
}

function canFollow(previous, next, route) {
  if (!next || next !== titleLink(next)) return false;
  if (automatic(next)) return !previous || new URL(previous).origin === new URL(next).origin;
  return !!route && route === episodeRoute(previous) && route === episodeRoute(next);
}
