import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const nodes=new Map(),intervals=[];let now=0,calls=0,offline=false;
const node=id=>{
  if(!nodes.has(id))nodes.set(id,{hidden:false,scrollTop:0,clientHeight:100,scrollHeight:1000,dataset:{},handlers:{},attributes:{},textContent:'',innerHTML:'',
    addEventListener(key,fn){this.handlers[key]=fn;},setAttribute(key,value){this.attributes[key]=value;},querySelectorAll(){return [];},contains(){return false;}});
  return nodes.get(id);
};
const panel=node('mimi-news');panel.hidden=true;
const categories=['all','general','technology','crypto'].map(category=>{const button=node('category-'+category);button.dataset.newsCategory=category;return button;});
panel.querySelectorAll=()=>categories;
const preferences={matches:false,addEventListener(key,fn){this.change=fn;}};
const timestamp=Date.now()/1000;
const data={status:'online',updated:timestamp,sources:[{name:'Example',available:true}],items:[
  {title:'Newest headline',source:'Example',url:'https://example.com/new',published:timestamp,category:'general'},
  {title:'<img src=x onerror=alert(1)>',source:'Tech',url:'https://example.com/tech',published:timestamp-100,category:'technology'},
  {title:'Unsafe URL',source:'Bad',url:'javascript:alert(1)',published:timestamp,category:'general'},
]};
const context=vm.createContext({document:{getElementById:node,hidden:false,addEventListener(){},activeElement:null},window:{addEventListener(){}},location:{hash:''},
  performance:{now:()=>now},matchMedia:()=>preferences,URL,AbortSignal,Date,Number,String,
  async fetch(url){assert.equal(url,'/api/news');calls++;if(offline)throw new Error('Offline');return {ok:true,json:async()=>data};},
  setInterval(fn,ms){intervals.push({fn,ms});}});
vm.runInContext(readFileSync('public/news.js','utf8'),context);
assert.equal(calls,0,'Hidden News tab should not request data');
panel.hidden=false;node('mimi-news-tab').handlers.click();await new Promise(setImmediate);
assert.equal(node('mimi-news-count').textContent,'2 headlines · newest first');
assert(!node('mimi-news-items').innerHTML.includes('javascript:'));
assert(!node('mimi-news-items').innerHTML.includes('<img'));
assert(node('mimi-news-items').innerHTML.includes('&lt;img'));
const viewport=node('mimi-news-viewport'),tick=intervals.find(t=>t.ms===50).fn;
now=5000;tick();assert(viewport.scrollTop>0,'Headlines should roll');
const position=viewport.scrollTop;
node('mimi-news-pause').handlers.click();now+=100;tick();assert.equal(viewport.scrollTop,position);
node('mimi-news-pause').handlers.click();viewport.handlers.pointerenter();now+=100;tick();assert.equal(viewport.scrollTop,position,'Hover pauses rolling');
viewport.handlers.pointerleave();preferences.change({matches:true});now+=5000;tick();assert.equal(viewport.scrollTop,position,'Reduced motion pauses rolling');
categories[2].handlers.click();assert.equal(node('mimi-news-count').textContent,'1 headlines · newest first');
assert(!node('mimi-news-items').innerHTML.includes('Newest headline'));
offline=true;node('mimi-news-refresh').handlers.click();await new Promise(setImmediate);
assert(node('mimi-news-items').innerHTML.includes('&lt;img'),'Retain cached headlines on failure');
assert.equal(node('mimi-news-status').textContent,'Cached · retrying');
console.log('PASS: news lazy loading, escaped headlines, URL filtering, categories, rolling, pause, hover, reduced motion and offline cache');
