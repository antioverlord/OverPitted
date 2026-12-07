// Native circular vector flags; preserve the source artwork without rectangular cropping.
import { mkdir, writeFile } from 'node:fs/promises';
const revision = '0f94d537e974943ed747e05f9f2c97b4320f85b4';
const repository = 'HatScripts/circle-flags';
const source = `https://raw.githubusercontent.com/${repository}/${revision}`;
const codes = 'ae ar at au az be bh br ca ch cn de es fi fr gb hu in it jp kr ma mc mx my nl nz pt qa ru sa se sg tr us za'.split(' ');
await mkdir(new URL('../public/flags/', import.meta.url), { recursive: true });
async function save(file, sourcePath) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = attempt === 0 ? `${source}/${sourcePath}`
        : attempt === 1 ? `https://cdn.jsdelivr.net/gh/${repository}@${revision}/${sourcePath}`
        : `https://api.github.com/repos/${repository}/contents/${sourcePath}?ref=${revision}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`${sourcePath}: HTTP ${response.status}`);
      const data = attempt === 2 ? Buffer.from((await response.json()).content, 'base64').toString('utf8') : await response.text();
      if (file.endsWith('.svg') && (!data.includes('<svg') || !/viewBox="0 0 512 512"/.test(data) || /<script|<foreignObject/i.test(data))) throw new Error(`Unexpected circular SVG: ${file}`);
      await writeFile(new URL(`../public/flags/${file}`, import.meta.url), data);
      return;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}
for (let index = 0; index < codes.length; index += 4) {
  await Promise.all(codes.slice(index, index + 4).map(code => save(`${code}.svg`, `flags/${code}.svg`)));
}
await save('LICENSE.txt', 'LICENSE.md');
console.log(`Saved ${codes.length} native circular flags from ${repository} ${revision}`);
