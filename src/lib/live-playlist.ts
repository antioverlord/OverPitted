export type LiveChannel = { name: string; url: string; group?: string };

// The stream proxy rewrites playlist entries to local URLs. Recover the upstream
// URL before selecting a channel, so it is not proxied against the provider twice.
function channelUrl(value: string, baseUrl: string): string | null {
  if (!value || /[\s<>\\]/.test(value)) return null;
  try {
    const raw = value.startsWith("/f1/hls?")
      ? new URL(value, "https://overpitted.invalid").searchParams.get("url")
      : value;
    if (!raw) return null;
    const url = new URL(raw, baseUrl);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch { return null; }
}

// EXTINF attributes can contain commas, including group-title and tvg-name.
function splitInfo(value: string): [string, string] {
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"' && value[i - 1] !== "\\") quoted = !quoted;
    if (value[i] === "," && !quoted) return [value.slice(0, i), value.slice(i + 1).trim()];
  }
  return [value, ""];
}

function attribute(value: string, name: string): string {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"((?:\\\\.|[^"\\\\])*)"|([^\\s,]+))`, "i").exec(value);
  return (match?.[1] ?? match?.[2] ?? "").replace(/\\(["\\])/g, "$1").trim();
}

function fallbackName(url: string): string {
  const parsed = new URL(url);
  const file = parsed.pathname.split("/").filter(Boolean).at(-1);
  if (!file) return parsed.hostname;
  try { return decodeURIComponent(file); } catch { return file; }
}

/**
 * null means this is not a channel list (including ordinary HLS playlists).
 * [] means a channel list was recognized but contains no playable HTTP(S) URLs.
 */
export function parseChannelPlaylist(text: string, baseUrl: string): LiveChannel[] | null {
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/).map(line => line.trim()).filter(Boolean);
  // HLS variants are renditions of the same stream, and media rows are segments.
  // Neither should appear in the IPTV channel selector.
  if (lines.some(line => /^#EXT-X-/i.test(line))) return null;
  const extended = /^#EXTM3U(?:\s|$)/i.test(lines[0] ?? "") || lines.some(line => /^#EXTINF:/i.test(line));
  const entries = lines.filter(line => !line.startsWith("#"));
  if (!extended) {
    // A plain M3U may omit its header. Require URL-like entries throughout to
    // avoid interpreting an HTML response or a provider error as relative URLs.
    const uriLike = /^(?:https?:\/\/|\/|\.{1,2}\/|[^\s<>]+\.(?:m3u8?|mp4|webm|ogv|flv)(?:[?#]|$))/i;
    if (!entries.length || entries.some(line => !uriLike.test(line) || !channelUrl(line, baseUrl))) return null;
  }

  const channels: LiveChannel[] = [];
  const seen = new Set<string>();
  let name = "";
  let group = "";
  for (const line of lines) {
    if (/^#EXTINF:/i.test(line)) {
      const [metadata, title] = splitInfo(line.slice(8));
      name = title || attribute(metadata, "tvg-name");
      group = attribute(metadata, "group-title");
      continue;
    }
    if (/^#EXTGRP:/i.test(line)) {
      group = line.slice(8).trim();
      continue;
    }
    if (line.startsWith("#")) continue;
    const url = channelUrl(line, baseUrl);
    if (url && !seen.has(url)) {
      channels.push({ name: name || fallbackName(url), url, ...(group ? { group } : {}) });
      seen.add(url);
    }
    // Malformed or duplicate entries must not leak their metadata to the next.
    name = "";
    group = "";
  }
  return channels;
}
