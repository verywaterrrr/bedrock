import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isPathInside} from '../src/path-containment.js';

test('Windows workspace containment handles long-path prefix and drive casing',()=>{
  const root='D:\\a\\bedrock\\library';
  assert.equal(isPathInside(root,'\\\\?\\D:\\A\\BEDROCK\\LIBRARY\\notes\\lecture.md','win32'),true);
  assert.equal(isPathInside(root,'\\\\?\\D:\\a\\bedrock\\library-copy\\secret.md','win32'),false);
  assert.equal(isPathInside(root,'D:\\a\\bedrock\\outside.md','win32'),false);
});

test('Windows UNC workspace containment normalizes the extended prefix',()=>{
  assert.equal(isPathInside('\\\\server\\share\\library','\\\\?\\UNC\\server\\share\\library\\note.md','win32'),true);
  assert.equal(isPathInside('\\\\server\\share\\library','\\\\?\\UNC\\server\\share\\other\\note.md','win32'),false);
});

test('POSIX workspace containment preserves path boundaries',()=>{
  assert.equal(isPathInside('/tmp/library','/tmp/library/note.md','linux'),true);
  assert.equal(isPathInside('/tmp/library','/tmp/library-copy/note.md','linux'),false);
});
