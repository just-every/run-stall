import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { build } from 'esbuild';
import { randomBytes,randomUUID } from 'node:crypto';
import { mkdtemp,readFile,readdir,rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve,join } from 'node:path';
import assert from 'node:assert/strict';
import { clockHeader,clockModule } from './clock.mjs';
// Resend, and a stand-in for the managed relay.
const mailHosts=['api.resend.com','mail-relay.example.test'];
/** The shop's own src/branding.json with a market, as an adapted checkout would carry. */
const marketBranding=(root,market)=>({name:'market-branding',setup:build=>build.onLoad({filter:/src\/branding\.json$/},async()=>({loader:'json',contents:JSON.stringify({...JSON.parse(await readFile(join(root,'src/branding.json'),'utf8')),market})}))});
export async function installation({bindings={},outboundService,mailResponse,source=resolve('.'),entry,assets,port:requestedPort=0,base='/api/stall',origin:requestedOrigin,built=false,claimOwner,throughMigration,clock,market,onProgress=()=>{}}={}) {
 const root=source;
 onProgress('bundle');
 const bundled=built?null:await build({entryPoints:[entry??join(root,'tests/api/worker.ts')],nodePaths:[resolve('node_modules')],bundle:true,write:false,format:'esm',platform:'neutral',target:'es2022',external:['node:*','cloudflare:*'],loader:{'.css':'text','.svg':'text'},...(market?{plugins:[marketBranding(root,market)]}:{})});
 const setup=randomBytes(32).toString('hex'),key=randomBytes(32).toString('hex'),secret=randomBytes(32).toString('hex');
 const messages=[];
 // Fake only the external mail boundary; Pier remains the real pinned Worker.
 const mailEdge=async request=>{
  const {hostname}=new URL(request.url);
  if(mailHosts.includes(hostname)) {
   const message=await request.json();
   messages.push(message);return await mailResponse?.(message)??(hostname===mailHosts[0]?Response.json({id:randomUUID()}):Response.json({messageId:null},{status:202}));
  }
  // Node fetch supplies its own framing when forwarding the workerd request.
  const headers=Object.fromEntries([...request.headers].filter(([name])=>!['connection','transfer-encoding','content-length','host','expect'].includes(name)));
  const response=await fetch(request.url,{method:request.method,headers,...(['GET','HEAD'].includes(request.method)?{}:{body:await request.arrayBuffer()})});
  return new Response(await response.arrayBuffer(),{status:response.status,headers:Object.fromEntries(response.headers)});
 };
 let port=requestedPort;
 if(built&&!port) {
  const socket=createServer();
  await new Promise((resolve,reject)=>socket.once('error',reject).listen(0,'127.0.0.1',resolve));
  port=socket.address().port;
  await new Promise(resolve=>socket.close(resolve));
 }
 const origin=requestedOrigin??(built?`https://127.0.0.1:${port}`:'https://stall-'+randomUUID()+'.test');
 const server=join(root,'dist/server');
 const chunks=built?(await readdir(join(server,'assets'),{recursive:true})).filter(file=>file.endsWith('.js')):[];
 const worker=built?{
  modulesRoot:server,
  modules:[...(clock?[{type:'ESModule',path:join(server,'clock.js'),contents:clockModule('./index.js')}]:[]),...['index.js',...chunks.map(file=>join('assets',file))].map(file=>({type:'ESModule',path:join(server,file)}))],
  assets:{directory:join(root,'dist/client'),binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}},
 }:{upstream:origin,script:bundled.outputFiles[0].text,...(assets?{assets:{directory:assets,binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true}}}:{})};
 const options=withSetup=>convertV4MiniflareOptions({host:'127.0.0.1',https:built,port,modules:true,...worker,compatibilityDate:'2026-09-08',compatibilityFlags:['nodejs_compat'],d1Databases:['DB'],bindings:{AUTH_LOCAL:'false',AUTH_ORIGIN:origin,OWNER_EMAIL:'owner@example.test',SESSION_SECRET:secret,...(withSetup?{SETUP_TOKEN:setup}:{}),MAIL_PROVIDER:'resend',MAIL_API_KEY:'test-network-edge',MAIL_FROM:'auth@example.test',RER_DEV_KEY:key,...(typeof bindings==='function'?bindings(origin):bindings)},outboundService:async request=>{if(mailHosts.includes(new URL(request.url).hostname))return mailEdge(request);return outboundService?outboundService(request):mailEdge(request)}});
 
 const directory=await mkdtemp(join(tmpdir(),'stall-api-'));
 let mf;
 try {
  mf=new Miniflare({...options(true),resourcePersistencePath:directory});
  await mf.ready;onProgress('runtime ready');
  let db=await mf.getD1Database('DB');
  const migrations=(await readdir(join(root,'migrations/core'))).filter(file=>file.endsWith('.sql')).sort();
  if(throughMigration) assert.ok(migrations.includes(throughMigration),'requested migration exists');
  if(built) await db.prepare('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)').run();
  for(const file of migrations) {
   const statements=unstable_splitSqlQuery(await readFile(join(root,'migrations/core',file),'utf8')).map(sql=>db.prepare(sql));
   if(built) statements.push(db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(file));
   await db.batch(statements);
   if(file===throughMigration) break;
  }
  onProgress('migrations ready');
  let cookie='';
  const request=(path,{method='GET',body,as=cookie,headers={}}={})=>mf.dispatchFetch(origin+path,{method,redirect:'manual',headers:{origin,host:new URL(origin).host,'content-type':'application/json',...(clock?{[clockHeader]:clock()}:{}),...(as?{cookie:as}:{}),...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});
  onProgress('bootstrap');
  const boot=claimOwner?await claimOwner({request,origin}):await request('/auth/bootstrap',{method:'POST',body:{token:setup,displayName:'Supplier'}});assert.equal(boot.status,303,boot.status===303?'':await boot.text());
  onProgress('bootstrap ready');
  cookie=boot.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  if(claimOwner) {
   // Hosted setup retires the setup binding after the signed owner claim.
   await mf.setOptions({...options(false),resourcePersistencePath:directory});
   db=await mf.getD1Database('DB');
  }
  const api=async(path,body,opts={})=>{
   const response=await request(path,{...(body===undefined?{}:{method:'POST',body}),...opts});const value=await response.json();
   if(opts.status!==undefined) assert.equal(response.status,opts.status,JSON.stringify(value)); else assert.ok(response.ok,JSON.stringify(value));
   return value;
  };
  const command=async(type,payload,opts={})=>{
   const value=await api(base+'/commands',{type,payload,...(base==='/api/pier'?{commandId:opts.commandId??randomUUID()}:{})},opts);return opts.status&&opts.status>=400?value:value.result;
  };
  const signIn=async(email,role='member')=>{
   await api('/auth/invite',{email,displayName:'Trade buyer',role,returnTo:'/app'},{status:202});
   {
    const message=messages.findLast(message=>JSON.stringify(message.to).includes(email));
    const link=new URL(message?.text?.match(/https?:\/\/[^\s<>]+\/auth\/confirm\?token=[^\s<>]+/)?.[0] ?? message?.html?.match(/href="([^"]*\/auth\/confirm\?token=[^"]+)"/)?.[1]?.replaceAll('&amp;','&'));
    const confirmed=await request('/auth/confirm',{method:'POST',as:'',body:{token:link.searchParams.get('token')}});
    assert.equal(confirmed.status,303);
    return confirmed.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
   }
   throw Error('Invitation did not produce a usable sign-in link');
  };
  const forward=async incoming=>{const url=new URL(incoming.url);return request(url.pathname+url.search,{method:incoming.method,as:incoming.headers.get('cookie')??'',headers:Object.fromEntries(incoming.headers),...(!['GET','HEAD'].includes(incoming.method)?{body:await incoming.json()}:{})})};
  async function restart() {
   await mf.dispose();
   // The origin names this port, so the shop comes back on it. Something else may hold it for a moment.
   for(let tries=40;;tries--) {
    mf=new Miniflare({...options(false),resourcePersistencePath:directory});
    try { await mf.ready;break }
    catch(error) { await mf.dispose().catch(()=>{});if(!tries||error.code!=='ERR_ADDRESS_IN_USE') throw error;await new Promise(resolve=>setTimeout(resolve,250)) }
   }
   db=await mf.getD1Database('DB');
  }
  return {get mf(){return mf},get db(){return db},restart,origin,cookie,messages,request,api,command,signIn,forward,async close(){await mf.dispose();await rm(directory,{recursive:true,force:true})}};
 }catch(error){try{await mf?.dispose()}finally{await rm(directory,{recursive:true,force:true})}throw error}
}
export async function archive(h) {
 const {id}=await h.api('/api/stall/portability/exports',{});
 let status;do{status=await h.api(`/api/stall/portability/exports/${id}/advance`,{})}while(status.phase!=='complete');
 const response=await h.request(`/api/stall/portability/exports/${id}/download`);assert.equal(response.status,200);
 return (await response.text()).trim().split('\n').map(line=>JSON.parse(line));
}
export async function restore(h,lines,{status=200,laterJournal}={}) {
 const {id}=await h.api('/api/stall/portability/imports',{manifest:lines[0],confirmed:true});
 for(const part of lines.filter(x=>x.kind==='part')) await h.api(`/api/stall/portability/imports/${id}/parts/${part.index}`,part,{method:'PUT'});
 return h.api(`/api/stall/portability/imports/${id}/finalize`,{contentHash:lines.at(-1).contentHash,archiveHash:lines.at(-1).archiveHash,...(laterJournal?{laterJournal}:{})},{status});
}
