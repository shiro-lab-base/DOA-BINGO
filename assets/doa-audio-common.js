/* 96/46games — shared DOA audio, V1. Original gameplay remains in each game. */
(() => {
  'use strict';
  const w = window;
  const SE = ['doa-card-placement.wav','doa-card-flick.wav','doa-gun-click.mp3','doa-gun-shot.wav','doa-dice-roll.wav','doa-heartbeat.wav','doa-heart-monitor.wav','dtg-door-creak.wav','dtg-start-bell.wav'];
  const embedded = w.parent !== w && (()=>{try{return !!w.parent.DOAAudio;}catch{return false;}})();
  if (embedded) { w.DOAAudio = w.parent.DOAAudio; return; }
  const AudioContextClass = w.AudioContext || w.webkitAudioContext;
  let context = null;
  try { if(AudioContextClass) context = new AudioContextClass(); } catch(e) { console.warn('DOA audio context',e); }
  const buffers = new Map(), decoded = new Map(), tracks = new Map(), attached = new WeakMap();
  let originalLoader = null, resumePromise = null, unlocked = false;
  function absolute(url, realm=w) { return new URL(url, realm.document.baseURI).href; }
  function buffer(url) {
    const key=absolute(url);
    if(!context) return Promise.reject(new Error('Web Audio unavailable'));
    if(!buffers.has(key)) {
      const job=fetch(key).then(r=>{if(!r.ok)throw new Error('DOA audio HTTP '+r.status+' '+key);return r.arrayBuffer();})
        .then(bytes=>new Promise((resolve,reject)=>context.decodeAudioData(bytes,resolve,reject)))
        .then(data=>{decoded.set(key,data);return data;});
      buffers.set(key,job);
      job.catch(()=>{if(buffers.get(key)===job)buffers.delete(key);});
    }
    return buffers.get(key);
  }
  function unlock() {
    if(!context) return Promise.resolve();
    // Invoke resume synchronously inside the trusted gesture, not after loading.
    if(context.state==='running'&&unlocked)return Promise.resolve();
    try {
      const p=Promise.resolve(context.resume());
      resumePromise=p;
      if(!unlocked) {
        const node=context.createBufferSource();node.buffer=context.createBuffer(1,1,context.sampleRate);
        node.connect(context.destination);node.onended=()=>node.disconnect();node.start();
      }
      p.then(()=>{unlocked=true;},()=>{});
      return p;
    }catch(e){return Promise.reject(e);}
  }
  function readyContext(){
    if(context.state==='running')return Promise.resolve();
    if(!resumePromise)return Promise.reject(new Error('DOA audio needs a user gesture'));
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('DOA audio resume timeout')),1500);
      resumePromise.then(()=>{clearTimeout(timer);context.state==='running'?resolve():reject(new Error('DOA audio suspended'));},e=>{clearTimeout(timer);reject(e);});
    });
  }
  function protectedTrack(track){
    if(!tracks.has(track)){
      if(!originalLoader)return Promise.reject(new Error('DOA protected BGM loader missing'));
      const temporary=w.document.createElement('audio');temporary.preload='none';
      const job=Promise.resolve().then(()=>originalLoader(temporary,track)).then(()=>{
        if(!temporary.src)throw new Error('DOA BGM source missing');
        return {url:temporary.src,temporary};
      });
      tracks.set(track,job);job.catch(()=>{if(tracks.get(track)===job)tracks.delete(track);});
    }
    return tracks.get(track);
  }
  async function loadTrack(audio,track){
    const {url}=await protectedTrack(track);
    if(audio.dataset.bgmTrack!==track||audio.src!==url){audio.src=url;audio.dataset.bgmTrack=track;}
    if(context)await buffer(url);
  }
  function attach(audio){
    if(!audio||!context||attached.has(audio))return audio;
    let node=null,gain=null,offset=0,started=0,pending=null,serial=0,playing=false,ended=false,sourceKey='';
    let volume=audio.volume,muted=audio.muted;
    const key=()=>audio.src?absolute(audio.src,audio.ownerDocument.defaultView||w):'';
    const duration=()=>decoded.get(key())?.duration??NaN;
    function time(){
      if(!playing)return offset;
      const d=duration(),t=offset+Math.max(0,context.currentTime-started);
      return Number.isFinite(d)&&d>0?(audio.loop?t%d:Math.min(t,d)):t;
    }
    function stopNode(){
      const n=node,g=gain;node=null;gain=null;
      if(n){n.onended=null;try{n.stop();}catch{}try{n.disconnect();}catch{}}
      if(g)try{g.disconnect();}catch{}
    }
    function pause(){offset=time();serial++;pending=null;playing=false;stopNode();}
    function applyGain(){if(gain)gain.gain.setValueAtTime(muted?0:volume,context.currentTime);}
    function play(){
      const url=key();if(!url)return Promise.reject(new Error('DOA audio source missing'));
      if(sourceKey!==url){pause();offset=0;sourceKey=url;}
      if(playing)return Promise.resolve();
      if(pending)return pending;
      const token=++serial;ended=false;
      const job=(async()=>{
        const data=await buffer(url);await readyContext();
        if(token!==serial)throw new DOMException('Audio play interrupted','AbortError');
        const n=context.createBufferSource(),g=context.createGain();
        n.buffer=data;n.loop=audio.loop;n.connect(g);g.connect(context.destination);
        let begin=offset;
        if(data.duration>0&&(audio.loop||begin>=data.duration))begin=begin%data.duration;
        offset=begin;started=context.currentTime;node=n;gain=g;applyGain();
        n.onended=()=>{if(node!==n)return;playing=false;offset=data.duration;ended=true;stopNode();};
        try{n.start(0,begin);playing=true;}catch(e){stopNode();throw e;}
      })();
      pending=job;job.then(()=>{if(pending===job)pending=null;},()=>{if(pending===job)pending=null;});
      return job;
    }
    // Preserve the HTMLAudioElement interface used by the existing games and settings JS.
    Object.defineProperties(audio,{
      play:{configurable:true,value:play},pause:{configurable:true,value:pause},
      paused:{configurable:true,get:()=>!playing},ended:{configurable:true,get:()=>ended},
      duration:{configurable:true,get:duration},
      currentTime:{configurable:true,get:time,set:value=>{const was=playing;pause();offset=Math.max(0,Number(value)||0);ended=false;if(was)play().catch(()=>{});}},
      volume:{configurable:true,get:()=>volume,set:value=>{volume=Math.max(0,Math.min(1,Number(value)||0));applyGain();}},
      muted:{configurable:true,get:()=>muted,set:value=>{muted=!!value;applyGain();}}
    });
    attached.set(audio,{pause});
    // The actual audio bytes are fetched once by the shared buffer cache.
    audio.preload='none';
    return audio;
  }
  function create(realm,url){
    const audio=realm.document.createElement('audio');audio.preload=context?'none':'auto';audio.src=url;
    return attach(audio);
  }
  async function oneShot(url,volume=1,muted=false){
    if(!context)throw new Error('Web Audio unavailable');
    const data=await buffer(url);await readyContext();
    const node=context.createBufferSource(),gain=context.createGain();node.buffer=data;
    gain.gain.value=muted?0:volume;node.connect(gain);gain.connect(context.destination);
    node.onended=()=>{node.disconnect();gain.disconnect();};node.start();
  }
  function install(realm,loader){
    if(!originalLoader&&typeof loader==='function')originalLoader=loader;
    realm.document.querySelectorAll('audio').forEach(attach);
    realm.loadProtectedBgm=loadTrack;
    const gesture=e=>{if(e.isTrusted)unlock().catch(()=>{});};
    for(const type of ['pointerdown','touchend','click','keydown'])realm.document.addEventListener(type,gesture,{capture:true,passive:true});
  }
  const images=new Set(), imageLoads=new Set();
  function preloadImages(paths){
    const pending=[...new Set(paths)].filter(path=>!images.has(path));
    // Limit simultaneous large image downloads on mobile; title assets are already prioritized by the original HTML.
    async function worker(){while(pending.length){const path=pending.shift();if(images.has(path)||imageLoads.has(path))continue;imageLoads.add(path);const img=new Image();await new Promise(resolve=>{img.onload=()=>{images.add(path);resolve();};img.onerror=resolve;img.src=absolute(path);});imageLoads.delete(path);}}
    return Promise.allSettled(Array.from({length:4},worker));
  }
  function preload(paths){
    if(context){for(const name of SE)buffer('/audio/'+name).catch(e=>console.warn('DOA SE preload',name,e));}
    for(const track of ['db','dtg'])protectedTrack(track).then(({url})=>context?buffer(url):null).catch(e=>console.warn('DOA BGM preload',track,e));
    if(paths)preloadImages(paths);
  }
  w.document.addEventListener('visibilitychange',()=>{if(!w.document.hidden&&unlocked&&context?.state!=='running')unlock().catch(()=>{});});
  w.addEventListener('pageshow',()=>{if(unlocked&&context?.state!=='running')unlock().catch(()=>{});});
  w.DOAAudio={context,buffer,attach,create,oneShot,install,unlock,preload};
})();
