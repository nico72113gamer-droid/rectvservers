/**
 * Rec TV API — Cloudflare Worker (Dashboard deployment; no Wrangler required)
 * Bindings: DB (D1 database), MEDIA (R2 bucket)
 * Secret: ADMIN_PIN (numeric PIN; set in Worker > Settings > Variables and Secrets)
 * Optional variable: PUBLIC_MEDIA_BASE (e.g. https://media.example.com; otherwise media is served by /media/:id)
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,Range",
  "Access-Control-Expose-Headers": "Content-Length,Content-Range,Accept-Ranges"
};
const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {status,headers:{...CORS,"Content-Type":"application/json; charset=utf-8",...headers}});
const fail = (error,status=400) => json({error},status);
const id = () => crypto.randomUUID();
const dayKey = () => new Date().toISOString().slice(0,10);
const safeName = s => String(s||"video").replace(/[^a-zA-Z0-9._ -]/g,"_").slice(0,160);
async function authorized(req,env) {
  const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
  if(!token) return false;
  const row=await env.DB.prepare("SELECT token FROM admin_sessions WHERE token=? AND expires_at>?").bind(token,Date.now()).first();
  return !!row;
}
async function ensure(env) {
  await env.DB.batch([
    env.DB.prepare("CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, filename TEXT NOT NULL, title TEXT NOT NULL, object_key TEXT NOT NULL, created_at INTEGER NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS chat (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS admin_sessions (token TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)"),
    env.DB.prepare("CREATE TABLE IF NOT EXISTS viewers (visitor TEXT PRIMARY KEY, seen_at INTEGER NOT NULL)")
  ]);
}
async function queue(env) {
  const {results=[]}=await env.DB.prepare("SELECT id,filename,title FROM videos ORDER BY created_at,id").all();
  const setting=await env.DB.prepare("SELECT value FROM settings WHERE key='queue'").first();
  let ids=[]; try { ids=JSON.parse(setting?.value||"[]"); } catch {}
  const byId=new Map(results.map(v=>[v.id,v]));
  let ordered=ids.map(x=>byId.get(x)).filter(Boolean);
  for(const v of results) if(!ordered.some(x=>x.id===v.id)) ordered.push(v);
  const today=dayKey();
  const seed=await env.DB.prepare("SELECT value FROM settings WHERE key='shuffle_day'").first();
  if(seed?.value!==today) {
    // Deterministic daily shuffle: same order for all viewers for this UTC day.
    let h=2166136261; for(const c of today) h=Math.imul(h^c.charCodeAt(0),16777619);
    for(let i=ordered.length-1;i>0;i--){h=Math.imul(h^1664525,1013904223);const j=(h>>>0)%(i+1);[ordered[i],ordered[j]]=[ordered[j],ordered[i]];}
    await env.DB.batch([
      env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('queue',?)").bind(JSON.stringify(ordered.map(v=>v.id))),
      env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('shuffle_day',?)").bind(today)
    ]);
  } else if(ordered.length) {
    const stored=JSON.parse(setting?.value||"[]");
    if(stored.length===ordered.length) ordered=stored.map(x=>byId.get(x)).filter(Boolean);
  }
  return ordered.map(v=>({...v,playbackUrl:(env.PUBLIC_MEDIA_BASE?env.PUBLIC_MEDIA_BASE.replace(/\/$/,""):"")+"/media/"+encodeURIComponent(v.id)}));
}
export default {
 async fetch(req,env) {
  try {
   if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
   // D1 is required for persistent chat, queue, sessions and video metadata.
   // Return a clear setup error instead of a cryptic "reading 'batch'" exception.
   if(!env || !env.DB) return fail("Missing Cloudflare D1 binding: add a D1 database in Worker Settings > Bindings and name the binding exactly DB.",503);
   const url=new URL(req.url), path=url.pathname;
   await ensure(env);
   if(path==="/api/rec-tv/state" && req.method==="GET") {
    const visitor=req.headers.get("CF-Connecting-IP")||id();
    await env.DB.prepare("INSERT OR REPLACE INTO viewers(visitor,seen_at) VALUES(?,?)").bind(visitor,Date.now()).run();
    await env.DB.prepare("DELETE FROM viewers WHERE seen_at<?").bind(Date.now()-90000).run();
    const items=await queue(env);
    const current=await env.DB.prepare("SELECT value FROM settings WHERE key='current_video'").first();
    const currentId=items.some(v=>v.id===current?.value)?current.value:(items[0]?.id||null);
    if(currentId!==current?.value) await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('current_video',?)").bind(currentId||"").run();
    const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM viewers WHERE seen_at>?").bind(Date.now()-90000).first();
    return json({queue:items,currentVideoId:currentId,viewerCount:count?.n||0});
   }
   if(path==="/api/rec-tv/admin/login" && req.method==="POST") {
    const body=await req.json(); if(!env.ADMIN_PIN) return fail("ADMIN_PIN secret is not configured.",503);
    if(String(body.pin||"")!==String(env.ADMIN_PIN)) return fail("Incorrect admin PIN.",401);
    const token=id()+id(); await env.DB.prepare("INSERT INTO admin_sessions(token,expires_at) VALUES(?,?)").bind(token,Date.now()+12*60*60*1000).run();
    return json({token});
   }
   if(path.startsWith("/api/rec-tv/admin/") && !await authorized(req,env)) return fail("Admin login required.",401);
   if(path==="/api/rec-tv/admin/videos" && req.method==="POST") {
    if(!env.MEDIA) return fail("Missing Cloudflare R2 binding: add an R2 bucket binding named MEDIA to enable video uploads. Chat does not require this binding.",503);
    const form=await req.formData(), file=form.get("video");
    if(!file || typeof file.stream!=="function") return fail("Upload a video in the 'video' field.");
    if(file.size>500*1024*1024) return fail("Video exceeds the 500 MB upload limit.",413);
    if(!String(file.type||"").startsWith("video/")) return fail("Only video files are accepted.");
    const videoId=id(), filename=safeName(file.name), key="videos/"+videoId;
    await env.MEDIA.put(key,file.stream(),{httpMetadata:{contentType:file.type||"application/octet-stream",cacheControl:"public, max-age=3600"}});
    await env.DB.prepare("INSERT INTO videos(id,filename,title,object_key,created_at) VALUES(?,?,?,?,?)").bind(videoId,filename,filename.replace(/\.[^.]+$/,""),key,Date.now()).run();
    return json({id:videoId,filename},201);
   }
   if(path==="/api/rec-tv/admin/queue" && req.method==="PUT") {
    const body=await req.json(); if(!Array.isArray(body.videoIds)) return fail("videoIds must be an array.");
    const all=await env.DB.prepare("SELECT id FROM videos").all(), valid=new Set((all.results||[]).map(v=>v.id));
    const ids=body.videoIds.filter(x=>valid.has(x));
    await env.DB.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('queue',?)").bind(JSON.stringify(ids)).run();
    return json({success:true});
   }
   const del=path.match(/^\/api\/rec-tv\/admin\/videos\/([^/]+)$/);
   if(del && req.method==="DELETE") {
    const video=await env.DB.prepare("SELECT object_key FROM videos WHERE id=?").bind(decodeURIComponent(del[1])).first();
    if(!video) return fail("Video not found.",404);
    await env.MEDIA.delete(video.object_key); await env.DB.prepare("DELETE FROM videos WHERE id=?").bind(decodeURIComponent(del[1])).run();
    return new Response(null,{status:204,headers:CORS});
   }
   if(path==="/api/rec-tv/chat" && req.method==="GET") {
    const after=Number(url.searchParams.get("after")||0);
    const {results=[]}=await env.DB.prepare("SELECT id,name,text,created_at AS createdAt FROM chat WHERE id>? ORDER BY id ASC LIMIT 100").bind(Number.isFinite(after)?after:0).all();
    return json({messages:results});
   }
   if(path==="/api/rec-tv/chat" && req.method==="POST") {
    const body=await req.json(), name=String(body.name||"Guest").trim().slice(0,32), message=String(body.text||"").trim().slice(0,500);
    if(!message) return fail("Message cannot be empty.");
    await env.DB.prepare("INSERT INTO chat(name,text,created_at) VALUES(?,?,?)").bind(name||"Guest",message,Date.now()).run();
    await env.DB.prepare("DELETE FROM chat WHERE created_at<?").bind(Date.now()-7*86400000).run();
    return json({success:true},201);
   }
   const media=path.match(/^\/media\/([^/]+)$/);
   if(media && req.method==="GET") {
    if(!env.MEDIA) return fail("Missing Cloudflare R2 binding: add an R2 bucket binding named MEDIA.",503);
    const video=await env.DB.prepare("SELECT object_key,filename FROM videos WHERE id=?").bind(decodeURIComponent(media[1])).first();
    if(!video) return fail("Video not found.",404);
    const range=req.headers.get("Range");
    let obj;
    if(range) {
      const match=range.match(/^bytes=(\d*)-(\d*)$/);
      if(!match) return new Response(null,{status:416,headers:CORS});
      const sizeHead=await env.MEDIA.head(video.object_key); if(!sizeHead) return fail("Media not found.",404);
      const size=sizeHead.size, start=match[1]?Number(match[1]):0, end=match[2]?Math.min(Number(match[2]),size-1):size-1;
      if(start>=size || end<start) return new Response(null,{status:416,headers:{...CORS,"Content-Range":`bytes */${size}` }});
      obj=await env.MEDIA.get(video.object_key,{range:{offset:start,length:end-start+1}});
      const headers=new Headers(CORS); headers.set("Content-Type",obj.httpMetadata?.contentType||"video/mp4"); headers.set("Content-Disposition",'inline; filename="'+safeName(video.filename)+'"'); headers.set("Accept-Ranges","bytes"); headers.set("Content-Range",`bytes ${start}-${end}/${size}`); headers.set("Content-Length",String(end-start+1)); if(obj.httpMetadata?.cacheControl) headers.set("Cache-Control",obj.httpMetadata.cacheControl);
      return new Response(obj.body,{status:206,headers});
    }
    obj=await env.MEDIA.get(video.object_key); if(!obj) return fail("Media not found.",404);
    const headers=new Headers(CORS); headers.set("Content-Type",obj.httpMetadata?.contentType||"video/mp4");headers.set("Content-Disposition",'inline; filename="'+safeName(video.filename)+'"');headers.set("Accept-Ranges","bytes"); headers.set("Content-Length",String(obj.size)); if(obj.httpMetadata?.cacheControl)headers.set("Cache-Control",obj.httpMetadata.cacheControl);
    return new Response(obj.body,{headers});
   }
   if(path==="/") return json({service:"Rec TV API",status:"online",routes:["GET /api/rec-tv/state","POST /api/rec-tv/admin/login","POST /api/rec-tv/admin/videos","DELETE /api/rec-tv/admin/videos/:id","PUT /api/rec-tv/admin/queue","GET/POST /api/rec-tv/chat","GET /media/:id"]});
   return fail("Not found.",404);
  } catch(e) { return fail("Server error: "+String(e?.message||e),500); }
 }
};