/* 96/46games — DOA shared audio V2. No native media methods or properties are replaced. */
(() => {
  'use strict';
  const w=window;
  try { if(w.parent!==w && w.parent.DOAAudio){w.DOAAudio=w.parent.DOAAudio;return;} } catch (_) {}
  const C=w.AudioContext||w.webkitAudioContext;
  let context=null;
  try { if(C)context=new C(); } catch(e){console.warn('DOA Web Audio unavailable',e);}
  const jobs=new Map(), decoded=new Map(), states=new WeakMap(), gestures=new WeakSet();
  let resuming=null, hasUnlocked=false;
  const urlOf=(url,realm=w)=>new URL(url,realm.document.baseURI).href;
  const key=a=>a.src?urlOf(a.src,a.ownerDocument.defaultView||w):'';
  function buffer(url){
    const id=urlOf(url);
    if(!context)return Promise.reject(new Error('Web Audio unavailable'));
    if(!jobs.has(id)){
      const job=fetch(id).then(r=>{if(!r.ok)throw Error('DOA audio HTTP '+r.status+' '+id);return r.arrayBuffer();})
        .then(bytes=>new Promise((resolve,reject)=>context.decodeAudioData(bytes,resolve,reject)))
        .then(data=>{decoded.set(id,data);return data;});
      jobs.set(id,job);job.catch(()=>{if(jobs.get(id)===job)jobs.delete(id);});
    }
    return jobs.get(id);
  }
  function unlock(){
    if(!context)return Promise.resolve();
    if(context.state==='running'){hasUnlocked=true;return Promise.resolve();}
    // Invoke resume and the silent source inside the actual user gesture.
    try{
      const promise=Promise.resolve(context.resume());resuming=promise;
      try{const n=context.createBufferSource();n.buffer=context.createBuffer(1,1,context.sampleRate);n.connect(context.destination);n.onended=()=>n.disconnect();n.start();}catch(e){console.warn('DOA silent unlock',e);}
      promise.then(()=>{hasUnlocked=context.state==='running'||hasUnlocked;if(resuming===promise)resuming=null;},()=>{if(resuming===promise)resuming=null;});
      return promise;
    }catch(e){return Promise.reject(e);}
  }
  function install(realm){
    if(gestures.has(realm.document))return;
    gestures.add(realm.document);
    const gesture=e=>{if(e.isTrusted)unlock().catch(e=>console.warn('DOA audio unlock',e));};
    for(const type of ['pointerdown','pointerup','touchend','click','keydown'])realm.document.addEventListener(type,gesture,{capture:true,passive:true});
    realm.addEventListener('pageshow',()=>{if(hasUnlocked&&context?.state!=='running'&&realm.document.hasFocus())unlock().catch(()=>{});});
  }
  function state(a){
    if(!states.has(a)){
      const s={id:'',node:null,gain:null,offset:0,started:0,token:0,pending:null,web:false,lastWeb:false};
      states.set(a,s);
      a.addEventListener('volumechange',()=>{if(s.gain)s.gain.gain.value=a.muted?0:a.volume;});
    }
    return states.get(a);
  }
  function currentTime(a){
    const s=states.get(a);
    if(!s?.lastWeb)return a.currentTime;
    if(!s.web)return s.offset;
    const d=decoded.get(s.id)?.duration,t=s.offset+Math.max(0,context.currentTime-s.started);
    return d>0?(a.loop?t%d:Math.min(t,d)):t;
  }
  function duration(a){return decoded.get(key(a))?.duration??a.duration;}
  function paused(a){return !states.get(a)?.web&&a.paused;}
  function disconnect(s){
    const n=s.node,g=s.gain;s.node=null;s.gain=null;s.web=false;
    if(n){n.onended=null;try{n.stop();}catch(_){}try{n.disconnect();}catch(_){}}
    if(g)try{g.disconnect();}catch(_){}
  }
  function pause(a){
    const s=state(a);s.offset=currentTime(a)||0;s.token++;s.pending=null;disconnect(s);a.pause();
  }
  function seek(a,t){
    pause(a);const s=state(a);s.offset=t;s.lastWeb=false;try{a.currentTime=t;}catch(_){}
  }
  function nativePlay(a,s,token){
    if(token!==s.token)return Promise.reject(new DOMException('Audio interrupted','AbortError'));
    // Preserve the original native player as a real fallback, not an emulation.
    try{if(Math.abs(a.currentTime-s.offset)>.05)a.currentTime=s.offset;}catch(_){}
    s.lastWeb=false;
    return Promise.resolve(a.play());
  }
  function webPlay(a,s,data,token){
    if(token!==s.token)throw new DOMException('Audio interrupted','AbortError');
    if(context?.state!=='running')throw Error('DOA AudioContext not running');
    const n=context.createBufferSource(),g=context.createGain();
    n.buffer=data;n.loop=a.loop;n.connect(g);g.connect(context.destination);g.gain.value=a.muted?0:a.volume;
    let offset=Math.max(0,s.offset);if(data.duration>0)offset%=data.duration;
    a.pause();s.node=n;s.gain=g;s.offset=offset;s.started=context.currentTime;s.web=true;s.lastWeb=true;
    n.onended=()=>{if(s.node===n){disconnect(s);s.offset=0;try{a.currentTime=0;}catch(_){}}};
    try{n.start(0,offset);}catch(e){disconnect(s);throw e;}
  }
  function play(a){
    const s=state(a),id=key(a);
    if(s.id!==id){pause(a);s.id=id;s.offset=0;s.lastWeb=false;}
    if(s.web||!a.paused)return Promise.resolve();
    if(s.pending)return s.pending;
    const token=++s.token;
    let work;
    if(context?.state==='running'&&id){
      const data=decoded.get(id);
      if(data){try{webPlay(a,s,data,token);return Promise.resolve();}catch(e){console.warn('DOA Web Audio fallback',e);}}
      // If decoding is still pending, preserve the native play attempt in this gesture.
      try{work=nativePlay(a,s,token).catch(async e=>{if(token!==s.token)throw e;const data=await buffer(id);webPlay(a,s,data,token);});}catch(e){work=Promise.reject(e);}
    }else{
      // Never wait on a suspended context before attempting the original player.
      try{work=nativePlay(a,s,token).catch(async e=>{
        if(token!==s.token||!context||!id)throw e;
        if(resuming)await Promise.race([resuming,new Promise((_,reject)=>setTimeout(()=>reject(e),1200))]);
        if(context.state!=='running')throw e;
        webPlay(a,s,await buffer(id),token);
      });}catch(e){work=Promise.reject(e);}
    }
    s.pending=work;work.then(()=>{if(s.pending===work)s.pending=null;},e=>{if(s.pending===work)s.pending=null;if(e?.name!=='AbortError')console.warn('DOA playback failed',id,e);});
    return work;
  }
  function restart(a){seek(a,0);return play(a);}
  function prepareTrack(a,track,loader){
    a.preload='auto';
    return loader(a,track).then(()=>{if(context&&a.src)buffer(a.src).catch(e=>console.warn('DOA BGM decode; native fallback retained',track,e));});
  }
  const se=['doa-card-placement.wav','doa-card-flick.wav','doa-gun-click.mp3','doa-gun-shot.wav','doa-dice-roll.wav','doa-heartbeat.wav','doa-heart-monitor.wav','dtg-door-creak.wav','dtg-start-bell.wav'];
  const images=new Set();
  function preload(paths=[]){
    if(context)for(const name of se)buffer('/audio/'+name).catch(e=>console.warn('DOA SE preload',name,e));
    const pending=[...new Set(paths)].filter(path=>!images.has(path));
    async function worker(){while(pending.length){const path=pending.shift();const img=new Image();await new Promise(resolve=>{img.onload=()=>{images.add(path);resolve();};img.onerror=resolve;img.src=urlOf(path);});}}
    return Promise.allSettled(Array.from({length:4},worker));
  }
  w.document.addEventListener('visibilitychange',()=>{if(hasUnlocked&&!w.document.hidden&&context?.state!=='running')unlock().catch(()=>{});});
  w.DOAAudio={context,buffer,unlock,install,play,pause,restart,seek,paused,currentTime,duration,prepareTrack,preload};
})();
