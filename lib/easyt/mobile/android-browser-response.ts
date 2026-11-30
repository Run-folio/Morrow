// The normal site layout mounts analytics/capture scripts. This one-time account handoff uses
// a self-contained, script-free document and the same navy, indigo and rounded action treatment.
import { createHash } from "node:crypto";
const css="*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#fbfaff;color:#17106f;font:16px/1.5 system-ui,sans-serif}main{width:min(100%,420px);padding:28px;background:white;border:1px solid #d9d8ee;border-radius:18px}h1{font-size:1.6rem;line-height:1.2;margin:0 0 14px}p{overflow-wrap:anywhere;margin:0 0 18px}button,.button{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:8px 20px;border:0;border-radius:11px;background:#3025ce;color:white;font:600 1rem/1.3 system-ui,sans-serif;text-decoration:none}button:focus-visible,.button:focus-visible{outline:3px solid #17106f;outline-offset:3px}";
const digest=createHash("sha256").update(css).digest("base64");
export const privateBrowserHeaders={
 "Cache-Control":"private, no-store","Referrer-Policy":"no-referrer","X-Frame-Options":"DENY",
 "X-Robots-Tag":"noindex, nofollow, noarchive","X-Content-Type-Options":"nosniff",
 "Content-Security-Policy":`default-src 'none'; style-src 'sha256-${digest}'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
};
export const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export function panel(title:string,body:string,status=200,forConsent=false){
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} | Morrovia</title><style>${css}</style><main><h1>${esc(title)}</h1>${body}</main></html>`,
 {status,headers:{...privateBrowserHeaders,"Content-Type":"text/html; charset=utf-8",...(forConsent?{"Referrer-Policy":"same-origin"}:{})}});
}
export function unavailable(){return new Response(null,{status:404,headers:privateBrowserHeaders});}
