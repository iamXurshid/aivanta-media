(() => {
  const $=id=>document.getElementById(id);
  const db=window.supabase.createClient(window.AIVANTA_SUPABASE_URL,window.AIVANTA_SUPABASE_KEY);
  const params=new URLSearchParams(location.search);
  let session=null,workspaces=[],selectedProvider="",pendingCheckout=null;
  const providerInfo={
    click:{name:"Click",detail:"Pay in Uzbek soum through Click SuperApp or my.click.uz.",currency:"UZS",icon:"C"},
    payme:{name:"Payme",detail:"Pay in Uzbek soum through Payme Business.",currency:"UZS",icon:"P"},
    stripe:{name:"Stripe",detail:"International card checkout in USD, where the merchant account is eligible.",currency:"USD",icon:"S"}
  };
  function message(text,error=false){$("checkout-message").textContent=text;$("checkout-message").classList.toggle("error",error);}
  function authHeaders(){return {Authorization:"Bearer "+session.access_token,"Content-Type":"application/json"};}
  async function api(method,queryOrBody){
    const url="/.netlify/functions/payment-checkout"+(method==="GET"?"?"+new URLSearchParams(queryOrBody).toString():"");
    const response=await fetch(url,{method,headers:authHeaders(),body:method==="POST"?JSON.stringify(queryOrBody):undefined});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Payment request failed.");
    return data;
  }
  function formatAmount(minor,currency){
    const amount=Number(minor)/(currency==="uzs"?100:100);
    return new Intl.NumberFormat(currency==="uzs"?"uz-UZ":"en-US",{style:"currency",currency:currency.toUpperCase(),maximumFractionDigits:currency==="uzs"?0:2}).format(amount);
  }
  function selectProvider(id){
    selectedProvider=id;
    document.querySelectorAll(".payment-provider").forEach(el=>{
      const active=el.dataset.provider===id;
      el.classList.toggle("selected",active);
      el.setAttribute("aria-pressed",String(active));
    });
    $("create-payment").disabled=!selectedProvider;
  }
  async function loadProviders(){
    selectedProvider="";
    $("create-payment").disabled=true;
    $("payment-providers").innerHTML='<p class="empty">Loading available payment methods…</p>';
    const data=await api("GET",{workspace_id:$("checkout-workspace").value});
    const methods=data.providers||[];
    $("payment-providers").innerHTML=methods.map(p=>{
      const info=providerInfo[p.id]||{name:p.id,detail:"Payment provider",icon:"?"};
      return '<button type="button" class="payment-provider'+(p.available?"":" unavailable")+'" data-provider="'+p.id+'" aria-pressed="false" '+(p.available?"":"disabled")+ '>'+
        '<span class="provider-icon">'+info.icon+'</span><span class="provider-copy"><b>'+info.name+'</b><small>'+info.detail+'</small></span>'+
        '<span class="provider-state">'+(p.available?"Available":"Coming soon")+'</span></button>';
    }).join("");
    $("payment-providers").querySelectorAll("[data-provider]:not(:disabled)").forEach(el=>el.addEventListener("click",()=>selectProvider(el.dataset.provider)));
    const closed=!methods.some(p=>p.available);
    $("checkout-waitlist").hidden=!closed;$("create-payment").hidden=closed;
    const waitlistLink=$("checkout-waitlist").querySelector("a");
    const syncWaitlistPlan=()=>{waitlistLink.href="/pricing.html?join="+encodeURIComponent($("checkout-plan").value);};
    syncWaitlistPlan();
    $("checkout-plan").addEventListener("change",syncWaitlistPlan);
    if(closed)message("Online payment is not open yet. Your current plan keeps working, and nothing will be charged.",true);
    else message("Choose any available provider. Your workspace will be activated only after its verified payment callback.");
  }
  async function checkPaymentReturn(){
    const state=params.get("payment"),orderCode=params.get("order_code"),workspaceId=params.get("workspace_id");
    if(!orderCode||!workspaceId)return;
    if(state==="cancelled"){
      try{
        const result=await api("POST",{action:"cancel_stripe_checkout",workspace_id:workspaceId,order_code:orderCode});
        message(result.message||"Checkout cancelled. You can choose another payment provider.");
      }catch(error){message(error.message||"Could not safely cancel the Stripe checkout.",true);}
      history.replaceState({},document.title,location.pathname+"?plan="+encodeURIComponent(params.get("plan")||"starter"));
      return;
    }
    if(state!=="return")return;
    $("payment-status").hidden=false;
    $("payment-confirmation").hidden=true;
    await refreshPaymentStatus(orderCode,workspaceId);
    history.replaceState({},document.title,location.pathname+"?payment=return&order_code="+encodeURIComponent(orderCode)+"&workspace_id="+encodeURIComponent(workspaceId));
  }
  async function refreshPaymentStatus(orderCode=params.get("order_code"),workspaceId=params.get("workspace_id")){
    if(!orderCode||!workspaceId)return;
    $("payment-status-title").textContent="Checking payment status…";
    $("payment-status-text").textContent="AIVANTA checks the provider confirmation on the server. Returning from the payment page alone does not activate a plan.";
    try{
      const data=await api("GET",{workspace_id:workspaceId,order_code:orderCode});
      if(data.status==="paid"){
        $("payment-status-title").textContent="Payment confirmed";
        $("payment-status-text").textContent="Your "+data.plan_id.toUpperCase()+" plan is active until "+new Date(data.period_end).toLocaleString()+".";
        message("Payment verified. Your workspace subscription is active.");
      }else{
        $("payment-status-title").textContent="Payment is not confirmed yet";
        $("payment-status-text").textContent="Current order status: "+data.status+". If you completed payment, refresh this status in a moment. Do not pay a second time while the provider is processing the first payment.";
        message("Waiting for the payment provider's verified callback.");
      }
    }catch(error){$("payment-status-title").textContent="Could not verify payment";$("payment-status-text").textContent=error.message;message(error.message,true);}
  }
  async function boot(){
    const {data,error}=await db.auth.getSession();
    if(error)throw error;
    session=data.session;
    if(!session){
      $("checkout-login").hidden=false;$("checkout-app").hidden=true;
      document.documentElement.classList.add("aivanta-auth-ready");
      message("Sign in to choose the workspace and continue to payment.");
      return;
    }
    $("checkout-login").hidden=true;$("checkout-app").hidden=false;
    document.documentElement.classList.add("aivanta-auth-ready");
    const {data:members,error:memberError}=await db.from("workspace_members").select("workspace_id,role,workspaces(id,name,slug)").eq("user_id",session.user.id);
    if(memberError)throw memberError;
    workspaces=(members||[]).filter(m=>["owner","admin"].includes(m.role)).map(m=>m.workspaces).filter(Boolean);
    if(!workspaces.length){message("No workspace found. Create one before purchasing a plan.",true);return;}
    $("checkout-workspace").innerHTML=workspaces.map(w=>'<option value="'+w.id+'">'+String(w.name||"Workspace").replace(/[<>]/g,"")+'</option>').join("");
    const wanted=params.get("workspace_id");
    if(wanted&&workspaces.some(w=>w.id===wanted))$("checkout-workspace").value=wanted;
    const plan=params.get("plan");
    if(["starter","growth","business"].includes(plan))$("checkout-plan").value=plan;
    $("checkout-workspace").addEventListener("change",()=>loadProviders().catch(e=>message(e.message,true)));
    $("create-payment").addEventListener("click",createPayment);
    $("continue-payment").addEventListener("click",()=>{
      if(pendingCheckout?.checkout_url)location.assign(pendingCheckout.checkout_url);
    });
    $("refresh-payment-status").addEventListener("click",()=>refreshPaymentStatus());
    await loadProviders();
    await checkPaymentReturn();
  }
  async function createPayment(){
    if(!selectedProvider)return;
    $("create-payment").disabled=true;
    message("Creating a secure payment order…");
    try{
      const data=await api("POST",{workspace_id:$("checkout-workspace").value,plan_id:$("checkout-plan").value,provider:selectedProvider});
      pendingCheckout=data;
      $("payment-confirmation").hidden=false;
      $("payment-amount").textContent=formatAmount(data.amount_minor,data.currency);
      $("payment-period").textContent="Plan: "+data.plan_id.toUpperCase()+" · access period ends "+new Date(data.period_end).toLocaleString()+".";
      $("continue-payment").textContent="Continue to "+providerInfo[data.provider].name;
      message("Order created. Confirm the amount above, then continue to the provider's secure payment page.");
    }catch(error){message(error.message,true);}
    finally{$("create-payment").disabled=!selectedProvider;}
  }
  $("checkout-login-form").addEventListener("submit",async e=>{
    e.preventDefault();
    message("Signing in…");
    const {error}=await db.auth.signInWithPassword({email:$("checkout-email").value.trim(),password:$("checkout-password").value});
    if(error){message(error.message,true);return;}
    try{await boot();}catch(err){message(err.message,true);}
  });
  boot().catch(error=>{document.documentElement.classList.add("aivanta-auth-ready");message(error.message||"Checkout could not be initialized.",true);});
})();
