import type { BetterAuthPlugin } from "better-auth";
import { createAuthEndpoint, getAuthoritativeSessionFromCtx } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import {androidStaging,challengeFor,exactStagingRequest,formKey,grantKey,newShortValue,shortValue,validFormStamp} from "./android-auth-policy";
const val=z.string().regex(shortValue);
const privateHeaders = {"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","Pragma":"no-cache"};
const badGrant = {message:"Sign-in could not be completed. Start again in the app."};

/** Limited staging bridge to existing cookie-based owner APIs. No new bearer authentication path. */
export function androidHandoffPlugin(): BetterAuthPlugin {
 return {id:"morrovia-android-staging-handoff",
  rateLimit:[{pathMatcher:(path)=>path==="/android/approve"||path==="/android/exchange",window:60,max:15}],
  endpoints:{
   approveAndroidSignIn:createAuthEndpoint("/android/approve",{method:"POST",body:z.object({state:val,code_challenge:val,consent:z.string().max(120)}).strict()},async ctx=>{
    if(!exactStagingRequest(ctx.request))throw ctx.error("NOT_FOUND");
    if(ctx.request!.headers.get("Origin")!==androidStaging)throw ctx.error("FORBIDDEN");
    const signed=await getAuthoritativeSessionFromCtx(ctx);
    if(!signed)throw ctx.error("UNAUTHORIZED");
    const {state,code_challenge:challenge,consent}=ctx.body;
    const {id:owner}=signed.user,{id:browserSession}=signed.session;
    if(!validFormStamp(consent,ctx.context.secret,owner,browserSession,state,challenge))throw ctx.error("FORBIDDEN");
    const db=ctx.context.internalAdapter,expiry=new Date(Date.now()+90_000);
    const reserved=await db.reserveVerificationValue({identifier:formKey(consent),value:"used",expiresAt:new Date(Date.now()+10*60_000)});
    if(!reserved)throw ctx.error("BAD_REQUEST",badGrant);
    const code=newShortValue();
    await db.createVerificationValue({identifier:grantKey(code,state,challenge),value:JSON.stringify({owner,browserSession}),expiresAt:expiry});
    return ctx.json({code},{headers:privateHeaders});
   }),
   exchangeAndroidSignIn:createAuthEndpoint("/android/exchange",{method:"POST",body:z.object({state:val,code:val,code_verifier:val}).strict()},async ctx=>{
    if(!exactStagingRequest(ctx.request))throw ctx.error("NOT_FOUND");
    const origin=ctx.request!.headers.get("Origin");
    if(origin && origin!==androidStaging)throw ctx.error("FORBIDDEN");
    if(ctx.request!.headers.has("Cookie")||ctx.request!.headers.has("Authorization"))throw ctx.error("BAD_REQUEST",badGrant);
    const {code,state,code_verifier:verifier}=ctx.body, db=ctx.context.internalAdapter;
    // The verifier is never persisted. A mismatching proof cannot consume the valid code.
    const used=await db.consumeVerificationValue(grantKey(code,state,challengeFor(verifier)));
    if(!used||used.expiresAt.getTime()<=Date.now())throw ctx.error("BAD_REQUEST",badGrant);
    const {owner,browserSession}=JSON.parse(used.value) as {owner:string;browserSession:string};
    const source=await ctx.context.adapter.findOne<{expiresAt:Date;userId:string}>({model:"session",where:[{field:"id",value:browserSession}],select:["expiresAt","userId"]});
    const validUntil=source ? new Date(source.expiresAt).getTime() : Number.NaN;
    if(!source||source.userId!==owner||!Number.isFinite(validUntil)||validUntil<=Date.now())throw ctx.error("BAD_REQUEST",badGrant);
    const user=await db.findUserById(owner);
    if(!user)throw ctx.error("BAD_REQUEST",badGrant);
    // Browser authorisation must be live when redeemed. After explicit approval this is an
    // ordinary, independently revocable device session, with Better Auth's normal lifetime.
    const device=await db.createSession(user.id);
    // Better Auth creates and signs a separate device session; the browser credential never leaves the browser.
    await setSessionCookie(ctx,{session:device,user});
    return ctx.json({ownerId:user.id},{headers:privateHeaders});
   }),
  }};
}
