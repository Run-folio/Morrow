import assert from "node:assert/strict";
import {createHash,randomBytes} from "node:crypto";
const origin="https://staging.morrovia.com", path="/journey/android/authorize";
const short=()=>randomBytes(32).toString("base64url");
const pkce=v=>createHash("sha256").update(v).digest("base64url");
export async function verifyAndroidHandoff({api,auth,a,b,req,pool,account}){
 async function start(who=a){
  const verifier=short(),state=short(),challenge=pkce(verifier);
  const qs="?"+new URLSearchParams({state,code_challenge:challenge,code_challenge_method:"S256"});
  const get=async user=>api.consentGet(req(path+qs,"GET",null,user?{cookie:user.cookie}:{}));
  const anon=await get(null);assert.equal(anon.status,303);assert.equal(new URL(anon.headers.get("location")).searchParams.get("next"),path+qs);
  const page=await get(who);assert.equal(page.status,200);assert.equal(page.headers.get("cache-control"),"private, no-store");assert.ok(page.headers.get("content-security-policy").includes("frame-ancestors 'none'"));const html=await page.text();assert.ok(!html.includes("<script"));assert.ok(!html.includes("Open Morrovia</a>"));const consent=html.match(/name="consent" value="([^"]+)"/)?.[1];assert.ok(consent);
  const approve=(user=who,extra={})=>api.consentPost(new Request(origin+path,{method:"POST",headers:{origin,cookie:user.cookie,"content-type":"application/x-www-form-urlencoded",...extra},body:new URLSearchParams({state,code_challenge:challenge,consent})}));
  return {verifier,state,challenge,approve};
 }
 async function issue(user=a){
  const grant=await start(user);
  const wrongUser=user===a?b:a;
  assert.equal((await grant.approve(wrongUser)).status,400);
  assert.equal((await grant.approve(user,{origin:"https://different.invalid"})).status,403);
  const res=await grant.approve();assert.equal(res.status,200);assert.equal(res.headers.get("Referrer-Policy"),"no-referrer");
  const html=await res.text(), m=html.match(/href="https:\/\/staging\.morrovia\.com\/mobile\/android\/complete#code=([A-Za-z0-9_-]{43})&amp;state=([A-Za-z0-9_-]{43})"/);
  assert.ok(m);assert.equal(m[2],grant.state);assert.ok(!html.includes(user.cookie));assert.equal((await grant.approve()).status,400);
  return {...grant,code:m[1]};
 }
 async function exchange(g,changes={},headers={}){
  return auth.handler(req("/api/auth/android/exchange","POST",{state:g.state,code:g.code,code_verifier:g.verifier,...changes},headers));
 }
 const sameOwnerForm=await start();assert.equal((await sameOwnerForm.approve(await a.signAgain())).status,400);
 const g=await issue();assert.equal((await exchange(g,{code_verifier:short()})).status,400);
 assert.equal((await exchange(g,{state:short()})).status,400);assert.equal((await exchange(g,{}, {cookie:a.cookie})).status,400);
 const two=await Promise.all([exchange(g),exchange(g)]);assert.deepEqual(two.map(r=>r.status).sort(),[200,400]);const granted=two.find(r=>r.status===200);
 assert.deepEqual(await granted.json(),{ownerId:a.owner});
 const setCookie=granted.headers.getSetCookie().find(s=>s.startsWith("__Secure-better-auth.session_token="));assert.ok(setCookie);const cookie=setCookie.split(";")[0];assert.notEqual(cookie,a.cookie);
 assert.equal((await exchange(g)).status,400);
 const read=await auth.handler(req("/api/auth/get-session","GET",null,{cookie}));assert.equal((await read.json()).user.id,a.owner);
 const old=await issue();await pool.query('update verification set "expiresAt"=now()-interval \'3 minutes\' where identifier like \'morrovia-android-qa:grant:%\'');assert.equal((await exchange(old)).status,400);
 const transient=await account("signing-out");const revoked=await issue(transient);await auth.handler(req("/api/auth/sign-out","POST",{},{cookie:transient.cookie}));assert.equal((await exchange(revoked)).status,400);
 // The device can revoke without signing the confirming browser out.
 const another=await issue(),resp=await exchange(another);const session=resp.headers.getSetCookie().map(s=>s.split(";")[0]).find(s=>s.startsWith("__Secure-better-auth.session_token="));
 assert.equal((await auth.handler(req("/api/auth/sign-out","POST",{},{cookie:session}))).status,200);
 assert.equal(await (await auth.handler(req("/api/auth/get-session","GET",null,{cookie:session}))).json(),null);
 assert.equal((await (await auth.handler(req("/api/auth/get-session","GET",null,{cookie:a.cookie}))).json()).user.id,a.owner);
 const fallback=await api.complete(req("/mobile/android/complete","GET"));assert.equal(fallback.status,200);assert.ok(!(await fallback.text()).includes("<script"));
 const assetQ=req("/.well-known/assetlinks.json","GET"),testCert=process.env.MORROVIA_ANDROID_QA_CERT_SHA256;delete process.env.MORROVIA_ANDROID_QA_CERT_SHA256;
 assert.equal(api.association(assetQ).status,404);assert.equal((await exchange(g)).status,404);assert.equal((await api.consentGet(req(path,"GET"))).status,404);
 process.env.MORROVIA_ANDROID_QA_CERT_SHA256=testCert;const associated=await api.association(assetQ).json();assert.equal(associated[0].target.sha256_cert_fingerprints[0],process.env.MORROVIA_ANDROID_QA_CERT_SHA256.toUpperCase());
 assert.equal(api.association(new Request("https://morrovia.com/.well-known/assetlinks.json")).status,404);
 process.env.MORROVIA_ANDROID_STAGING_HANDOFF="0";
 assert.equal((await api.consentGet(req(path,"GET"))).status,404);assert.equal((await exchange(g)).status,404);
 process.env.MORROVIA_ANDROID_STAGING_HANDOFF="1";
 console.log("PASS script-free browser grant: explicit account consent; same-origin/form binding; S256 proof; atomic single-use; expiry and source revocation; independently revocable device cookie; staging-only association and off switch.");
 return {setCookie,cookie,owner:a.owner};
}
