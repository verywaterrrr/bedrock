import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {migrateGatewayDatabase} from '../server.js';

async function withDatabase(fn) {
  const directory=await mkdtemp(path.join(tmpdir(),'bedrock-gateway-migration-'));
  const db=new DatabaseSync(path.join(directory,'gateway.sqlite'));
  try { await fn(db); }
  finally { db.close(); await rm(directory,{recursive:true,force:true}); }
}

test('gateway migration preserves records in legacy tables and records schema version',async()=>withDatabase(db=>{
  db.exec(`
    CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,salt TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    INSERT INTO users VALUES('user-1','owner@example.com','salt','hash','admin',0,'2026-01-01');
    CREATE TABLE refresh_tokens(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires_at INTEGER NOT NULL,revoked_at INTEGER);
    INSERT INTO refresh_tokens VALUES('token-hash','user-1',2000000000,NULL);
    CREATE TABLE conversations(conversation_id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),created_at INTEGER NOT NULL);
    INSERT INTO conversations VALUES('conversation-1','user-1',1);
  `);

  migrateGatewayDatabase(db);

  assert.equal(db.prepare('PRAGMA user_version').get().user_version,1);
  assert.equal(db.prepare('SELECT email FROM users WHERE id=?').get('user-1').email,'owner@example.com');
  assert.equal(db.prepare('SELECT token_hash FROM refresh_tokens WHERE user_id=?').get('user-1').token_hash,'token-hash');
  assert.equal(db.prepare('SELECT conversation_id FROM conversations WHERE user_id=?').get('user-1').conversation_id,'conversation-1');
  assert.equal(db.prepare('PRAGMA table_info(refresh_tokens)').all().some(column=>column.name==='session_id'),true);
  assert.deepEqual(db.prepare('PRAGMA table_info(conversations)').all().map(column=>column.name).filter(name=>['workspace_id','app_scope'].includes(name)).sort(),['app_scope','workspace_id']);
}));

test('gateway migration rejects a newer schema before modifying it',async()=>withDatabase(db=>{
  db.exec('CREATE TABLE marker(value TEXT NOT NULL); INSERT INTO marker VALUES(\'preserve\'); PRAGMA user_version=2;');

  assert.throws(()=>migrateGatewayDatabase(db),/newer than this Bedrock build supports/);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,2);
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete');
  assert.equal(db.prepare('SELECT value FROM marker').get().value,'preserve');
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get(),undefined);
}));
