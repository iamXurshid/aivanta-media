"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const crypto=require("node:crypto");

function verifyStripeSignature(raw,header,secret){
  const parts=String(header||"").split(",").map(x=>x.split("="));
  const timestamp=parts.find(x=>x[0]==="t")?.[1];
  const signatures=parts.filter(x=>x[0]==="v1").map(x=>x[1]);
  if(!timestamp||!signatures.length||Math.abs(Date.now()/1000-Number(timestamp))>300)return false;
  const expected=crypto.createHmac("sha256",secret).update(timestamp+"."+raw).digest("hex");
  return signatures.some(sig=>{const a=Buffer.from(sig||"");const b=Buffer.from(expected);return a.length===b.length&&crypto.timingSafeEqual(a,b)});
}
exports.handler=async event=>{
  if(event.httpMethod!=="POST")return json(405,{error:"Method not allowed."});
  const secret=process.env.STRIPE_WEBHOOK_SECRET||"";
  if(!secret)return json(503,{error:"Stripe webhook is not configured."});
  const raw=event.isBase64Encoded?Buffer.from(event.body||"","base64").toString("utf8"):String(event.body||"");
  if(!verifyStripeSignature(raw,event.headers?.["stripe-signature"]||event.headers?.["Stripe-Signature"],secret))
    return json(400,{error:"Invalid Stripe signature."});
  try{
    const eventData=JSON.parse(raw),type=String(eventData.type||""),session=eventData.data?.object||{};
    if(!["checkout.session.completed","checkout.session.async_payment_succeeded"].includes(type))
      return json(200,{received:true,ignored:true});
    if(session.payment_status!=="paid"||!session.id||!session.client_reference_id)
      return json(200,{received:true,ignored:true});
    const orders=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(session.client_reference_id)+
      "&provider=eq.stripe&select=amount_minor,currency,provider_checkout_id,status&limit=1");
    const order=orders?.[0];
    if(!order)return json(200,{received:true,ignored:true});
    if(order.provider_checkout_id&&order.provider_checkout_id!==session.id)
      return json(400,{error:"Checkout session does not match payment order."});
    const amount=Number(session.amount_total);
    const currency=String(session.currency||"").toLowerCase();
    if(amount!==Number(order.amount_minor)||currency!==order.currency)
      return json(400,{error:"Stripe amount or currency does not match the order."});
    const result=await rest("rpc/aivanta_complete_payment_order",{
      method:"POST",body:JSON.stringify({p_order_code:session.client_reference_id,p_provider:"stripe",
        p_provider_transaction_id:String(session.payment_intent||session.id),p_amount_minor:amount,p_currency:currency})
    });
    const paid=Array.isArray(result)?result[0]:result;
    if(!paid?.ok){
      console.error("Stripe paid checkout requires reconciliation:",paid?.reason||"unknown");
      return json(500,{error:"Payment received; subscription activation requires reconciliation."});
    }
    return json(200,{received:true,activated:true});
  }catch(error){
    console.error("Stripe webhook processing failed:",error.message);
    return json(500,{error:"Webhook processing failed."});
  }
};
exports.handler=withRuntimeGuard(exports.handler);
