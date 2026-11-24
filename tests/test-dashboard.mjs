import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const elements=new Map();
const element=id=>{
  if(!elements.has(id))elements.set(id,{textContent:'',dataset:{},addEventListener(){}});
  return elements.get(id);
};
const context=vm.createContext({
  document:{getElementById:element,addEventListener(){},querySelectorAll:()=>[]},
  fetch:()=>new Promise(()=>{}),AbortSignal,Date,setInterval(){},setTimeout(){},
});
vm.runInContext(readFileSync('public/app.js','utf8'),context);
const pg={status:'online',sample_age_seconds:1,version:'15.20 (Debian)',connections:3,
  max_connections:100,active:2,size:1048576,transactions_per_second:0,
  cache_hit:99.5,uptime:90061,databases:1,deadlocks:0};
context.pg=pg;
vm.runInContext('renderPostgres(pg)',context);
assert.equal(element('pg-status').textContent,'Online');
assert.equal(element('pg-connections').textContent,'3 / 100');
assert.equal(element('pg-tps').textContent,'0.0');
assert.equal(element('pg-size').textContent,'1.0 MiB');
assert.equal(element('pg-uptime').textContent,'1d 1h 1m');
pg.transactions_per_second=null;pg.cache_hit=null;
vm.runInContext('renderPostgres(pg)',context);
assert.equal(element('pg-tps').textContent,'--');
assert.equal(element('pg-cache').textContent,'--');
pg.sample_age_seconds=16;
vm.runInContext('renderPostgres(pg)',context);
assert.equal(element('pg-status').textContent,'Unavailable');
assert.equal(element('pg-connections').textContent,'--');
vm.runInContext('renderPostgres(null)',context);
assert.equal(element('pg-version').textContent,'');
assert.equal(element('pg-active').textContent,'--');
console.log('PASS: PostgreSQL summary, zero rates, warmup, stale and unavailable states');
