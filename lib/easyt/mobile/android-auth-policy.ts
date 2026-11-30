// First-party QA candidate. This is not a generic OAuth provider or a configurable redirect service.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
export const androidStaging = "https://staging.morrovia.com";
export const androidCallback = androidStaging + "/mobile/android/complete";
export const shortValue = /^[A-Za-z0-9_-]{43}$/;
export function qaSigningCertificate(env:NodeJS.ProcessEnv=process.env){
 const cert=env.MORROVIA_ANDROID_QA_CERT_SHA256??"";
 return /^([a-f0-9]{2}:){31}[a-f0-9]{2}$/i.test(cert)?cert.toUpperCase():null;
}
export function androidHandoffEnabled(env:NodeJS.ProcessEnv=process.env) {
  return env.MORROVIA_ANDROID_STAGING_HANDOFF==="1" && env.MORROVIA_ENVIRONMENT==="staging"
    && qaSigningCertificate(env)!==null && env.BETTER_AUTH_URL===androidStaging && env.NEXT_PUBLIC_APP_URL===androidStaging;
}
export function exactStagingRequest(request: Request | undefined) {
  if(!request||!androidHandoffEnabled())return false;
  const url=new URL(request.url);return url.origin===androidStaging && !url.username && !url.password;
}
export function newShortValue(){ return randomBytes(32).toString("base64url"); }
export function challengeFor(verifier:string){return createHash("sha256").update(verifier,"ascii").digest("base64url");}
export function grantKey(code:string,state:string,challenge:string) {
  return "morrovia-android-qa:grant:"+createHash("sha256").update(JSON.stringify([androidCallback,state,challenge,code])).digest("base64url");
}
const stampTtl = 10*60_000;
function formMac(secret:string,nonce:string,expiry:number,owner:string,sessionId:string,state:string,challenge:string){
  return createHmac("sha256",secret).update(JSON.stringify(["morrovia-android-qa:consent",androidCallback,nonce,expiry,owner,sessionId,state,challenge])).digest("base64url");
}
export function formStamp(secret:string,owner:string,sessionId:string,state:string,challenge:string,now=Date.now()) {
 const nonce=newShortValue(),expiry=now+stampTtl;return nonce+"."+expiry+"."+formMac(secret,nonce,expiry,owner,sessionId,state,challenge);
}
export function validFormStamp(stamp:string,secret:string,owner:string,sessionId:string,state:string,challenge:string,now=Date.now()){
 const parts=stamp.split(".");if(parts.length!==3||!shortValue.test(parts[0]!)||!/^\d{13}$/.test(parts[1]!)||!shortValue.test(parts[2]!))return false;
 const expiry=Number(parts[1]);if(expiry<=now||expiry>now+stampTtl)return false;
 const expected=formMac(secret,parts[0]!,expiry,owner,sessionId,state,challenge);
 return timingSafeEqual(Buffer.from(parts[2]!,"ascii"),Buffer.from(expected,"ascii"));
}
export function formKey(stamp:string){return "morrovia-android-qa:form:"+createHash("sha256").update(stamp).digest("base64url");}
