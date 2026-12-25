import {
  File,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  type LucideIcon,
} from 'lucide-react';
import { baseName } from './mentionParse';

// prettier-ignore
const CODE_EXT = new Set([
  'dart', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'kt', 'kts', 'java', 'swift', 'go', 'rs', 'py', 'rb', 'php',
  'c', 'h', 'cc', 'cpp', 'hpp', 'm', 'mm', 'cs', 'sh', 'zsh', 'sql', 'css', 'scss', 'html', 'vue', 'svelte', 'gradle',
]);
const DATA_EXT = new Set(['json', 'yaml', 'yml', 'toml', 'xml', 'plist', 'arb', 'lock', 'env']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico']);
const TEXT_EXT = new Set(['md', 'mdx', 'txt', 'rst', 'adoc', 'csv', 'log']);

/** An icon for a path, by its extension (a folder gets a folder). */
export function fileIcon(path: string, dir?: boolean): LucideIcon {
  if (dir) return Folder;
  const ext = baseName(path).split('.').pop()?.toLowerCase() ?? '';
  if (CODE_EXT.has(ext)) return FileCode2;
  if (DATA_EXT.has(ext)) return FileJson;
  if (IMAGE_EXT.has(ext)) return FileImage;
  if (TEXT_EXT.has(ext)) return FileText;
  return File;
}
