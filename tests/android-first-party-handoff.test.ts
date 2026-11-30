import test from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {androidStaging as origin, androidHandoffEnabled, newShortValue, challengeFor, formStamp, validFormStamp, grantKey} from "../lib/easyt/mobile/android-auth-policy.ts";

test("staging candidate requires the expected environment, an explicit switch, exact origins and a certificate",()=>{
 const env:NodeJS.ProcessEnv={NODE_ENV:"test",MORROVIA_ANDROID_STAGING_HANDOFF:"1",MORROVIA_ENVIRONMENT:"staging",BETTER_AUTH_URL:origin,NEXT_PUBLIC_APP_URL:origin,MORROVIA_ANDROID_QA_CERT_SHA256:Array(32).fill("AB").join(":")};
 assert.equal(androidHandoffEnabled(env),true);
 for(const patch of [{MORROVIA_ENVIRONMENT:"production"},{BETTER_AUTH_URL:"https://morrovia.com"},{NEXT_PUBLIC_APP_URL:"https://other.invalid"}, {MORROVIA_ANDROID_QA_CERT_SHA256:""},{MORROVIA_ANDROID_STAGING_HANDOFF:"0"}])assert.equal(androidHandoffEnabled({...env,...patch}),false);
});
test("browser consent is short-lived and bound to the code challenge, state, account and browser session",()=>{
 const key=randomBytes(32).toString("hex"),now=Date.now(),state=newShortValue(),challenge=challengeFor(newShortValue());
 const stamp=formStamp(key,"owner","browser",state,challenge,now);
 const accepts=(o:string,s:string,s1:string,c:string,t:number)=>validFormStamp(stamp,key,o,s,s1,c,t);
 assert.ok(accepts("owner","browser",state,challenge,now));
 assert.equal(accepts("owner","browser",state,challenge,now+600000),false);
 assert.equal(accepts("other","browser",state,challenge,now),false);
 assert.equal(accepts("owner","second",state,challenge,now),false);
 assert.equal(accepts("owner","browser",newShortValue(),challenge,now),false);
 assert.equal(accepts("owner","browser",state,challengeFor(newShortValue()),now),false);
});
test("RFC 7636 challenge matches the published S256 vector; stored grant keys contain no raw grant",()=>{
 const v="dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
 assert.equal(challengeFor(v),"E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
 const c=newShortValue(),s=newShortValue(),k=grantKey(c,s,challengeFor(v));assert.ok(!k.includes(c));assert.notEqual(k,grantKey(c,s,challengeFor(newShortValue())));
});
