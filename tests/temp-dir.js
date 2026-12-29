import {mkdtemp as createTempDirectory} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

export function mkdtempPortable(prefix) {
  if (typeof prefix !== 'string' || !prefix || prefix.includes('\\') || prefix.includes('/')) {
    throw new Error('Use a simple portable temporary-directory prefix');
  }
  return createTempDirectory(path.join(tmpdir(), prefix));
}
