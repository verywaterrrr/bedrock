import test from 'node:test';
import assert from 'node:assert/strict';
import {clearResolvedToolProposal} from '../web/tool-proposal-state.js';

test('a resolved older tool approval preserves the newer pending proposal',()=>{
  const older={requestId:'older-request'};
  const newer={requestId:'newer-request'};
  assert.strictEqual(clearResolvedToolProposal(newer,older.requestId),newer);
  assert.equal(clearResolvedToolProposal(older,older.requestId),null);
});
