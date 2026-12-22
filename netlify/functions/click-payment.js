"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const crypto=require("node:crypto");

function safeEqual(a,b){const x=Buffer.from(String(a||"").toLowerCase());const y=Buffer.from(String(b||"").toLowerCase());return x.length===y.length&&crypto.timingSafeEqual(x,y);}
function signature(p,secret){
  const parts=[String(p.click_trans_id||""),String(p.service_id||""),secret,String(p.merchant_trans_id||"")];
  if(String(p.action)==="1")parts.push(String(p.merchant_prepare_id||""));
  parts.push(String(p.amount||""),String(p.action||""),String(p.sign_time||""));
  return crypto.createHash("md5").update(parts.join("")).digest("hex");
}
function parseUzsAmountMinor(value){
  const match=String(value??"").match(/^(\\d+)(?:\\.(\\d{1,2}))?$/);
  if(!match)return null;
  try{
    const whole=BigInt(match[1]);
    const fraction=BigInt((match[2]||"").padEnd(2,"0")||"0");
    const minor=whole*100n+fraction;
    if(minor<=0n||minor>BigInt(Number.MAX_SAFE_INTEGER))return null;
    return Number(minor);
  }catch{return null;}
}
function reply(p,error,note,prepareId,confirmId){
  return {click_trans_id:Number(p.click_trans_id)||0,merchant_trans_id:String(p.merchant_trans_id||""),
    ...(prepareId!==undefined?{merchant_prepare_id:prepareId}:{}),
    ...(confirmId!==undefined?{merchant_confirm_id:confirmId}:{}),error,error_note:note};
}
function parseForm(event){
  const raw=event.body||"";
  const params=new URLSearchParams(event.isBase64Encoded?Buffer.from(raw,"base64").toString("utf8"):raw);
  return Object.fromEntries(params.entries());
}
exports.handler=async event=>{
  if(event.httpMethod==="OPTIONS")return json(204,{});
  if(event.httpMethod!=="POST")return json(405,{error:"Method not allowed."});
  const p=parseForm(event);
  const secret=process.env.CLICK_SECRET_KEY||"";
  const service=String(process.env.CLICK_SERVICE_ID||"");
  if(!secret||!service||String(p.service_id)!==service||!safeEqual(signature(p,secret),p.sign_string))
    return json(200,reply(p,-1,"SIGN CHECK FAILED"));
  const action=Number(p.action);
  try{
    if(action===0){
      const rows=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(p.merchant_trans_id)+
        "&provider=eq.click&select=id,order_code,amount_minor,currency,status,expires_at,click_prepare_id&limit=1");
      const order=rows?.[0];
      if(!order)return json(200,reply(p,-5,"User does not exist"));
      if(order.status==="paid")return json(200,reply(p,-4,"Already paid"));
      if(order.status!=="pending"||new Date(order.expires_at)<new Date())return json(200,reply(p,-9,"Transaction cancelled"));
      const received=parseUzsAmountMinor(p.amount);
      if(!Number.isFinite(received)||received!==Number(order.amount_minor)||order.currency!=="uzs")
        return json(200,reply(p,-2,"Incorrect parameter amount"));
      const prepared=await rest("rpc/aivanta_click_prepare_transaction",{
        method:"POST",body:JSON.stringify({p_click_transaction_id:String(p.click_trans_id),
          p_order_code:order.order_code,p_amount_minor:received,p_provider_created_at:Date.now()})
      });
      const prep=Array.isArray(prepared)?prepared[0]:prepared;
      if(!prep?.ok)return json(200,reply(p,prep?.reason==="order_not_found"?-5:-8,"Error in request from click"));
      return json(200,reply(p,0,"Success",Number(prep.prepare_id)));
    }
    if(action===1){
      if(Number(p.error)<0){
        // Cancel the prepared Click transaction and its pending order atomically.
        // An unknown, mismatched, or already-performed transaction must not fail the order.
        const cancelled=await rest("rpc/aivanta_click_cancel_transaction",{
          method:"POST",body:JSON.stringify({
            p_click_transaction_id:String(p.click_trans_id),
            p_order_code:String(p.merchant_trans_id),
            p_prepare_id:Number(p.merchant_prepare_id),
            p_reason:Number(p.error)||1
          })
        });
        const result=Array.isArray(cancelled)?cancelled[0]:cancelled;
        if(!result?.ok)console.error("CLICK negative callback was not applied:",result?.reason||"unknown");
        return json(200,reply(p,-9,"Transaction cancelled",Number(p.merchant_prepare_id)));
      }
      const rows=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(p.merchant_trans_id)+
        "&provider=eq.click&select=id,amount_minor,currency,status,click_prepare_id,metadata&limit=1");
      const order=rows?.[0];
      if(!order)return json(200,reply(p,-6,"Transaction does not exist"));
      if(Number(order.click_prepare_id)!==Number(p.merchant_prepare_id))return json(200,reply(p,-6,"Transaction does not exist"));
      const received=parseUzsAmountMinor(p.amount);
      if(!Number.isFinite(received)||received!==Number(order.amount_minor)||order.currency!=="uzs"){
        console.error("CLICK charged amount mismatch; manual reconciliation required:",p.merchant_trans_id);
        await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(p.merchant_trans_id)+"&provider=eq.click",{
          method:"PATCH",body:JSON.stringify({metadata:{...(order.metadata||{}),reconciliation_required:true,provider_callback_error:"amount_mismatch"},updated_at:new Date().toISOString()}),prefer:"return=minimal"
        });
        return json(200,reply(p,0,"Success",undefined,Number(order.click_prepare_id)));
      }
      const result=await rest("rpc/aivanta_complete_payment_order",{
        method:"POST",body:JSON.stringify({p_order_code:p.merchant_trans_id,p_provider:"click",
          p_provider_transaction_id:String(p.click_trans_id),p_amount_minor:received,p_currency:"uzs"})
      });
      const paid=Array.isArray(result)?result[0]:result;
      if(!paid?.ok){
        console.error("CLICK Complete reconciliation requires review:",paid?.reason||"unknown");
        // CLICK has already charged the customer; acknowledge delivery and retain the incident for reconciliation.
        await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(p.merchant_trans_id)+"&provider=eq.click",{
          method:"PATCH",body:JSON.stringify({metadata:{...(order.metadata||{}),reconciliation_required:true,provider_callback_error:paid?.reason||"unknown"},updated_at:new Date().toISOString()}),prefer:"return=minimal"
        });
        return json(200,reply(p,0,"Success",undefined,Number(order.click_prepare_id)));
      }
      return json(200,reply(p,0,"Success",undefined,Number(order.click_prepare_id)));
    }
    return json(200,reply(p,-3,"Action not found"));
  }catch(error){
    console.error("CLICK callback error:",error.message);
    return json(200,reply(p,action===1?0:-7,action===1?"Success":"Failed to update user"));
  }
};
exports.handler=withRuntimeGuard(exports.handler);
