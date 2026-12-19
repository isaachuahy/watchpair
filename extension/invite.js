// The .invalid name has no public website. Chrome routes it to the installed extension.
const INVITE_PAGE = 'https://watchpair.invalid/join';
const INVITE_PATTERN = /^[A-HJ-NP-Z2-9]{20}$/;

function inviteLink(code, expires) {
  return INVITE_PAGE + '#' + code + '.' + Math.ceil(expires / 1000);
}

function parseInvite(value) {
  if (typeof value !== 'string' || !value.startsWith(INVITE_PAGE + '#')) return null;
  const parts = value.slice(INVITE_PAGE.length + 1).split('.');
  if (parts.length !== 2 || !INVITE_PATTERN.test(parts[0]) || !/^\d{10}$/.test(parts[1])) return null;
  // The URL timestamp is a local hint. The host always enforces its own deadline.
  return {code:parts[0], expires:Number(parts[1]) * 1000};
}
