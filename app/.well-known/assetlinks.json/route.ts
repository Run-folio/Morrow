import {exactStagingRequest,qaSigningCertificate} from "@/lib/easyt/mobile/android-auth-policy";
export const dynamic="force-dynamic";
export function GET(request:Request){
 const cert=qaSigningCertificate();
 if(!exactStagingRequest(request)||!cert)return new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
 return Response.json([{relation:["delegate_permission/common.handle_all_urls"],target:{namespace:"android_app",package_name:"com.morrovia.android",sha256_cert_fingerprints:[cert]}}],{headers:{"Cache-Control":"public, max-age=300","X-Content-Type-Options":"nosniff"}});
}
