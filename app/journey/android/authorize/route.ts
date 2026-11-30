import { getAuth } from "@/auth.config";
import { getEasyTAuthSecret } from "@/lib/easyt/auth-environment";
import { androidCallback,androidStaging,exactStagingRequest,formStamp,shortValue } from "@/lib/easyt/mobile/android-auth-policy";
import {esc,panel,privateBrowserHeaders,unavailable} from "@/lib/easyt/mobile/android-browser-response";
export const dynamic="force-dynamic";
const start="/journey/android/authorize";
const restart=()=>panel("Start sign-in again","<p>Return to the Morrovia app and choose Sign in.</p>",400);
export async function GET(req:Request){
 if(!exactStagingRequest(req))return unavailable();
 const url=new URL(req.url),q=url.searchParams;
 if([...q.keys()].sort().join(",")!=="code_challenge,code_challenge_method,state"||q.get("code_challenge_method")!=="S256")return restart();
 const state=q.get("state")!,challenge=q.get("code_challenge")!;
 if(!shortValue.test(state)||!shortValue.test(challenge))return restart();
 const session=await getAuth().api.getSession({headers:req.headers,query:{disableCookieCache:true,disableRefresh:true}});
 if(!session)return new Response(null,{status:303,headers:{...privateBrowserHeaders,Location:androidStaging+"/journey/login?"+new URLSearchParams({next:start+"?"+q.toString()})}});
 const secret=getEasyTAuthSecret();if(!secret)return unavailable();
 const consent=formStamp(secret,session.user.id,session.session.id,state,challenge);
 const hidden=(k:string,v:string)=>`<input type="hidden" name="${k}" value="${esc(v)}">`;
 return panel("Sign in to Morrovia for Android",`<p>Continue as <strong>${esc(session.user.email)}</strong> on this device?</p><form method="post" action="${start}">${hidden("state",state)}${hidden("code_challenge",challenge)}${hidden("consent",consent)}<button type="submit">Continue as this account</button></form>`,200,true);
}
async function smallForm(req:Request){
 if(req.headers.get("content-type")?.split(";")[0]!=="application/x-www-form-urlencoded"||Number(req.headers.get("content-length"))>2048)return null;
 const stream=req.body?.getReader();if(!stream)return null;let len=0;const d=new TextDecoder("utf-8",{fatal:true});let str="";
 try{while(true){const {done,value}=await stream.read();if(done)break;len+=value.length;if(len>2048){await stream.cancel();return null;}str+=d.decode(value,{stream:true});}return new URLSearchParams(str+d.decode());}catch{return null;}finally{stream.releaseLock();}
}
export async function POST(req:Request){
 if(!exactStagingRequest(req))return unavailable();
 if(req.headers.get("origin")!==androidStaging)return panel("Sign-in not completed","<p>Return to Morrovia and start again.</p>",403);
 const form=await smallForm(req);
 if(!form||[...form.keys()].sort().join(",")!=="code_challenge,consent,state")return restart();
 const state=form.get("state")!,challenge=form.get("code_challenge")!,consent=form.get("consent")!;
 // Keep the browser session inside Better Auth. No chat/analytics or redirect parameter handles the verification code.
 const approved=await getAuth().handler(new Request(androidStaging+"/api/auth/android/approve",{method:"POST",headers:{"content-type":"application/json",origin:androidStaging,cookie:req.headers.get("cookie")??""},body:JSON.stringify({state,code_challenge:challenge,consent})}));
 if(!approved.ok)return restart();
 const data:unknown=await approved.json();if(!data||typeof data!=="object"||!("code" in data)||typeof data.code!=="string"||!shortValue.test(data.code))return restart();
 const href=androidCallback+"#"+new URLSearchParams({code:data.code,state});
 return panel("Continue in the app",`<p>Open Morrovia to finish signing in. Your trip hasn’t been saved to your account yet.</p><a class="button" href="${esc(href)}" rel="noreferrer">Open Morrovia</a>`);
}
