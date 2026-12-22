"use strict";
const { withRuntimeGuard } = require("./_shared/runtime-supabase-guard");
const { json, rest } = require("./_shared/aivanta");
const crypto=require("node:crypto");

function authorized(event){
  const expected="Basic "+Buffer.from(String(process.env.PAYME_LOGIN||"")+":"+String(process.env.PAYME_KEY||"")).toString("base64");
  const actual=String(event.headers?.authorization||event.headers?.Authorization||"");
  const a=Buffer.from(actual),b=Buffer.from(expected);
  return Boolean(process.env.PAYME_LOGIN&&process.env.PAYME_KEY)&&a.length===b.length&&crypto.timingSafeEqual(a,b);
}
function rpcError(id,code,message,data){
  return {jsonrpc:"2.0",id,error:{code,message,data}};
}
function ok(id,result){return {jsonrpc:"2.0",id,result};}
async function rpc(path,body){
  const value=await rest("rpc/"+path,{method:"POST",body:JSON.stringify(body)});
  return Array.isArray(value)?value[0]:value;
}
exports.handler=async event=>{
  if(event.httpMethod==="OPTIONS")return json(204,{});
  if(event.httpMethod!=="POST")return json(405,{error:"Method not allowed."});
  const requestId=(()=>{try{return JSON.parse(event.body||"{}").id??null}catch{return null}})();
  if(!authorized(event))return json(200,rpcError(requestId,-32504,"Insufficient privilege to perform this method."));
  try{
    const req=JSON.parse(event.body||"{}");
    const method=String(req.method||""),p=req.params||{},id=req.id??null;
    if(method==="CheckPerformTransaction"){
      const orderCode=String(p.account?.order_id||"");
      const rows=await rest("aivanta_payment_orders?order_code=eq."+encodeURIComponent(orderCode)+
        "&provider=eq.payme&select=amount_minor,currency,status,expires_at&limit=1");
      const order=rows?.[0];
      if(!order)return json(200,rpcError(id,-31050,"Payment order not found.",{field:"account"}));
      if(order.status!=="pending"||new Date(order.expires_at)<new Date())return json(200,rpcError(id,-31008,"Payment order is not payable."));
      if(order.currency!=="uzs"||Number(order.amount_minor)!==Number(p.amount))return json(200,rpcError(id,-31001,"Incorrect amount."));
      return json(200,ok(id,{allow:true}));
    }
    if(method==="CreateTransaction"){
      const orderCode=String(p.account?.order_id||"");
      const result=await rpc("aivanta_payme_create_transaction",{
        p_provider_transaction_id:String(p.id||""),p_order_code:orderCode,
        p_amount_minor:Number(p.amount),p_provider_created_at:Number(p.time)
      });
      if(!result?.ok){
        const code=result?.reason==="order_not_found"?-31050:result?.reason==="amount_mismatch"?-31001:-31008;
        return json(200,rpcError(id,code,"Cannot create transaction.",code===-31050?{field:"account"}:undefined));
      }
      return json(200,ok(id,{create_time:Number(result.create_time),transaction:String(result.transaction),state:Number(result.state)}));
    }
    if(method==="PerformTransaction"){
      const result=await rpc("aivanta_payme_perform_transaction",{p_provider_transaction_id:String(p.id||"")});
      if(!result?.ok)return json(200,rpcError(id,result?.reason==="transaction_not_found"?-31003:-31008,"Cannot perform transaction."));
      return json(200,ok(id,{transaction:String(result.transaction),perform_time:Number(result.perform_time),state:2}));
    }
    if(method==="CancelTransaction"){
      const result=await rpc("aivanta_payme_cancel_transaction",{
        p_provider_transaction_id:String(p.id||""),p_reason:Number.isInteger(p.reason)?p.reason:1
      });
      if(!result?.ok)return json(200,rpcError(id,result?.reason==="transaction_not_found"?-31003:-31007,"Cannot cancel transaction."));
      return json(200,ok(id,{transaction:String(result.transaction),cancel_time:Number(result.cancel_time),state:Number(result.state)}));
    }
    if(method==="CheckTransaction"){
      const rows=await rest("aivanta_payment_provider_transactions?provider=eq.payme&provider_transaction_id=eq."+
        encodeURIComponent(String(p.id||""))+"&select=id,state,provider_created_at,perform_time,cancel_time,reason&limit=1");
      const tx=rows?.[0];if(!tx)return json(200,rpcError(id,-31003,"Transaction not found."));
      return json(200,ok(id,{create_time:Number(tx.provider_created_at),perform_time:Number(tx.perform_time||0),
        cancel_time:Number(tx.cancel_time||0),transaction:String(tx.id),state:Number(tx.state),reason:tx.reason??null}));
    }
    if(method==="GetStatement"){
      const from=Number(p.from),to=Number(p.to);
      if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<=0||to<from){
        return json(200,rpcError(id,-31008,"Invalid statement period."));
      }
      const statementQuery="aivanta_payment_provider_transactions?provider=eq.payme&provider_created_at=gte."+from+
        "&provider_created_at=lte."+to+
        "&select=id,provider_transaction_id,amount_minor,provider_created_at,perform_time,cancel_time,state,reason,payment_order_id";
      const pageSize=500,maxTransactions=10000;
      const rows=[];
      for(let offset=0;offset<maxTransactions;offset+=pageSize){
        const page=await rest(statementQuery+"&order=provider_created_at.asc,id.asc&limit="+pageSize+"&offset="+offset);
        rows.push(...(page||[]));
        if(!page||page.length<pageSize)break;
      }
      if(rows.length===maxTransactions){
        const overflow=await rest(statementQuery+"&order=provider_created_at.asc,id.asc&limit=1&offset="+maxTransactions);
        if(overflow?.length){
          return json(200,rpcError(id,-32400,"Statement period contains too many transactions; request a narrower period."));
        }
      }
      const orderIds=[...new Set(rows.map(tx=>tx.payment_order_id).filter(Boolean))];
      const orderCodes=new Map();
      for(let offset=0;offset<orderIds.length;offset+=100){
        const ids=orderIds.slice(offset,offset+100).map(value=>encodeURIComponent(value)).join(",");
        const orders=await rest("aivanta_payment_orders?id=in.("+ids+")&select=id,order_code");
        for(const order of orders||[])orderCodes.set(order.id,order.order_code);
      }
      const transactions=rows.map(tx=>{
        const orderCode=orderCodes.get(tx.payment_order_id);
        if(!orderCode)throw new Error("Payme statement transaction has no linked AIVANTA order.");
        return {id:tx.provider_transaction_id,time:Number(tx.provider_created_at),amount:Number(tx.amount_minor),
          account:{order_id:orderCode},create_time:Number(tx.provider_created_at),
          perform_time:Number(tx.perform_time||0),cancel_time:Number(tx.cancel_time||0),
          transaction:String(tx.id),state:Number(tx.state),reason:tx.reason??null};
      });
      return json(200,ok(id,{transactions}));
    }
    return json(200,rpcError(id,-32601,"Method not found."));
  }catch(error){
    console.error("Payme Merchant API error:",error.message);
    return json(200,rpcError(requestId,-32400,"System error."));
  }
};
exports.handler=withRuntimeGuard(exports.handler);
