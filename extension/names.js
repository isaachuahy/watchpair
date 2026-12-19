// Keep role labels distinct from participant-supplied text, including on small screens.
function cleanName(value) {
  if (typeof value !== 'string' || value.length > 128) return '';
  const text = value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu,' ')
    .replace(/\s+/gu,' ').trim();
  const short = Array.from(text).slice(0,24).join('').trim();
  return /^(?:you|host|guest(?: ?\d+)?)$/i.test(short) ? '' : short;
}

function memberName(member, members) {
  const name = cleanName(member.name);
  if (!name) return member.label;
  const duplicate = members.some(other => other.id !== member.id &&
    cleanName(other.name).toLowerCase() === name.toLowerCase());
  return duplicate ? name + ' (' + member.label + ')' : name;
}
