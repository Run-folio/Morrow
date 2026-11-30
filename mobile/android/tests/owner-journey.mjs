// Exercise the actual auth configuration and trip handlers with disposable accounts in private PostgreSQL.
// Usage: node mobile/android/tests/owner-journey.mjs [dependency-project] [base-migrations-dir] [postgres-bin]
// No test session shortcuts, HTTP provider calls, existing database instances, or dotenv files.
import assert from "node:assert/strict";
import {verifyPersonalPlanRoute} from "./personal-plan-journey.mjs";
import {verifyAndroidHandoff} from "./qa-grant.mjs";
import {verifyMobileActivities} from "./activity-journey.mjs";
import {verifyTransportMark} from "./transport-mark-journey.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
const root=process.cwd(), dependencyProject=resolve(process.argv[2]||root), migrations=resolve(process.argv[3]||"db/migrations");
const nativeJsonJar=process.env.TRANSPORT_JSON_JAR?resolve(process.env.TRANSPORT_JSON_JAR):null;
const pgBin=process.argv[4]||"/opt/homebrew/opt/postgresql@18/bin";
const require=createRequire(join(dependencyProject,"package.json"));
const {Pool}=require("pg"), {build}=require("esbuild");
const migrationsNeeded=["0001_easyt_foundation.sql","0009_better_auth.sql","0011_easyt_leg_endpoints.sql","0013_easyt_leg_end_endpoint.sql"];
for(const file of migrationsNeeded) assert.ok(existsSync(join(migrations,file)),"Supply the project’s base migrations directory.");
const personalPlanMigration=join(root,"db/migrations/0019_morrovia_personal_plan_receipts.sql");
const tmp=mkdtempSync("/tmp/morro-android-owner-"),socket=join(tmp,"socket"),pg=join(tmp,"pg");mkdirSync(socket,{mode:0o700});
for(const key of Object.keys(process.env)) if(!["PATH","HOME","TMPDIR","SystemRoot","LANG","LC_ALL"].includes(key))delete process.env[key];
const pgCommand=(bin,args)=>execFileSync(join(pgBin,bin),args,{stdio:"pipe"});
const origin="https://staging.morrovia.com";
const ctx=new AsyncLocalStorage();let started=false,pool;const appPools=[];
try{
 pgCommand("initdb",["-D",pg,"-U","morro_test","--no-locale","--encoding=UTF8","--auth-local=trust","--auth-host=reject"]);
 pgCommand("pg_ctl",["-D",pg,"-l",join(tmp,"db.log"),"-o",`-k ${socket} -p 5432 -c listen_addresses='' -c unix_socket_permissions=0700`,"-w","start"]);started=true;
 const url="postgresql://morro_test@localhost/postgres?host="+encodeURIComponent(socket);
 Object.assign(process.env,{DATABASE_URL:url,BETTER_AUTH_URL:origin,NEXT_PUBLIC_APP_URL:origin,BETTER_AUTH_SECRET:randomBytes(48).toString("hex"),MORROVIA_ANDROID_QA_CERT_SHA256:randomBytes(32).toString("hex").match(/../g).join(":"),MORROVIA_ANDROID_STAGING_HANDOFF:"1",MORROVIA_ENVIRONMENT:"staging",NODE_ENV:"test"});
 pool=new Pool({host:socket,database:"postgres",user:"morro_test",max:4});
 for(const file of migrationsNeeded)await pool.query(readFileSync(join(migrations,file),"utf8"));
 await pool.query(readFileSync(join(root,"db/migrations/0016_morrovia_viator_budget.sql"),"utf8"));
 await pool.query(readFileSync(personalPlanMigration,"utf8"));
 await pool.query(readFileSync(join(root,"db/migrations/0020_morrovia_mobile_activity_receipts.sql"),"utf8"));
 await pool.query(readFileSync(join(root,"db/migrations/0021_morrovia_mobile_stay_receipts.sql"),"utf8"));
 await pool.query(readFileSync(join(root,"db/migrations/0022_morrovia_mobile_transport_receipts.sql"),"utf8"));
 const query=(ss,...values)=>({text:ss.map((s,i)=>s+(i<values.length?"$"+(i+1):"")).join(""),values});
 const sql=async(...args)=>(await pool.query(query(...args))).rows;
 sql.transaction=async(fn)=>{const c=await pool.connect();try{await c.query("BEGIN");const rows=[];for(const q of fn(query))rows.push((await c.query(q)).rows);await c.query("COMMIT");return rows;}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}};
 globalThis.__ownerQa={sql,headers:()=>ctx.getStore(),Pool:class extends Pool {constructor(opts){super(opts);appPools.push(this);}}};
 globalThis.fetch=async()=>{throw Error("External network forbidden in local owner journey");};
 const out=join(tmp,"qa.cjs");
 await build({stdin:{contents:`
 export {getAuth} from './auth.config';
 export {GET as consentGet,POST as consentPost} from './app/journey/android/authorize/route';
 export {GET as complete} from './app/mobile/android/complete/route';
 export {GET as association} from './app/.well-known/assetlinks.json/route';
 export {PATCH as editPersonalPlan} from './app/api/mobile/v1/trips/[tripId]/personal-plans/[planId]/route';
 export {POST as personalPlan} from './app/api/mobile/v1/trips/[tripId]/personal-plans/route';
 export {GET as overview} from './app/api/mobile/v1/trips/[tripId]/overview/route';
 export {GET as transport} from './app/api/mobile/v1/trips/[tripId]/transport/route';
 export {POST as markTransport} from './app/api/mobile/v1/trips/[tripId]/transport/mark/route';
 export {GET as routeMap} from './app/api/mobile/v1/trips/[tripId]/route-map/route';
 export {GET as stays} from './app/api/mobile/v1/trips/[tripId]/stays/route';
 export {POST as stayChoices} from './app/api/mobile/v1/trips/[tripId]/stays/candidates/route';
 export {POST as planStay} from './app/api/mobile/v1/trips/[tripId]/stays/plan/route';
 export {POST as mobileActivities} from './app/api/mobile/v1/trips/[tripId]/activities/route';
 export {POST as addActivity} from './app/api/mobile/v1/trips/[tripId]/days/[dayId]/activities/route';
 export {mintMobileActivitySelection} from './lib/easyt/mobile/activity-selection';
 export {POST as create} from './app/api/mobile/v1/trips/draft/route';
 export {POST as promote} from './app/api/easyt/trips/[tripId]/promote/route';
 export {GET as open,PUT as update} from './app/api/easyt/trips/[tripId]/route';
 export {GET as list} from './app/api/easyt/trips/route';
 `,resolveDir:root,loader:"ts"},bundle:true,outfile:out,format:"cjs",platform:"node",logLevel:"silent",plugins:[{name:"local-pg-and-request",setup(b){
 b.onResolve({filter:/^pg$/},()=>({path:"pg",namespace:"qa"}));
 b.onResolve({filter:/^server-only$/},()=>({path:"empty",namespace:"qa"}));
 b.onResolve({filter:/^next\/headers$/},()=>({path:"headers",namespace:"qa"}));
 b.onLoad({filter:/.*/,namespace:"qa"},({path})=>({contents:path==="headers"?"export async function headers(){return globalThis.__ownerQa.headers();}":path==="pg"?"export const Pool=globalThis.__ownerQa.Pool;":"",loader:"js"}));
 b.onLoad({filter:/\/lib\/easyt\/database\.ts$/},()=>({contents:"export const getEasyTDatabase=()=>globalThis.__ownerQa.sql;",loader:"js"}));
 b.onResolve({filter:/^[^./]/},(a)=>{if(a.path.startsWith("@/")||a.path.startsWith("node:"))return;return {path:require.resolve(a.path),external:true};});
 }}]});
 const api=require(out), auth=api.getAuth();
 function req(path,method,body,headers={}){return new Request(origin+path,{method,headers:{origin,"content-type":"application/json",...headers},...(body?{body:JSON.stringify(body)}:{})});}
 const handle=(fn,r,id,planId,dayId)=>ctx.run(r.headers,()=>fn(r,{params:Promise.resolve({tripId:id,...(planId?{planId}:{}),...(dayId?{dayId}:{})})}));
 async function account(label){
  const email=label+"@example.invalid",password=randomBytes(24).toString("hex");
  const add=await auth.handler(req("/api/auth/sign-up/email","POST",{name:label,email,password}));assert.equal(add.status,200,"fixture account signup");
  const sign=await auth.handler(req("/api/auth/sign-in/email","POST",{email,password}));assert.equal(sign.status,200);
  const setCookie=sign.headers.getSetCookie().find(s=>s.startsWith("__Secure-better-auth.session_token="));const cookie=setCookie?.split(";")[0];assert.ok(cookie,"Better Auth signed secure cookie");
  const session=await auth.handler(req("/api/auth/get-session","GET",null,{cookie}));assert.equal(session.status,200);
  const owner=(await session.json()).user.id;
  const signAgain=async()=>{const another=await auth.handler(req("/api/auth/sign-in/email","POST",{email,password}));assert.equal(another.status,200);const sc=another.headers.getSetCookie().find(s=>s.startsWith("__Secure-better-auth.session_token="));return {cookie:sc.split(";")[0],owner};};
  return {cookie,setCookie,owner,signAgain};
 }
 const a=await account("first"), b=await account("second");
 const id="trip-"+randomUUID(), make=(code,name,n)=>({canonicalPlaceId:code,name,country:"Japan",coordinates:code==="osaka"?[135.5023,34.6937]:[139.6917,35.6895],nights:n});
 const draftRes=await handle(api.create,req("/api/mobile/v1/trips/draft","POST",{id,travellers:2,startDate:"2027-03-03",endDate:"2027-03-09",stops:[make("tokyo","Tokyo",2),make("osaka","Osaka",2),make("tokyo","Tokyo",2)]}),id);
 assert.equal(draftRes.status,200);const {trip:draft}=await draftRes.json();assert.equal(draft.ownerId,null);
 // The native device receives a fresh, separately revocable cookie, never the browser's session.
 const verifier=randomBytes(32).toString("base64url"),state=randomBytes(32).toString("base64url"),challenge=createHash("sha256").update(verifier).digest("base64url");
 const begin=await auth.handler(req("/api/auth/android/exchange","POST",{code:randomBytes(32).toString("base64url"),state,code_verifier:verifier}));
 assert.equal(begin.status,400,"Opt-in handoff endpoint exists and refuses an unissued code.");
 await verifyAndroidHandoff({api,auth,a,b,req,pool,account});
 const path="/api/easyt/trips/"+id;
 const save=(user,doc,expected=user.owner)=>handle(api.promote,req(path+"/promote","POST",doc,{cookie:user.cookie,"x-morrovia-expected-owner":expected}),id);
 const open=(user)=>handle(api.open,req(path,"GET",null,user?{cookie:user.cookie}:{}),id);
 const update=(user,doc)=>handle(api.update,req(path,"PUT",doc,{cookie:user.cookie,"x-morrovia-expected-owner":user.owner}),id);
 assert.equal((await open(null)).status,401);
 assert.equal((await save(b,draft,a.owner)).status,403);
 const p=await save(a,draft);assert.equal(p.status,201,"insert-only promotion succeeds");
 const {trip:canonical}=await p.json();assert.equal(canonical.ownerId,a.owner);
 const retry=await save(a,draft);assert.equal(retry.status,200);assert.equal((await retry.json()).outcome,"already-canonical");
 const opened=await open(a);assert.equal(opened.status,200);const saved=(await opened.json()).trip;
 assert.equal(saved.id,id);assert.equal(saved.ownerId,a.owner);assert.deepEqual(saved.stops.map(s=>s.id),canonical.stops.map(s=>s.id));assert.equal(new Set(saved.stops.map(s=>s.id)).size,3);
 assert.equal((await open(b)).status,404);
 const snapshotPath=`/api/mobile/v1/trips/${id}/transport`;
 const transport=(session,expectedOwner)=>handle(api.transport,req(snapshotPath,"GET",null,{...(session?{cookie:session.cookie}:{}),...(expectedOwner?{"x-morrovia-expected-owner":expectedOwner}:{})}),id);
 assert.equal((await transport(null)).status,401);
 assert.equal((await transport(a,b.owner)).status,403);
 assert.equal((await transport(a)).status,403);
 assert.equal((await transport(b,b.owner)).status,404);
 assert.equal((await handle(api.transport,new Request("https://morrovia.com"+snapshotPath,{headers:{cookie:a.cookie,"x-morrovia-expected-owner":a.owner}}),id)).status,404);
 const overviewPath=`/api/mobile/v1/trips/${id}/overview`;
 const overview=(session,expectedOwner)=>handle(api.overview,req(overviewPath,"GET",null,{...(session?{cookie:session.cookie}:{}),...(expectedOwner?{"x-morrovia-expected-owner":expectedOwner}:{})}),id);
 assert.equal((await overview(null)).status,401);assert.equal((await overview(a,b.owner)).status,403);
 assert.equal((await overview(a)).status,403);assert.equal((await overview(b,b.owner)).status,404);
 assert.equal((await handle(api.overview,new Request("https://morrovia.com"+overviewPath,{headers:{cookie:a.cookie,"x-morrovia-expected-owner":a.owner}}),id)).status,404);
 const savedOverview=await overview(a,a.owner);assert.equal(savedOverview.status,200);assert.equal(savedOverview.headers.get("Cache-Control"),"private, no-store");
 const overviewEnvelope=await savedOverview.json();assert.equal(overviewEnvelope.overview.revision,overviewEnvelope.trip.updatedAt);
 const openTransport=await transport(a,a.owner);
 assert.equal(openTransport.status,200);assert.equal(openTransport.headers.get("Cache-Control"),"private, no-store");
 const transportDocument=(await openTransport.json()).transport;assert.equal(transportDocument.revision,saved.updatedAt);
 const routeMapPath=`/api/mobile/v1/trips/${id}/route-map`;
 const readRouteMap=(session,expectedOwner)=>handle(api.routeMap,req(routeMapPath,"GET",null,{...(session?{cookie:session.cookie}:{}),...(expectedOwner?{"x-morrovia-expected-owner":expectedOwner}:{})}),id);
 assert.equal((await readRouteMap(null)).status,401);assert.equal((await readRouteMap(a,b.owner)).status,403);
 assert.equal((await readRouteMap(a)).status,403);assert.equal((await readRouteMap(b,b.owner)).status,404);
 assert.equal((await handle(api.routeMap,new Request("https://morrovia.com"+routeMapPath,{headers:{cookie:a.cookie,"x-morrovia-expected-owner":a.owner}}),id)).status,404);
 const savedRouteMap=await readRouteMap(a,a.owner);assert.equal(savedRouteMap.status,200);assert.equal(savedRouteMap.headers.get("Cache-Control"),"private, no-store");
 const mapDocument=(await savedRouteMap.json()).routeMap;
 assert.equal(mapDocument.revision,saved.updatedAt);assert.deepEqual(mapDocument.transport,transportDocument);
 assert.deepEqual(mapDocument.stops.map(stop=>[stop.id,stop.coordinates]),saved.stops.map(stop=>[stop.id,[stop.longitude,stop.latitude]]));
 assert.deepEqual(mapDocument.legs.map(leg=>leg.id),transportDocument.legs.map(leg=>leg.id));
 const staysPath=`/api/mobile/v1/trips/${id}/stays`;
 const fetchStays=(s,owner)=>handle(api.stays,req(staysPath,"GET",null,{...(s?{cookie:s.cookie}:{}),...(owner?{"x-morrovia-expected-owner":owner}:{})}),id);
 assert.equal((await fetchStays(null)).status,401);assert.equal((await fetchStays(a,b.owner)).status,403);
 assert.equal((await fetchStays(a)).status,403);assert.equal((await fetchStays(b,b.owner)).status,404);
 assert.equal((await handle(api.stays,new Request("https://morrovia.com"+staysPath,{headers:{cookie:a.cookie,"x-morrovia-expected-owner":a.owner}}),id)).status,404);
 const staysReply=await fetchStays(a,a.owner);assert.equal(staysReply.status,200);assert.equal(staysReply.headers.get("Cache-Control"),"private, no-store");
 assert.equal((await staysReply.json()).stays.revision,saved.updatedAt);
 await verifyMobileActivities({api,a,b,req,handle,pool,trip:saved});
 await verifyTransportMark({api,a,b,req,handle,pool,trip:saved});
 const list=await handle(api.list,req("/api/easyt/trips","GET",null,{cookie:a.cookie}),id);assert.deepEqual((await list.json()).trips.map(t=>t.id),[id]);
 const edit=await update(a,{...saved,title:"My revised Japan trip"});assert.equal(edit.status,200);const changed=(await edit.json()).trip;assert.notEqual(changed.updatedAt,saved.updatedAt);
 assert.equal((await update(a,{...saved,title:"Older revision"})).status,409);assert.equal((await (await open(a)).json()).trip.title,changed.title);
 await verifyPersonalPlanRoute({api,a,b,req,handle,open,update,pool,id,trip:changed});
 // Exercise the compiled production Java transport against these same handlers. Only the test
 // JVM redirects URLs; the installed Android application still rejects non-HTTPS origins.
 const nativeId="trip-"+randomUUID();let droppedPlanAck=false,droppedEditAck=false,droppedActivityAck=false,droppedStayAck=false,droppedTransportMark=false,osmRequests=0,guestSearches=0;
 process.env.VIATOR_API_ENV="sandbox";process.env.VIATOR_API_KEY_SANDBOX="disposable-synthetic-key";
 const fallbackFetch=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  const target=new URL(String(url));
  if(target.origin!=="https://overpass.kumi.systems"||target.pathname!=="/api/interpreter")return fallbackFetch(url,options);
  const query=target.searchParams.get("data")??"";assert.match(query,/tourism/);
  assert.doesNotMatch(query,new RegExp(`${nativeId}|${a.owner}|2027-03|${b.owner}`));osmRequests++;
  const osaka=query.includes("135.5023");
  assert.ok(osaka||query.includes("139.6917"));
  return Response.json({elements:osaka?
   [{id:4123,type:"node",lat:34.696,lon:135.518,tags:{name:"Osaka East Guesthouse",tourism:"guest_house","addr:city":"Osaka"}},
    {id:4124,type:"node",lat:34.689,lon:135.51,tags:{name:"Osaka South Hotel",tourism:"hotel","addr:city":"Osaka"}}]:
   [{id:5123,type:"node",lat:35.69,lon:139.71,tags:{name:"Tokyo Alternative Hotel",tourism:"hotel","addr:city":"Tokyo"}}]});
 };
 const gateway=createServer(async (request,response)=>{
  try{
   const chunks=[];for await (const chunk of request)chunks.push(chunk);
   const url=new URL(request.url,origin),h=new Headers();
   for(const name of ["content-type","origin","x-morrovia-expected-owner","cookie"])if(typeof request.headers[name]==="string")h.set(name,request.headers[name]);
   const r=new Request(url,{method:request.method,headers:h,...(chunks.length?{body:Buffer.concat(chunks)}:{})});
   const path=url.pathname,base="/api/easyt/trips",p=base+"/"+nativeId;
   if(path==="/api/journey-geocode"&&r.method==="GET"){
    assert.equal(url.searchParams.get("place"),"Tokyo");assert.equal(url.searchParams.get("mode"),"autocomplete");
    assert.equal(h.has("cookie"),false);assert.equal(h.has("x-morrovia-expected-owner"),false);guestSearches++;
    response.writeHead(200,{"Content-Type":"application/json"});
    response.end(JSON.stringify({candidates:[{...make("tokyo","Tokyo",2),routability:"direct_destination"}]}));return;
   }
   const nativePersonalPlan=path===`/api/mobile/v1/trips/${nativeId}/personal-plans`&&r.method==="POST";
   const editBase=`/api/mobile/v1/trips/${nativeId}/personal-plans/`;
   const editedId=r.method==="PATCH"&&path.startsWith(editBase)?path.slice(editBase.length):null;
   const mobileBase=`/api/mobile/v1/trips/${nativeId}`;
   const activityDay=r.method==="POST"&&path.startsWith(mobileBase+"/days/")?path.match(/\/days\/([A-Za-z0-9_.:-]+)\/activities$/)?.[1]:null;
   const mappedStayPlan=r.method==="POST"&&path===mobileBase+"/stays/plan";
   const nativeTransportMark=r.method==="POST"&&path===mobileBase+"/transport/mark";
   const fn=nativeTransportMark?api.markTransport:mappedStayPlan?api.planStay:path===mobileBase+"/stays/candidates"&&r.method==="POST"?api.stayChoices:activityDay?api.addActivity:path===mobileBase+"/activities"&&r.method==="POST"?api.mobileActivities:editedId?api.editPersonalPlan:nativePersonalPlan?api.personalPlan:path===mobileBase+"/overview"&&r.method==="GET"?api.overview:path===mobileBase+"/transport"&&r.method==="GET"?api.transport:path===mobileBase+"/route-map"&&r.method==="GET"?api.routeMap:path===mobileBase+"/stays"&&r.method==="GET"?api.stays:path==="/api/mobile/v1/trips/draft"&&r.method==="POST"?api.create:path===p+"/promote"&&r.method==="POST"?api.promote:path===p&&r.method==="GET"?api.open:path===p&&r.method==="PUT"?api.update:path===base&&r.method==="GET"?api.list:null;
   const authPath=["/api/auth/android/exchange","/api/auth/get-session","/api/auth/sign-out"].includes(path);
   let ret;
   // After losing the first authoritative Add response, verify that an expired
   // listing proof cannot prevent an exact already-persisted receipt lookup.
   const clock=Date.now;
   try{
    if(activityDay&&droppedActivityAck||mappedStayPlan&&droppedStayAck)Date.now=()=>clock()+660_000;
    ret=fn?await handle(fn,r,nativeId,editedId,activityDay):authPath?await auth.handler(r):new Response(null,{status:404});
   }finally{Date.now=clock;}
   if(nativePersonalPlan&&ret.status===201&&!droppedPlanAck){droppedPlanAck=true;response.destroy();return;}
   if(editedId&&ret.status===200&&!droppedEditAck&&(await ret.clone().json()).outcome==="updated"){
    droppedEditAck=true;response.destroy();return;
   }
   if(activityDay&&ret.status===201&&!droppedActivityAck){droppedActivityAck=true;response.destroy();return;}
   if(mappedStayPlan&&ret.status===201&&!droppedStayAck){droppedStayAck=true;response.destroy();return;}
   if(nativeTransportMark&&ret.status===201&&!droppedTransportMark){droppedTransportMark=true;response.destroy();return;}
   const cookies=ret.headers.getSetCookie();response.writeHead(ret.status,{"Content-Type":"application/json","Cache-Control":ret.headers.get("cache-control")??"no-store",...(cookies.length?{"Set-Cookie":cookies}:{})});response.end(Buffer.from(await ret.arrayBuffer()));
  }catch{response.writeHead(500);response.end();}
 });
 await new Promise((resolve,reject)=>{gateway.once("error",reject);gateway.listen(0,"127.0.0.1",resolve);});
 let runner;
 try{
  const classes=join(tmp,"java");mkdirSync(classes);
  const jp="mobile/android/app/src/main/java/com/morrovia/android";
  execFileSync("javac",["--release","17","-d",classes,jp+"/ApiContract.java",jp+"/MorroviaApi.java",jp+"/BrowserGrant.java","mobile/android/tests/NativeOwnerJourney.java"],{stdio:"pipe"});
  runner=spawn("java",["-Dsun.net.http.allowRestrictedHeaders=true","-cp",classes,"com.morrovia.android.NativeOwnerJourney",String(gateway.address().port)],{stdio:["pipe","pipe","inherit"],timeout:30000});
  const exited=new Promise((resolve,reject)=>{runner.once("error",reject);runner.once("close",resolve);});
  const messages=createInterface({input:runner.stdout});let saw=[],nativeStoredTrip,nativeCommand,nativeEdit,nativeRouteMap,nativeTransport,nativeActivityTarget,nativeActivityBody,nativeActivityAck,nativeActivityCatalog,nativeStays,nativeStaysRevision,nativeStayScope,nativeStayBody,nativeStayAck,nativeStayChoices,nativePreStay,nativeBeforeMark,nativeMarkMap,nativeMark,nativeMarkAck,nativeMarkedTransport,nativeMarkedMap;
  // Disposable values only, over stdin (not command-line flags, files or output).
  runner.stdin.write([nativeId,JSON.stringify({id:nativeId,travellers:2,startDate:"2027-03-03",endDate:"2027-03-09",stops:[make("tokyo","Tokyo",2),make("osaka","Osaka",2),make("tokyo","Tokyo",2)]})].join("\n")+"\n");
  let signins=0;
  for await(const msg of messages){const sep=msg.indexOf(" "),step=msg.slice(0,sep);
   if(step==="AUTHORIZE"){
    const url=new URL(msg.slice(sep+1));assert.equal(url.origin,origin);assert.equal(url.pathname,"/journey/android/authorize");const user=[a,b][signins++];assert.ok(user);
    const get=await api.consentGet(new Request(url,{headers:{cookie:user.cookie}}));assert.equal(get.status,200);
    const form=(await get.text()).match(/name="consent" value="([^"]+)"/)?.[1];assert.ok(form);
    const post=new Request(origin+url.pathname,{method:"POST",headers:{cookie:user.cookie,origin,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({consent:form,state:url.searchParams.get("state"),code_challenge:url.searchParams.get("code_challenge")})});
    const answer=await api.consentPost(post);assert.equal(answer.status,200);
    const link=(await answer.text()).match(/href="(https:\/\/staging\.morrovia\.com\/mobile\/android\/complete#[^"]+)"/)?.[1];assert.ok(link);runner.stdin.write(link.replaceAll("&amp;","&")+"\n"+user.owner+"\n");continue;
   }

   const result=JSON.parse(msg.slice(sep+1));
   if(step==="OVERVIEW"){
    assert.equal(result.trip.ownerId,a.owner);assert.equal(result.overview.tripId,nativeId);
    assert.equal(result.overview.revision,result.trip.updatedAt);
    assert.equal(result.overview.durationDays,7);assert.equal(result.overview.overnightStops,3);assert.equal(result.overview.transfers,2);
    assert.deepEqual(result.overview.route.map(s=>s.name),["Tokyo","Osaka","Tokyo"]);
    assert.equal(new Set(result.overview.route.map(s=>s.id)).size,3);
    assert.equal(result.overview.progress.days.current,0);assert.equal(result.overview.progress.stays.current,0);
    saw.push(step);continue;
   }
   if(step==="TRANSPORT"){
    assert.equal(result.transport.tripId,nativeId);assert.equal(result.transport.legs.length,2);
    assert.deepEqual(result.transport.legs.map(l=>[l.from.name,l.to.name]),[["Tokyo","Osaka"],["Osaka","Tokyo"]]);
    assert.notEqual(result.transport.legs[0].from.id,result.transport.legs[1].to.id);
    nativeTransport=result.transport;
    saw.push(step);continue;
   }
   if(step==="ROUTE_MAP"){
    assert.deepEqual(result.routeMap.transport,nativeTransport);
    assert.deepEqual(result.routeMap.stops.map(s=>[s.name,s.coordinates]),[["Tokyo",[139.6917,35.6895]],["Osaka",[135.5023,34.6937]],["Tokyo",[139.6917,35.6895]]]);
    assert.deepEqual(result.routeMap.legs.map(l=>l.id),nativeTransport.legs.map(l=>l.id));
    nativeRouteMap=result.routeMap;
    saw.push(step);continue;
   }
   if(step==="ACTIVITIES"){
    assert.equal(result.state,"ready");assert.equal(result.availability,"not-checked");
    const [{id,selectionToken}]=result.activities;assert.equal(id,"DISPOSABLE-123");assert.match(selectionToken,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    const {dayId,...fields}=nativeActivityTarget;
    nativeActivityBody={...fields,operationId:randomUUID(),selectionToken};nativeActivityCatalog=result;
    const finalChar=selectionToken.at(-1)==="A"?"B":"A";
    runner.stdin.write([dayId,JSON.stringify(nativeActivityBody),JSON.stringify({...nativeActivityBody,selectionToken:selectionToken.slice(0,-1)+finalChar}),JSON.stringify({...nativeActivityBody,operationId:randomUUID()})].join("\n")+"\n");
    saw.push(step);continue;
   }
   if(step==="STAYS"){
    const model=result.stays;
    assert.equal(model.tripId,nativeId);assert.equal(model.revision,nativeStaysRevision);
    assert.deepEqual(model.stops.map(s=>[s.name,s.nights,s.stay?.name??null]),[["Tokyo",2,null],["Osaka",2,null],["Tokyo",2,"Second Tokyo guesthouse"]]);
    assert.equal(model.stops[2].stay.location,"East entrance");assert.equal(model.stops[2].stay.recordedBookingDetails,true);
    assert.equal(model.stops[2].stay.dateNeedsReview,false);assert.equal(model.unmatchedStayCount,1);
    assert.doesNotMatch(JSON.stringify(model),/CONFIRM-PRIVATE|example\.invalid|PRIVATE-STAY-NOTE/);
    nativeStays=model;saw.push(step);continue;
   }
   if(step==="STAY_CHOICES"){
    assert.equal(osmRequests,2,"only explicit empty-stop/protected-stop lookups reached the existing OSM lane");
    assert.equal(result.state,"ready");assert.deepEqual(result.center,[135.5023,34.6937]);
    assert.equal(result.candidates.length,2);
    const selected=result.candidates.find(row=>row.name==="Osaka East Guesthouse");assert.ok(selected?.selectionToken);
    assert.doesNotMatch(JSON.stringify(result.candidates.map(({selectionToken,...row})=>row)),/price|mapsUrl|inventory|availability/);
    nativeStayChoices=result;nativeStayBody={...nativeStayScope,travellers:2,operationId:randomUUID(),selectionToken:selected.selectionToken};
    runner.stdin.write([nativeStayBody,{...nativeStayBody,travellers:3},{...nativeStayBody,operationId:randomUUID()}].map(row=>JSON.stringify(row)).join("\n")+"\n");
    saw.push(step);continue;
   }
   if(step==="MARK_MAP"){
    const map=result.routeMap;assert.equal(map.revision,nativeBeforeMark.updatedAt);
    const eligible=map.transport.legs.find(row=>row.canMark&&map.legs.some(pin=>pin.id===row.id));
    assert.ok(eligible,"native map exposes a mark only for a planned passenger connection");
    nativeMarkMap=map;
    nativeMark={operationId:randomUUID(),expectedRevision:map.revision,legId:eligible.id,mode:eligible.mode,fromEndpointId:eligible.from.id,toEndpointId:eligible.to.id,departureDate:eligible.date};
    runner.stdin.end([nativeMark,{...nativeMark,departureDate:"2027-03-17"},{...nativeMark,operationId:randomUUID()}].map(row=>JSON.stringify(row)).join("\n")+"\n");
    saw.push(step);continue;
   }
   if(step==="MARK_FINAL"){
    const mark=result.transport.legs.find(row=>row.id===nativeMark.legId);
    assert.equal(result.transport.revision,nativeMarkAck.trip.updatedAt);assert.equal(mark.bookingState,"marked-by-you");assert.notEqual(mark.canMark,true);
    nativeMarkedTransport=result.transport;saw.push(step);continue;
   }
   if(step==="MARK_REOPEN_MAP"){
    assert.deepEqual(result.routeMap.transport,nativeMarkedTransport);
    assert.ok(result.routeMap.legs.some(pin=>pin.id===nativeMark.legId));
    nativeMarkedMap=result.routeMap;
    saw.push(step);continue;
   }
   const doc=result.trip;assert.equal(doc.id,nativeId);
   saw.push(step);
   if(step==="DRAFT"){assert.equal(doc.ownerId,null);runner.stdin.write(JSON.stringify(doc)+"\n");}
   else if(step==="OPEN"){
    assert.equal(doc.ownerId,a.owner);assert.equal(new Set(doc.stops.map(s=>s.id)).size,3);
    const first=doc.stops[0], last=doc.stops[2];
    const bookings=[{id:"legacy-reference-with-no-binding",type:"stay",title:"Tokyo old draft",date:first.arrivalDate,confirmation:null,url:null},
      {id:`stay-${last.id}`,type:"stay",title:"Second Tokyo guesthouse",date:last.arrivalDate,endDate:last.departureDate,confirmation:"CONFIRM-PRIVATE",url:"https://example.invalid/never-displayed",location:"East entrance",notes:["PRIVATE-STAY-NOTE"]}];
    const legs=doc.legs.map(leg=>({...leg,mode:"train"})); // Local saved passenger fixture; no provider service is contacted.
    runner.stdin.write(JSON.stringify({...doc,title:"Native edit",legs,brief:{...doc.brief,bookings,dayNotes:{1:["Disposable route note"]},customActivities:{1:["Disposable river walk"]}}})+"\n");
   }
   else if(step==="EDITED"){
    nativeStaysRevision=doc.updatedAt;
    const day=doc.planItems.find(row=>row.stopId===doc.stops[2].id);
    assert.ok(day);
    nativeCommand={id:randomUUID(),expectedRevision:doc.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date,title:"Disposable evening walk",startsAt:"18:30",location:"East gate",notes:"Bring a light"};
    runner.stdin.write([nativeCommand,{...nativeCommand,title:"Different same id"},{...nativeCommand,id:randomUUID(),title:"New stale id"}].map(x=>JSON.stringify(x)).join("\n")+"\n");
   }
   else if(step==="PLANNED"){
    assert.equal(droppedPlanAck,true);
    assert.equal(result.outcome,"already-saved");
    const {expectedRevision,...desired}=nativeCommand;
    assert.deepEqual(result.plan,desired);
    assert.deepEqual(doc.brief.personalPlans,[desired]);
    assert.ok(+new Date(doc.updatedAt)>+new Date(expectedRevision));
    const {id:planId,...p}=desired;
    nativeEdit={...p,operationId:randomUUID(),expectedRevision:doc.updatedAt,title:"Disposable evening hike",startsAt:"19:45",location:"North gate",notes:"Bring two lights"};
    runner.stdin.write([planId,...[nativeEdit,{...nativeEdit,title:"Reused command"},{...nativeEdit,operationId:randomUUID(),title:"Different stale command"}].map(x=>JSON.stringify(x))].join("\n")+"\n");
   }
   else if(step==="PERSONAL_EDIT"){
    assert.equal(droppedEditAck,true);
    assert.equal(result.outcome,"already-saved");
    const {operationId,expectedRevision,...desired}=nativeEdit;
    assert.equal(result.operationId,operationId);
    assert.deepEqual(result.plan,{...desired,id:nativeCommand.id});
    assert.deepEqual(doc.brief.personalPlans,[{...desired,id:nativeCommand.id}]);
    assert.ok(+new Date(doc.updatedAt)>+new Date(expectedRevision));
   }
   else if(step==="FINAL"){
    assert.equal(doc.title,"Native edit");
    const {operationId:_op,expectedRevision:_prior,...desired}=nativeEdit;
    assert.deepEqual(doc.brief.personalPlans,[{...desired,id:nativeCommand.id}]);
    nativeStoredTrip=doc;
    const day=doc.planItems.find(row=>row.stopId===doc.stops[2].id);assert.ok(day);
    nativeActivityTarget={expectedRevision:doc.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date};
    runner.stdin.write(JSON.stringify(nativeActivityTarget)+"\n");
   }
   else if(step==="ACTIVITY_ADD"){
    assert.ok(droppedActivityAck);assert.equal(result.outcome,"already-saved");assert.equal(result.operationId,nativeActivityBody.operationId);
    const idea=result.idea;assert.equal(idea.mobilePlacementOperationId,nativeActivityBody.operationId);
    assert.equal(idea.dayId,nativeActivityTarget.dayId);assert.equal(idea.stopId,nativeActivityTarget.stopId);assert.equal(idea.dayPart,null);
    assert.equal(idea.provider,"viator");assert.equal(idea.providerProductId,"DISPOSABLE-123");
    assert.deepEqual(doc.brief.personalPlans,nativeStoredTrip.brief.personalPlans);
    assert.equal(doc.brief.itineraryIdeas.filter(x=>x.id===idea.id).length,1);
    nativeActivityAck=result;
   }
   else if(step==="ACTIVITY_FINAL"){
    assert.deepEqual(doc.brief.itineraryIdeas,nativeActivityAck.trip.brief.itineraryIdeas);
    assert.deepEqual(doc.brief.personalPlans,nativeStoredTrip.brief.personalPlans);
    const day=doc.planItems.find(row=>row.id===nativeActivityTarget.dayId);assert.equal(day.notes.filter(x=>x==="Food and culture walk").length,1);
    const {rows}=await pool.query("select notes from easyt_plan_items where trip_id=$1 and id=$2",[nativeId,day.id]);
    assert.deepEqual(rows.map(row=>row.notes),[day.notes],"durable normalized calendar row agrees with repository JSON");
    const receipt=await pool.query("select operation_id,idea_id,product_id,intent_digest from morrovia_mobile_activity_receipts where owner_id=$1 and trip_id=$2",[a.owner,nativeId]);
    assert.equal(receipt.rowCount,1);assert.equal(receipt.rows[0].operation_id,nativeActivityBody.operationId);
    assert.equal(receipt.rows[0].idea_id,nativeActivityAck.idea.id);assert.equal(receipt.rows[0].product_id,"DISPOSABLE-123");
    assert.match(receipt.rows[0].intent_digest,/^[a-f0-9]{64}$/);
    nativePreStay=doc;
    const target=doc.stops[1],protectedStop=doc.stops[2];
    nativeStayScope={expectedRevision:doc.updatedAt,stopId:target.id,checkIn:target.arrivalDate,checkOut:target.departureDate};
    const choicesPath=`/api/mobile/v1/trips/${nativeId}/stays/candidates`;
    const lookup=(body)=>handle(api.stayChoices,req(choicesPath,"POST",body,{cookie:a.cookie,"x-morrovia-expected-owner":a.owner}),nativeId);
    assert.equal((await (await lookup(nativeStayScope)).json()).state,"disabled");assert.equal(osmRequests,0);
    process.env.MORROVIA_ANDROID_STAY_SEARCH="1";
    const empty=await lookup({...nativeStayScope,checkOut:"2027-03-15"});assert.equal(empty.status,409);assert.equal(osmRequests,0);
    const protectedResult=await lookup({expectedRevision:doc.updatedAt,stopId:protectedStop.id,checkIn:protectedStop.arrivalDate,checkOut:protectedStop.departureDate});
    assert.equal(protectedResult.status,200);assert.equal((await protectedResult.json()).candidates.some(row=>row.selectionToken),false);
    runner.stdin.write(JSON.stringify(nativeStayScope)+"\n");
   }
   else if(step==="STAY_PLAN"){
    assert.ok(droppedStayAck);assert.equal(result.outcome,"already-saved");assert.equal(result.operationId,nativeStayBody.operationId);
    assert.equal(result.stay.id,`stay-${nativeStayScope.stopId}`);assert.equal(result.stay.title,"Osaka East Guesthouse");
    assert.equal(result.stay.confirmation,null);assert.equal(result.stay.url,null);assert.equal(result.stay.mobileStayOperationId,nativeStayBody.operationId);
    assert.deepEqual([result.pin.longitude,result.pin.latitude],[135.518,34.696]);
    const protectedId=`stay-${nativePreStay.stops[2].id}`;
    assert.deepEqual(doc.brief.bookings.find(row=>row.id===protectedId),nativePreStay.brief.bookings.find(row=>row.id===protectedId));
    assert.deepEqual(doc.brief.itineraryIdeas,nativePreStay.brief.itineraryIdeas);assert.deepEqual(doc.brief.personalPlans,nativePreStay.brief.personalPlans);
    nativeStayAck=result;
   }
   else if(step==="STAY_FINAL"){
    assert.deepEqual(doc.brief.bookings,nativeStayAck.trip.brief.bookings);assert.deepEqual(doc.brief.mapPins,nativeStayAck.trip.brief.mapPins);
    assert.equal(osmRequests,2,"save and exact retry never call a provider");
    nativeBeforeMark=doc;process.env.MORROVIA_ANDROID_TRANSPORT_MARK="1";
   }
   else if(step==="MARK_ACK"){
    assert.ok(droppedTransportMark);assert.equal(result.outcome,"already-saved");assert.equal(result.operationId,nativeMark.operationId);
    assert.equal(result.bookingId,`transport-${nativeMark.legId}`);
    const mark=doc.brief.bookings.find(booking=>booking.id===result.bookingId);
    assert.equal(mark.travellerMarkedBooked,true);assert.equal(mark.mobileTransportDepartureDate,nativeMark.departureDate);
    assert.equal(mark.confirmation,null);assert.equal(mark.url,null);assert.equal(mark.date,null);
    assert.deepEqual(doc.brief.bookings.filter(booking=>booking.id!==result.bookingId),nativeBeforeMark.brief.bookings);
    assert.deepEqual(doc.brief.mapPins,nativeBeforeMark.brief.mapPins);
    nativeMarkAck=result;
   }
   else throw Error("Unexpected native test step");
  }
  assert.equal(await exited,0);assert.equal(signins,2);assert.deepEqual(saw,["DRAFT","OVERVIEW","TRANSPORT","ROUTE_MAP","OPEN","EDITED","STAYS","PLANNED","PERSONAL_EDIT","FINAL","ACTIVITIES","ACTIVITY_ADD","ACTIVITY_FINAL","STAY_CHOICES","STAY_PLAN","STAY_FINAL","MARK_MAP","MARK_ACK","MARK_FINAL","MARK_REOPEN_MAP"]);
  assert.equal(guestSearches,1,"anonymous autocomplete reached only the stage-origin fixture");
  if(nativeJsonJar){
   assert.ok(nativeStoredTrip);
   const fixture=join(tmp,"native-saved-trip.json");writeFileSync(fixture,JSON.stringify(nativeStoredTrip),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/PersonalPlan.java",jp+"/ItineraryReadModel.java",jp+"/TripCalendar.java","mobile/android/tests/ItineraryReadModelTest.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.ItineraryReadModelTest",fixture],{stdio:"inherit"});
   assert.ok(nativeRouteMap);
   const mapFixture=join(tmp,"native-route-map.json");writeFileSync(mapFixture,JSON.stringify(nativeRouteMap),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/TransportDisplay.java",jp+"/TransportReadModel.java",jp+"/RouteMapReadModel.java","mobile/android/tests/RouteMapServerFixture.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.RouteMapServerFixture",mapFixture,nativeId,nativeTransport.revision],{stdio:"inherit"});
   assert.ok(nativeActivityAck&&nativeActivityCatalog&&nativeActivityTarget&&nativeActivityBody);
   const activityFixture=join(tmp,"native-activity.json");writeFileSync(activityFixture,JSON.stringify({owner:a.owner,activity:nativeActivityCatalog,ack:nativeActivityAck,request:nativeActivityBody,target:nativeActivityTarget}),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/ActivityInventoryReadModel.java",jp+"/ActivityPhotoTransport.java",jp+"/MobileActivityAdd.java","mobile/android/tests/ActivityServerFixture.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.ActivityServerFixture",activityFixture,nativeId],{stdio:"inherit"});
   const staysFixture=join(tmp,"native-stays.json");writeFileSync(staysFixture,JSON.stringify(nativeStays),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/StaysReadModel.java","mobile/android/tests/StaysServerFixture.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.StaysServerFixture",staysFixture,nativeId,nativeStaysRevision],{stdio:"inherit"});
   const plannedFixture=join(tmp,"native-stay-plan.json");writeFileSync(plannedFixture,JSON.stringify({owner:a.owner,scope:nativeStayScope,choices:nativeStayChoices,command:nativeStayBody,ack:nativeStayAck}),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/StayChoicesReadModel.java",jp+"/MobileStayPlan.java","mobile/android/tests/StayPlanServerFixture.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.StayPlanServerFixture",plannedFixture,nativeId],{stdio:"inherit"});
   const markedFixture=join(tmp,"native-transport-mark.json");writeFileSync(markedFixture,JSON.stringify({owner:a.owner,map:nativeMarkMap,command:nativeMark,ack:nativeMarkAck,transport:nativeMarkedTransport,reopenedMap:nativeMarkedMap}),{mode:0o600});
   execFileSync("javac",["--release","17","-cp",classes+":"+nativeJsonJar,"-d",classes,jp+"/MobileTransportMark.java",jp+"/BasicRouteMapProjection.java",jp+"/BasicRouteMapViewport.java",jp+"/RouteMapInteraction.java","mobile/android/tests/TransportMarkServerFixture.java"],{stdio:"inherit"});
   execFileSync("java",["-cp",classes+":"+nativeJsonJar,"com.morrovia.android.TransportMarkServerFixture",markedFixture,nativeId],{stdio:"inherit"});
  }
 }finally{if(runner?.exitCode===null)runner.kill();await new Promise(r=>gateway.close(r));}
 console.log("PASS native Java client: create → PKCE → save/reopen → Overview, Transport, Route Map, exact saved Stays → timed add/edit → scoped Viator activity and mapped-stay selection/save → map-to-exact-leg traveller mark → lost replies → exact retries → reopen → stale/other-owner refusal → sign-out. Loopback harness, not device QA.");
 const signedOut=await auth.handler(req("/api/auth/sign-out","POST",{}, {cookie:a.cookie}));assert.equal(signedOut.status,200);assert.equal((await open(a)).status,401);
 console.log("PASS disposable PostgreSQL + real Better Auth: two email sign-ins; guest create with repeated stops; signed-out rejection; expected-owner mismatch; promote; exact retry; list/reopen; different owner isolation; edit; stale revision; sign-out/revocation.");
}finally{
 await Promise.all(appPools.map(p=>p.end()));
 await pool?.end();
 if(started)pgCommand("pg_ctl",["-D",pg,"-m","immediate","-w","stop"]);
 rmSync(tmp,{recursive:true,force:true});
}
