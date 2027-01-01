"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest, authenticate } = require("./_shared/aivanta");
const { PLANS, isPaidPlan, isLivePaymentsEnabled } = require("./_shared/billing-plans");
const crypto = require("node:crypto");

const SUPPORTED_STRIPE_COUNTRIES = new Set(("AU AT BE BR BG CA CI HR CY CZ DK EE FI FR DE GH GI GR HK HU IN ID IE IT JP KE LV LI LT LU MY MT MX NL NZ NG NO PL PT RO SG SK SI ZA ES SE CH TH AE GB US").split(" "));
const APP_URL = String(process.env.URL || process.env.DEPLOY_PRIME_URL || "https://aivanta-news.netlify.app").replace(/\/$/, "");

function moneyMinor(usd) { return Math.round(Number(usd) * 100); }
function uzsMinor(usd) {
  const rate = Number(process.env.AIVANTA_USD_UZS_RATE || 0);
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("AIVANTA_USD_UZS_RATE is not configured.");
  return Math.round(Number(usd) * rate) * 100;
}
function formBody(values) {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) p.set(key, String(value));
  return p.toString();
}
async function stripeAccount() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  const response = await fetch("https://api.stripe.com/v1/account", {
    headers: { Authorization: "Bearer " + process.env.STRIPE_SECRET_KEY },
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) return null;
  const account = await response.json();
  return account.charges_enabled && account.payouts_enabled && SUPPORTED_STRIPE_COUNTRIES.has(String(account.country || "").toUpperCase())
    ? account : null;
}
function providerAvailability(stripe) {
  if (!isLivePaymentsEnabled()) return { click: false, payme: false, stripe: false };
  const rateReady = Number(process.env.AIVANTA_USD_UZS_RATE || 0) > 0;
  return {
    click: Boolean(rateReady && process.env.CLICK_SERVICE_ID && process.env.CLICK_MERCHANT_ID && process.env.CLICK_SECRET_KEY),
    payme: Boolean(rateReady && process.env.PAYME_MERCHANT_ID && process.env.PAYME_LOGIN && process.env.PAYME_KEY),
    // Do not accept Stripe payments that the webhook cannot verify.
    stripe: Boolean(stripe && String(process.env.STRIPE_WEBHOOK_SECRET || "").trim())
  };
}
async function workspaceAccess(workspaceId, userId) {
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) return false;
  const rows = await rest("workspace_members?workspace_id=eq." + encodeURIComponent(workspaceId) +
    "&user_id=eq." + encodeURIComponent(userId) + "&select=role&limit=1");
  return ["owner","admin"].includes(rows?.[0]?.role);
}
async function createOrder({workspaceId,userId,planId,provider,amountMinor,currency,periodStart,periodEnd,totalUsd,expiresAt}) {
  const orderCode = crypto.randomUUID();
  const rows = await rest("aivanta_payment_orders", {
    method:"POST",
    body:JSON.stringify({
      order_code:orderCode,workspace_id:workspaceId,user_id:userId,plan_id:planId,provider,
      amount_minor:amountMinor,currency,period_start:periodStart,period_end:periodEnd,
      metadata:{pricing_version:"billing-plans-v1",checkout_currency:currency,usd_total:Number(totalUsd).toFixed(2),usd_uzs_rate:currency==="uzs"?String(process.env.AIVANTA_USD_UZS_RATE||""):null},expires_at:expiresAt
    }),
    prefer:"return=representation"
  });
  if (!rows?.[0]) throw new Error("Could not create payment order.");
  return rows[0];
}
async function stripeCheckout(order, plan, totalUsd) {
  const payload = formBody({
    mode:"payment",
    expires_at:Math.floor(new Date(order.expires_at).getTime()/1000),
    success_url:APP_URL+"/checkout.html?payment=return&provider=stripe&order_code="+order.order_code+"&workspace_id="+order.workspace_id+"",
    cancel_url:APP_URL+"/checkout.html?payment=cancelled&order_code="+order.order_code+"&workspace_id="+order.workspace_id+"&session_id={CHECKOUT_SESSION_ID}",
    client_reference_id:order.order_code,
    "metadata[order_code]":order.order_code,
    "metadata[workspace_id]":order.workspace_id,
    "line_items[0][quantity]":1,
    "line_items[0][price_data][currency]":"usd",
    "line_items[0][price_data][unit_amount]":moneyMinor(totalUsd),
    "line_items[0][price_data][product_data][name]":"AIVANTA "+plan.name+" subscription"
  });
  const response = await fetch("https://api.stripe.com/v1/checkout/sessions",{
    method:"POST",
    headers:{Authorization:"Bearer "+process.env.STRIPE_SECRET_KEY,"Content-Type":"application/x-www-form-urlencoded","Idempotency-Key":"aivanta:"+order.order_code},
    body:payload,
    signal:AbortSignal.timeout(25000)
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok||!result.url) throw new Error("Stripe Checkout session could not be created.");
  await rest("aivanta_payment_orders?id=eq."+encodeURIComponent(order.id),{
    method:"PATCH",body:JSON.stringify({provider_checkout_id:result.id,updated_at:new Date().toISOString()}),prefer:"return=minimal"
  });
  return result.url;
}

exports.handler = async event => {
  if(event.httpMethod==="OPTIONS") return json(204,{});
  if(!["GET","POST"].includes(event.httpMethod)) return json(405,{error:"Method not allowed."});
  try{
    const auth=await authenticate(event);if(auth.error)return auth.error;
    let body={};if(event.httpMethod==="POST"){try{body=JSON.parse(event.body||"{}")}catch{return json(400,{error:"Invalid JSON body."})}}
    const workspaceId=String(event.httpMethod==="GET"?event.queryStringParameters?.workspace_id||"":body.workspace_id||"").trim();
    if(!(await workspaceAccess(workspaceId,auth.user.id)))return json(403,{error:"Workspace access denied."});

    if(event.httpMethod==="GET" && event.queryStringParameters?.order_code){
      const rows=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(event.queryStringParameters.order_code)+"&select=order_code,workspace_id,provider,plan_id,amount_minor,currency,status,period_end,paid_at&limit=1");
      const order=rows?.[0];
      if(!order||order.workspace_id!==workspaceId)return json(404,{error:"Payment order not found."});
      return json(200,{order_code:order.order_code,provider:order.provider,plan_id:order.plan_id,status:order.status,amount_minor:order.amount_minor,currency:order.currency,period_end:order.period_end,paid_at:order.paid_at});
    }
    const stripe=isLivePaymentsEnabled()?await stripeAccount():null;
    const available=providerAvailability(stripe);
    if(event.httpMethod==="GET")return json(200,{live_payments_enabled:isLivePaymentsEnabled(),providers:[
      {id:"click",name:"Click",currency:"UZS",available:available.click},
      {id:"payme",name:"Payme",currency:"UZS",available:available.payme},
      {id:"stripe",name:"Stripe",currency:"USD",available:available.stripe}
    ]});

    if(event.httpMethod==="POST" && !isLivePaymentsEnabled())return json(503,{error:"Live payments are disabled.",code:"LIVE_PAYMENTS_DISABLED"});

    if(event.httpMethod==="POST" && body.action==="cancel_stripe_checkout"){
      const orderCode=String(body.order_code||"");
      const rows=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(orderCode)+"&workspace_id=eq."+encodeURIComponent(workspaceId)+"&provider=eq.stripe&select=id,status,provider_checkout_id&limit=1");
      const order=rows?.[0];
      const sessionId=String(order?.provider_checkout_id||"");
      if(!order||!sessionId)return json(404,{error:"Stripe checkout session not found."});
      if(order.status==="paid")return json(409,{error:"This payment is already confirmed and cannot be cancelled from the browser."});
      if(order.status!=="pending")return json(200,{ok:true,status:order.status});
      const headers={Authorization:"Bearer "+process.env.STRIPE_SECRET_KEY};
      const currentResponse=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(sessionId),{headers,signal:AbortSignal.timeout(25000)});
      const current=await currentResponse.json().catch(()=>({}));
      if(!currentResponse.ok||current.client_reference_id!==orderCode)return json(502,{error:"Could not verify the Stripe checkout session."});
      if(current.payment_status==="paid"||current.status==="complete")return json(409,{error:"Stripe reports that this checkout has completed. Wait for its signed webhook."});
      if(current.status==="open"){
        const expireResponse=await fetch("https://api.stripe.com/v1/checkout/sessions/"+encodeURIComponent(sessionId)+"/expire",{method:"POST",headers,signal:AbortSignal.timeout(25000)});
        const expired=await expireResponse.json().catch(()=>({}));
        if(!expireResponse.ok||expired.status!=="expired")return json(502,{error:"Stripe did not confirm session cancellation."});
      }else if(current.status!=="expired"){
        return json(409,{error:"Stripe checkout is not in a cancellable state."});
      }
      await rest("aivanta_payment_orders?id=eq."+encodeURIComponent(order.id)+"&status=eq.pending",{
        method:"PATCH",body:JSON.stringify({status:"failed",updated_at:new Date().toISOString()}),prefer:"return=minimal"
      });
      return json(200,{ok:true,status:"failed",message:"Stripe checkout expired. You can choose another payment provider."});
    }

    const planId=String(body.plan_id||"").trim().toLowerCase();
    const provider=String(body.provider||"").trim().toLowerCase();
    const plan=PLANS[planId];
    if(!plan||!isPaidPlan(planId)||!available[provider])return json(422,{error:"Selected paid plan or payment provider is unavailable.",code:"PROVIDER_NOT_CONFIGURED"});
    const subscriptions=await rest("workspace_subscriptions?workspace_id=eq."+encodeURIComponent(workspaceId)+
      "&select=plan_id,status,current_period_end,activated_at&limit=1");
    const current=subscriptions?.[0];
    if(!current)return json(404,{error:"Workspace subscription record not found."});
    const now=new Date();
    const active=current.status==="active"&&new Date(current.current_period_end)>now;
    const previouslyActivated=Boolean(current.activated_at)&&current.plan_id!=="internal";
    // Plan changes are scheduled for the next paid period. No proration or
    // immediate entitlement change occurs before the provider confirms payment.
    const expiredPending=await rest("aivanta_payment_orders?workspace_id=eq."+encodeURIComponent(workspaceId)+"&status=eq.pending&expires_at=lt."+encodeURIComponent(now.toISOString())+"&select=id,provider&limit=20");
    for(const oldOrder of expiredPending||[]){
      let prepared=false;
      if(oldOrder.provider==="click"||oldOrder.provider==="payme"){
        const tx=await rest("aivanta_payment_provider_transactions?payment_order_id=eq."+encodeURIComponent(oldOrder.id)+"&state=eq.1&select=id&limit=1");
        prepared=Boolean(tx?.length);
      }
      if(!prepared)await rest("aivanta_payment_orders?id=eq."+encodeURIComponent(oldOrder.id)+"&status=eq.pending",{
        method:"PATCH",body:JSON.stringify({status:"expired",updated_at:now.toISOString()}),prefer:"return=minimal"
      });
    }
    const pending=await rest("aivanta_payment_orders?workspace_id=eq."+encodeURIComponent(workspaceId)+"&status=eq.pending&select=order_code,provider,expires_at&limit=1");
    if(pending?.length)return json(409,{error:"A payment order is already pending for this workspace. Finish it or wait for the provider transaction to settle before starting another checkout.",code:"PENDING_PAYMENT_EXISTS",order_code:pending[0].order_code,provider:pending[0].provider,expires_at:pending[0].expires_at});
    const periodStart=active?new Date(current.current_period_end):now;
    const periodEnd=new Date(periodStart);periodEnd.setUTCMonth(periodEnd.getUTCMonth()+1);
    // Charge activation only for a workspace that has never had a paid plan.
    // Expired subscriptions renew at the monthly price; a different selected
    // plan takes effect only after its verified payment activates this period.
    const totalUsd=Number(plan.monthly_usd)+(previouslyActivated?0:Number(plan.activation_usd));
    const currency=provider==="stripe"?"usd":"uzs";
    const amountMinor=provider==="stripe"?moneyMinor(totalUsd):uzsMinor(totalUsd);
    const expiresAt=new Date(now.getTime()+(provider==="stripe"?23*60*60*1000:30*60*1000));
    const order=await createOrder({workspaceId,userId:auth.user.id,planId,provider,amountMinor,currency,periodStart:periodStart.toISOString(),periodEnd:periodEnd.toISOString(),totalUsd,expiresAt:expiresAt.toISOString()});

    let checkoutUrl="";
    if(provider==="click"){
      const amount=(amountMinor/100).toFixed(2);
      const params=new URLSearchParams({
        service_id:process.env.CLICK_SERVICE_ID,merchant_id:process.env.CLICK_MERCHANT_ID,
        amount,transaction_param:order.order_code,
        return_url:APP_URL+"/checkout.html?payment=return&provider=click&order_code="+order.order_code+"&workspace_id="+order.workspace_id
      });
      checkoutUrl="https://my.click.uz/services/pay/?"+params.toString();
    }else if(provider==="payme"){
      const packed=["m="+process.env.PAYME_MERCHANT_ID,"ac.order_id="+order.order_code,
        "a="+String(amountMinor),"c="+APP_URL+"/checkout.html?payment=return&provider=payme&order_code="+order.order_code+"&workspace_id="+order.workspace_id,"l=uz"].join(";");
      checkoutUrl=(process.env.PAYME_CHECKOUT_BASE_URL||"https://checkout.paycom.uz/")+Buffer.from(packed).toString("base64");
    }else if(provider==="stripe"){
      checkoutUrl=await stripeCheckout(order,plan,totalUsd);
    }
    return json(200,{ok:true,order_code:order.order_code,provider,amount_minor:amountMinor,currency,
      period_end:periodEnd.toISOString(),checkout_url:checkoutUrl});
  }catch(error){
    console.error("AIVANTA checkout error:",error.message);
    return json(503,{error:"Checkout is temporarily unavailable. Please try again."});
  }
};
exports.handler=withRuntimeGuard(exports.handler);
