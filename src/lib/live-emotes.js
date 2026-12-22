export function platformEmoteImage(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return '';
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return '';
    const bilibili = url.hostname.endsWith('.hdslb.com') && url.pathname.startsWith('/bfs/');
    const otherCdn = ['qiecdn.com', 'qie.tv', 'gtimg.com'].some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
    if (!bilibili && !otherCdn) return '';
    url.protocol = 'https:';
    return url.href;
  } catch { return ''; }
}

export function normalizeMessageEmotes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 32).flatMap(item => {
    const url = platformEmoteImage(item?.url);
    return url && typeof item?.text === 'string' && item.text.trim() && item.text.length <= 120 ? [{ text: item.text, url }] : [];
  });
}

export function splitEmoteText(text, raw) {
  const emotes = normalizeMessageEmotes(raw);
  const parts = [];
  let offset = 0;
  while (offset < text.length) {
    let match;
    for (const emote of emotes) {
      const index = text.indexOf(emote.text, offset);
      if (index >= 0 && (!match || index < match.index || (index === match.index && emote.text.length > match.emote.text.length))) match = { index, emote };
    }
    if (!match) { parts.push({ text: text.slice(offset), url: '' }); break; }
    if (match.index > offset) parts.push({ text: text.slice(offset, match.index), url: '' });
    parts.push(match.emote);
    offset = match.index + match.emote.text.length;
  }
  return parts;
}
