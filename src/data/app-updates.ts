export const PROJECT_URL = 'https://github.com/antioverlord/OverPitted';
export const RELEASES_URL = `${PROJECT_URL}/releases`;
const LATEST_RELEASE_API = 'https://api.github.com/repos/antioverlord/OverPitted/releases/latest';

type Version = { core: number[]; prerelease: string[] };
function parseVersion(value: string): Version | undefined {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value);
  if (!match) return;
  const core = match.slice(1, 4).map(Number);
  const prerelease = match[4]?.split('.') ?? [];
  if (!core.every(Number.isSafeInteger) || prerelease.some(part => /^0\d+$/.test(part))) return;
  return { core, prerelease };
}

/** SemVer ordering, including prereleases; metadata does not change precedence. */
export function compareVersions(left: string, right: string): number | undefined {
  const a = parseVersion(left), b = parseVersion(right);
  if (!a || !b) return;
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i] ? 1 : -1;
  }
  if (!a.prerelease.length || !b.prerelease.length) return a.prerelease.length ? -1 : b.prerelease.length ? 1 : 0;
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i], y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return BigInt(x) > BigInt(y) ? 1 : -1;
    if (nx !== ny) return nx ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

export type UpdateResult = { kind: 'unpublished' } | { kind: 'available' | 'current' | 'ahead'; version: string; url: string };

export async function checkLatestRelease(currentVersion: string, signal?: AbortSignal): Promise<UpdateResult> {
  const controller = new AbortController();
  let timedOut = false;
  const cancel = () => controller.abort(signal?.reason);
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 10_000);
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit', cache: 'no-store', signal: controller.signal,
    });
    if (response.status === 404) return { kind: 'unpublished' };
    if (response.status === 403 || response.status === 429) throw new Error('检查更新暂时受限，请稍后重试，或前往发布页查看。');
    if (!response.ok) throw new Error('暂时无法获取版本信息，请稍后重试。');
    const release: unknown = await response.json();
    if (!release || typeof release !== 'object' || !('tag_name' in release)
      || typeof release.tag_name !== 'string' || ('draft' in release && release.draft)
      || ('prerelease' in release && release.prerelease)) throw new Error('发布版本信息不完整，请前往发布页查看。');
    const comparison = compareVersions(release.tag_name, currentVersion);
    if (comparison === undefined) throw new Error('无法识别版本号，请前往发布页查看。');
    return {
      kind: comparison > 0 ? 'available' : comparison < 0 ? 'ahead' : 'current',
      version: release.tag_name.replace(/^v/, ''),
      // Construct the destination from our repository and validated tag, never a response-provided URL.
      url: `${RELEASES_URL}/tag/${encodeURIComponent(release.tag_name)}`,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timedOut) throw new Error('检查更新超时，请检查网络后重试。');
    if (error instanceof TypeError || error instanceof SyntaxError) throw new Error('检查更新失败，请检查网络后重试，或前往发布页查看。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}
