// Shared by the source picker and the isolated desktop viewer.
export const platforms = {
  bilibili: { name: 'B站', hosts: ['live.bilibili.com', 'm.live.bilibili.com'] },
  qie: { name: '企鹅体育', hosts: ['www.qie.tv', 'qie.tv', 'm.qie.tv', 'live.qq.com', 'm.live.qq.com'] },
  tencent: { name: '腾讯体育', hosts: ['sports.qq.com', 'sports3.gtimg.com', 'kbs.sports.qq.com', 'sports.v.qq.com', 'v.qq.com', 'match.sports.qq.com'] },
  huya: { name: '虎牙', hosts: ['www.huya.com', 'huya.com', 'm.huya.com'] },
  douyu: { name: '斗鱼', hosts: ['www.douyu.com', 'douyu.com', 'm.douyu.com'] },
  kick: { name: 'Kick', hosts: ['kick.com', 'www.kick.com'] },
  twitch: { name: 'Twitch', hosts: ['www.twitch.tv', 'twitch.tv', 'm.twitch.tv'] },
  youtube: { name: 'YouTube', hosts: ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'youtu.be'] },
  douyin: { name: '抖音', hosts: ['live.douyin.com'] },
  kuaishou: { name: '快手', hosts: ['live.kuaishou.com'] },
};

/** @param {string} input */
export function platformRoom(input) {
  if (typeof input !== 'string' || input.length > 4096) return null;
  input = input.trim();
  let url;
  try { url = new URL(/^\d{1,20}$/.test(input) ? `https://live.bilibili.com/${input}` : input); }
  catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || /\.(m3u8?|flv|mp4|mpd|webm|ogv)$/i.test(url.pathname)) return null;
  const id = Object.keys(platforms).find(key => platforms[key].hosts.includes(url.hostname));
  if (!id) return null;
  url.protocol = 'https:';
  const [first, second] = url.pathname.slice(1).split('/');
  const native = id !== 'bilibili' && id !== 'qie';
  let chat = '';
  if (!native) {
    const number = /^\/(?:h5\/)?(\d{1,20})\/?$/.exec(url.pathname)?.[1];
    if (!number) return null;
    url = new URL(`https://${platforms[id].hosts[0]}/${number}`);
  } else if (id === 'youtube') {
    const video = url.hostname === 'youtu.be' ? first : ['live', 'embed', 'shorts'].includes(first) ? second : url.searchParams.get('v');
    if (video && /^[\w-]{11}$/.test(video)) {
      url = new URL(`https://www.youtube.com/watch?v=${video}`);
      chat = `https://www.youtube.com/live_chat?is_popout=1&v=${video}`;
    }
  } else if (['huya','douyu'].includes(id) && /^\/[\w-]{1,80}\/?$/.test(url.pathname) && !['directory','g','category','topic','search'].includes(first)) {
    url = new URL(`https://www.${id}.com/${first}`);
  } else if (/^\/[\w-]+\/?$/.test(url.pathname) && !['directory', 'videos', 'browse', 'search', 'downloads', 'settings'].includes(first)) {
    if (id === 'twitch') chat = `https://www.twitch.tv/popout/${first}/chat?popout=`;
    if (id === 'kick') chat = `https://kick.com/popout/${first}/chat`;
  }
  const embeddedChat = (['huya', 'douyu'].includes(id) && /^\/[\w-]{1,80}$/.test(url.pathname) && !['directory','g','category','topic','search'].includes(first)) || (['twitch', 'kick', 'youtube'].includes(id) && !!chat);
  return { id, name: platforms[id].name, url: url.href, chat: chat || url.href, native, embeddedChat };
}
