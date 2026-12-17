'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'..','app','index.html'),'utf8');

test('central mode enables server-backed record writes and does not force every action read-only',()=>{
 assert.doesNotMatch(html,/v11\.2\.3: prevent unsynchronized writes/);
 assert.doesNotMatch(html,/if\(AUTH_MODE==='server'&&act&&act!=='r'\)return false/);
 assert.match(html,/centralSyncClient\.create\(current\.id,record\)/);
 assert.match(html,/centralSyncClient\.update\(current\.id,old\._syncId,record\)/);
 assert.match(html,/centralSyncClient\.remove\(id,row\._syncId\)/);
});

test('central mode still blocks local-only bulk and settings mutations',()=>{
 assert.match(html,/saveDB=function\\(data\\)\\{\\s*if\\(AUTH_MODE==='server'\\)/);
 for(const pattern of [
  /function saveSettings\(\)\{if\(AUTH_MODE==='server'\)/,
  /function restore\(\)\{if\(AUTH_MODE==='server'\)/,
  /function logoPick\(inp\)\{if\(AUTH_MODE==='server'\)/,
  /function logoReset\(\)\{if\(AUTH_MODE==='server'\)/,
  /function undoLast\(\)\{if\(AUTH_MODE==='server'\)/,
  /function fixRef\(kind,from,to\)\{if\(AUTH_MODE==='server'\)/,
  /function hCreate\(i\)\{if\(AUTH_MODE==='server'\)/,
  /AUTH_MODE==='server'&&editing\.i!==null/
 ]) assert.match(html,pattern);
});
