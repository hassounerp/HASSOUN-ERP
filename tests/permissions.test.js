#!/usr/bin/env node
'use strict';
const assert=require('assert');
const fs=require('fs');
const vm=require('vm');
const html=fs.readFileSync(require('path').join(__dirname,'..','app','index.html'),'utf8');
const start=html.indexOf('function v102DefaultPermission');
const end=html.indexOf('function v102PermissionModal',start);
assert(start>=0&&end>start,'permission policy block must exist');
const ctx={
  ADMIN_ONLY:['users','audit','settings','backup'],
  WR:{accountant:['clients','projects','accounts'],storekeeper:['items'],hr:['employees'],viewer:[]},
  current:null,
  SERVER_USER:null,
  me:null,
  can(){return false}
};
ctx.me=()=>ctx.current;
vm.createContext(ctx);
vm.runInContext(html.slice(start,end),ctx);
ctx.current={u:'A',role:'accountant'};
assert.strictEqual(ctx.can('accounts','w'),true,'accountant can manage the accounting accounts module');
assert.match(html,/if\(AUTH_MODE!==['"]server['"]\|\|!can\(['"]accounts['"],'r'\)\)/,'accounting page access uses the accounts permission key');
assert.strictEqual(ctx.can('clients','r'),true,'legacy accountant can read clients');
assert.strictEqual(ctx.can('clients','w'),true,'legacy accountant can edit assigned modules');
assert.strictEqual(ctx.can('clients','d'),true,'legacy accountant retains legacy delete access');
assert.strictEqual(ctx.can('employees','w'),false,'legacy accountant cannot edit HR');
assert.strictEqual(ctx.can('users','r'),false,'admin-only module remains blocked');
ctx.current={u:'B',role:'accountant',perms:{clients:{r:true,w:false,d:false},projects:{r:false,w:true,d:true}}};
assert.strictEqual(ctx.can('clients','r'),true,'custom read allowed');
assert.strictEqual(ctx.can('clients','w'),false,'custom write denied');
assert.strictEqual(ctx.can('projects','r'),false,'write cannot bypass missing read');
assert.strictEqual(ctx.can('projects','d'),false,'delete cannot bypass missing read');
ctx.current={u:'Admin',role:'admin',perms:{}};
assert.strictEqual(ctx.can('users','r'),true,'admin retains full access');
console.log('Permission policy tests passed: legacy compatibility, per-user overrides, read dependency, admin bypass.');
