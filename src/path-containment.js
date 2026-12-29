import path from 'node:path';

export function isPathInside(root, target, platform = process.platform) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const canonical = value => {
    let normalized = paths.normalize(value);
    if (platform === 'win32') {
      if (/^\\\\\?\\UNC\\/i.test(normalized)) normalized = '\\\\' + normalized.slice(8);
      else normalized = normalized.replace(/^\\\\\?\\/, '');
      normalized = normalized.toLowerCase();
    }
    return normalized.replace(/[\\/]+$/, '');
  };
  const base = canonical(root);
  const candidate = canonical(target);
  const separator = platform === 'win32' ? '\\' : '/';
  return candidate === base || candidate.startsWith(base + separator);
}
