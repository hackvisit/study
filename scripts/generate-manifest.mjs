import { readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const projectRoot = process.cwd();
const dataDir = resolve(projectRoot, 'public', 'Data');
const manifestPath = resolve(dataDir, 'manifest.json');

const entries = await readdir(dataDir, { withFileTypes: true });
const files = entries
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name)
  .filter((name) => name !== 'manifest.json')
  .sort((a, b) => a.localeCompare(b, 'en'));

await writeFile(manifestPath, JSON.stringify(files, null, 2) + '\n', 'utf-8');

console.log(`Saved ${files.length} files to ${manifestPath}`);
