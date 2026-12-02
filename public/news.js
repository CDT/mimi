const el=id=>document.getElementById(id),panel=el('mimi-news'),viewport=el('mimi-news-viewport');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
let articles=[],sources=[],category='all',busy=false,paused=reduced.matches,hover=false,focused=false,lastUpdated=null,feedStatus='unavailable',lastTick=performance.now(),holdUntil=0;
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function safeLink(value){try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username?url.href:null;}catch{return null;}}
function age(timestamp){const minutes=Math.max(0,Math.floor((Date.now()/1000-timestamp)/60));return minutes<1?'just now':minutes<60?`${minutes}m ago`:minutes<1440?`${Math.floor(minutes/60)}h ago`:new Date(timestamp*1000).toLocaleDateString([], {month:'short',day:'numeric'});}
function rollingState(){
  el('mimi-news-pause').textContent=paused?'▶ Resume':'Ⅱ Pause';el('mimi-news-pause').setAttribute('aria-pressed',String(paused));
  el('mimi-news-motion').textContent=paused?'Rolling paused':hover||focused?'Paused while reading':'Rolling headlines';
}
function render(reset=false){
  const position=viewport.scrollTop,rows=articles.filter(a=>category==='all'||a.category===category);
  el('mimi-news-items').innerHTML=rows.map(a=>`<li class="mimi-news-story"><div class="mimi-news-meta"><span class="mimi-news-source" data-category="${escape(a.category)}">${escape(a.source)}</span><time datetime="${new Date(a.published*1000).toISOString()}" title="${escape(new Date(a.published*1000).toLocaleString())}">${escape(age(a.published))}</time>${a.stale?'<span class="mimi-news-cached">cached</span>':''}</div><a href="${escape(a.url)}" target="_blank" rel="noopener noreferrer">${escape(a.title)}<span aria-hidden="true"> ↗</span></a></li>`).join('');
  el('mimi-news-empty').hidden=!!rows.length;el('mimi-news-empty').textContent=articles.length?'No headlines in this category yet.':'Headlines are on their way. Mimi will retry automatically.';
  viewport.scrollTop=reset?0:position;
  el('mimi-news-count').textContent=`${rows.length} headlines · newest first`;
  el('mimi-news-status').textContent=feedStatus==='online'?'Up to date':feedStatus==='partial'?'Some sources offline':'Cached · retrying';
  el('mimi-news-status').dataset.state=feedStatus==='online'?'live':'waiting';
  el('mimi-news-updated').textContent=lastUpdated?`Checked ${new Date(lastUpdated*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})} · checks every 2m`:'Checking news sources…';
  el('mimi-news-sources').textContent=sources.filter(s=>s.available).map(s=>s.name).join(' · ')||'Sources temporarily unavailable';
  rollingState();
}
async function refresh(){
  if(busy)return;busy=true;el('mimi-news-refresh').disabled=true;
  try{const response=await fetch('/api/news',{signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error('News unavailable');const data=await response.json();
    if(!Array.isArray(data.items))throw new Error('Invalid news');
    const incoming=data.items.filter(a=>a&&typeof a.title==='string'&&typeof a.source==='string'&&['general','technology','crypto'].includes(a.category)&&Number.isFinite(a.published)&&a.published>0&&a.published<Date.now()/1000+300&&safeLink(a.url)).map(a=>({...a,url:safeLink(a.url)})).sort((a,b)=>b.published-a.published);
    // Retain focused links while reading; the next check will insert new headlines.
    if(!focused&&!hover){articles=incoming;lastUpdated=data.updated;feedStatus=data.status;sources=Array.isArray(data.sources)?data.sources:[];render();}
  }catch{feedStatus='unavailable';if(!focused)render();}
  finally{busy=false;el('mimi-news-refresh').disabled=false;}
}
el('mimi-news-tab').addEventListener('click',()=>{holdUntil=performance.now()+4000;refresh();});
window.addEventListener('hashchange',()=>{if(location.hash==='#news')refresh();});
el('mimi-news-refresh').addEventListener('click',refresh);
el('mimi-news-pause').addEventListener('click',()=>{paused=!paused;rollingState();});
panel.querySelectorAll('[data-news-category]').forEach(button=>button.addEventListener('click',()=>{
  category=button.dataset.newsCategory;panel.querySelectorAll('[data-news-category]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));render(true);holdUntil=performance.now()+4000;
}));
viewport.addEventListener('pointerenter',()=>{hover=true;rollingState();});
viewport.addEventListener('pointerleave',()=>{hover=false;holdUntil=performance.now()+2000;rollingState();});
viewport.addEventListener('focusin',()=>{focused=true;rollingState();});
viewport.addEventListener('focusout',()=>{focused=viewport.contains(document.activeElement);holdUntil=performance.now()+2000;rollingState();});
for(const event of ['wheel','touchstart','pointerdown'])viewport.addEventListener(event,()=>{holdUntil=performance.now()+10000;},{passive:true});
reduced.addEventListener('change',event=>{if(event.matches){paused=true;rollingState();}});
setInterval(()=>{
  const now=performance.now(),elapsed=Math.min(100,now-lastTick);lastTick=now;
  if(panel.hidden||document.hidden||paused||hover||focused||now<holdUntil||viewport.scrollHeight<=viewport.clientHeight)return;
  if(viewport.scrollTop+viewport.clientHeight>=viewport.scrollHeight-1){viewport.scrollTop=0;holdUntil=now+4000;}
  else viewport.scrollTop+=elapsed*.014;
},50);
setInterval(()=>{if(!panel.hidden&&!document.hidden)refresh();},120000);
window.addEventListener('online',()=>{if(!panel.hidden)refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!panel.hidden)refresh();});
render();if(location.hash==='#news'){holdUntil=performance.now()+4000;refresh();}
