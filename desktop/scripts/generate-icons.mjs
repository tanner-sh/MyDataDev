import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pngToIco from 'png-to-ico';
import sharp from 'sharp';
import { spawnSync } from 'node:child_process';

const directory = path.dirname(fileURLToPath(import.meta.url));
const desktopDirectory = path.resolve(directory, '..');
const source = path.resolve(desktopDirectory, '..', 'frontend', 'public', 'favicon.svg');
const assets = path.join(desktopDirectory, 'assets');
const iconset = path.join(assets, 'MyDataDev.iconset');

// macOS 菜单栏托盘图标必须是模板图：只用 alpha 通道描形，系统按明暗模式自动着色。
// 不能直接拿带实心圆角底的应用图标做模板图，否则只会显示成一个白色方块。
const trayTemplateSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 10 44 44">
  <ellipse cx="32" cy="20" rx="17" ry="7" fill="none" stroke="#000" stroke-width="4"/>
  <path d="M15 20v12c0 3.9 7.6 7 17 7s17-3.1 17-7V20M15 32v12c0 3.9 7.6 7 17 7s17-3.1 17-7V32" fill="none" stroke="#000" stroke-width="4" stroke-linecap="round"/>
</svg>`);

await mkdir(assets, { recursive: true });
await sharp(source).resize(1024, 1024).png().toFile(path.join(assets, 'icon.png'));
await sharp(trayTemplateSvg, { density: 288 }).resize(16, 16).png().toFile(path.join(assets, 'trayTemplate.png'));
await sharp(trayTemplateSvg, { density: 288 }).resize(32, 32).png().toFile(path.join(assets, 'trayTemplate@2x.png'));

const icoSizes = [16, 24, 32, 48, 64, 128, 256].map(async (size) =>
  await sharp(source).resize(size, size).png().toBuffer()
);
await writeFile(path.join(assets, 'icon.ico'), await pngToIco(await Promise.all(icoSizes)));

if (process.platform === 'darwin') {
  await rm(iconset, { recursive: true, force: true });
  await mkdir(iconset, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    await sharp(source).resize(size, size).png().toFile(path.join(iconset, `icon_${size}x${size}.png`));
    await sharp(source).resize(size * 2, size * 2).png().toFile(path.join(iconset, `icon_${size}x${size}@2x.png`));
  }
  const result = spawnSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(assets, 'icon.icns')], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
  await rm(iconset, { recursive: true, force: true });
}
