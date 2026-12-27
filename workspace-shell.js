(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  let active = "overview", onAgents = null, snapshot = {}, calendarFilter = "all", calendarSearch = "";
  const labels = {overview:"Overview",calendar:"Content Calendar",agents:"AI Agents",social:"Social Accounts",analytics:"Analytics"};
  const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function mount() {
    const app = $("app");
    if (!app || $("av-workspace-shell")) return;
    const shell = document.createElement("div");
    shell.id = "av-workspace-shell";
    shell.className = "av-workspace-shell";
    shell.innerHTML = `
      <button type="button" class="av-mobile-menu" id="av-mobile-menu" aria-expanded="false" aria-controls="av-workspace-nav"><span></span><span></span><span></span><b>Menu</b></button>
      <div class="av-workspace-body">
        <aside class="av-workspace-nav" id="av-workspace-nav" aria-label="Workspace navigation">
          <div class="av-nav-caption">WORKSPACE</div>
          <nav>
            ${Object.entries(labels).map(([key,label])=>'<button type="button" data-workspace-tab="'+key+'" class="'+(key===active?'is-active':'')+'"><span class="av-nav-icon" data-av-icon="'+({overview:"grid",calendar:"calendar",agents:"sparkles",social:"link",analytics:"chart"}[key])+'" aria-hidden="true"></span><span>'+label+'</span><i></i></button>').join("")}
          </nav>
          <div class="av-nav-footer"><span class="av-live-dot"></span> Live workspace data</div>
        </aside>
        <div class="av-workspace-views">
          <section class="av-workspace-view is-active" data-workspace-panel="overview"><div id="av-overview-summary" class="av-overview-summary"></div><div id="av-overview-content"></div></section>
          <section class="av-workspace-view" data-workspace-panel="calendar"><div class="av-view-heading"><div><span class="av-view-eyebrow">PLANNING & PUBLISHING</span><h2>Content Calendar</h2><p>Your real scheduled posts, drafts and strategy plan.</p></div></div><div id="av-calendar-live" class="av-live-panel"></div></section>
          <section class="av-workspace-view" data-workspace-panel="agents"><div class="av-view-heading"><div><span class="av-view-eyebrow">YOUR AI TEAM</span><h2>AI Agents</h2><p>Agents configured for this workspace.</p></div><button type="button" class="av-outline" id="av-agents-refresh">Refresh</button></div><div id="av-agents-live" class="av-live-panel"><p class="av-empty">Loading workspace agents…</p></div></section>
          <section class="av-workspace-view" data-workspace-panel="social"><div class="av-view-heading"><div><span class="av-view-eyebrow">CHANNEL MANAGEMENT</span><h2>Social Accounts</h2><p>Connected accounts and their current connection status.</p></div><a class="av-outline" href="/marketing-connections.html">Manage connections ↗</a></div><div id="av-social-live" class="av-live-panel"></div></section>
          <section class="av-workspace-view" data-workspace-panel="analytics"><div id="av-analytics-content"></div></section>
        </div>
      </div>
      <div class="av-mobile-scrim" id="av-mobile-scrim"></div>`;
    const header = $("workspace-header"), selector = $("workspace-selector");
    if (selector?.nextSibling) app.insertBefore(shell, selector.nextSibling); else app.appendChild(shell);
    const body = shell.querySelector(".av-workspace-views");
    const move = (id,panel) => { const el=$(id), target=shell.querySelector('[data-workspace-panel="'+panel+'"]'); if(el&&target)target.appendChild(el); };
    ["marketing-quick-actions","publishing-readiness","copilot-panel"].forEach(id=>move(id,"overview"));
    ["campaign-panel","newsroom-panel","publishing-workflow","content-composer","recent-posts-panel"].forEach(id=>move(id,"calendar"));
    move("ai-social-crud-panel","social");
    move("analytics","analytics");
    $("av-overview-content").appendChild($("publishing-readiness"));
    $("av-analytics-content").appendChild($("analytics"));
    shell.addEventListener("click", event => {
      const tab = event.target.closest("[data-workspace-tab]");
      if(tab){show(tab.dataset.workspaceTab);return;}
      if(event.target.closest("#av-mobile-menu")) toggleMenu();
      if(event.target.closest("#av-mobile-scrim")) closeMenu();
      if(event.target.closest("#av-agents-refresh")) onAgents?.();
      const filter=event.target.closest("[data-calendar-filter]");
      if(filter){calendarFilter=filter.dataset.calendarFilter;renderCalendar();}
      const anchor=event.target.closest('a[href^="#"]');
      if(anchor){const target=anchor.getAttribute("href").slice(1);const tab=target==="analytics"?"analytics":(["campaign-panel","content-composer","recent-posts-panel","publishing-workflow","newsroom-panel"].includes(target)?"calendar":null);if(tab){event.preventDefault();show(tab);document.getElementById(target)?.scrollIntoView({behavior:"smooth",block:"start"});}}
    });
    shell.addEventListener("input",event=>{if(event.target.id==="av-calendar-search"){calendarSearch=event.target.value;renderCalendar();const input=$("av-calendar-search");if(input){input.focus();input.setSelectionRange(calendarSearch.length,calendarSearch.length);}}});
    show("overview");
  }
  function show(key) {
    if(!labels[key]) key="overview";
    active=key;
    document.querySelectorAll("[data-workspace-tab]").forEach(btn=>{const selected=btn.dataset.workspaceTab===key;btn.classList.toggle("is-active",selected);btn.setAttribute("aria-current",selected?"page":"false");});
    document.querySelectorAll("[data-workspace-panel]").forEach(panel=>panel.classList.toggle("is-active",panel.dataset.workspacePanel===key));
    const crumb=$("av-workspace-breadcrumb"); if(crumb)crumb.textContent=labels[key];
    closeMenu();
    if(key==="agents" && onAgents) onAgents();
    if(key==="overview") renderOverview();
    if(key==="calendar") renderCalendar();
    if(key==="social") renderSocial();
  }
  function toggleMenu(){const nav=$("av-workspace-nav"),button=$("av-mobile-menu");const open=!nav.classList.contains("is-open");nav.classList.toggle("is-open",open);$("av-mobile-scrim").classList.toggle("is-visible",open);button.setAttribute("aria-expanded",String(open));}
  function closeMenu(){const nav=$("av-workspace-nav"),button=$("av-mobile-menu"),scrim=$("av-mobile-scrim");nav?.classList.remove("is-open");scrim?.classList.remove("is-visible");button?.setAttribute("aria-expanded","false");}
  function setData(next){snapshot={...snapshot,...(next||{})};renderOverview();renderCalendar();renderSocial();if(snapshot.agents)renderAgents(snapshot.agents);}
  function metric(label,value,detail){return '<article class="av-live-metric"><small>'+escapeHtml(label)+'</small><b>'+escapeHtml(value)+'</b><span>'+escapeHtml(detail)+'</span></article>';}
  function renderOverview(){
    const root=$("av-overview-summary");if(!root)return;
    const posts=snapshot.posts||[],accounts=snapshot.accounts||[],campaigns=snapshot.campaigns||[];
    const connected=accounts.filter(a=>a.status==="connected").length;
    const scheduled=(snapshot.publications||[]).filter(p=>["queued","awaiting_approval","publishing"].includes(p.status)).length;
    const publications=snapshot.publications||[];
    const upcoming=publications.filter(p=>p.scheduled_at&&new Date(p.scheduled_at).getTime()>=Date.now()&&["queued","awaiting_approval","publishing","scheduled"].includes(String(p.status||"").toLowerCase())).sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at));
    const latest=posts.map(p=>({kind:"post",title:p.title||p.caption||"Untitled post",status:p.status||"draft",at:p.updated_at||p.created_at})).concat(campaigns.map(x=>({kind:"campaign",title:x.name||x.title||"Campaign",status:x.status||"campaign",at:x.updated_at||x.created_at}))).filter(x=>x.at).sort((a,b)=>new Date(b.at)-new Date(a.at)).slice(0,6);
    const next=upcoming[0];
    const fmt=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?"—":date.toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});};
    const activity=latest.length?latest.map(item=>'<article class="av-activity-row"><span class="av-activity-icon" data-av-icon="'+(item.kind==="post"?"edit":"layers")+'" aria-hidden="true"></span><div><b>'+escapeHtml(item.title)+'</b><small>'+escapeHtml(item.kind)+" · "+escapeHtml(item.status)+'</small></div><time>'+escapeHtml(fmt(item.at))+'</time></article>').join(""):'<p class="av-empty">New posts and campaigns will appear here as your team works.</p>';
    const nextMarkup=next?'<div class="av-next-publication"><span class="av-view-eyebrow">NEXT SCHEDULED PUBLICATION</span><b>'+escapeHtml(next.title||next.caption||"Scheduled post")+'</b><p>'+escapeHtml(String(next.platform||"Social channel").toUpperCase())+' · '+escapeHtml(fmt(next.scheduled_at))+'</p></div>':'<div class="av-next-publication"><span class="av-view-eyebrow">PUBLISHING QUEUE</span><b>No upcoming publication</b><p>Schedule a post to see your next publishing slot here.</p><a class="av-outline" href="#content-composer">Create content ↗</a></div>';
    root.innerHTML='<div class="av-overview-heading"><div><span class="av-view-eyebrow">WORKSPACE OVERVIEW</span><h2>Good to see you. Let’s grow your brand.</h2><p>Live activity from your selected workspace and brand.</p></div><span class="av-live-status"><i></i> LIVE DATA</span></div><div class="av-overview-metrics">'+metric("POSTS & DRAFTS",posts.length,"Records for this brand") + metric("CONNECTED CHANNELS",connected,accounts.length+" total account records") + metric("IN PUBLISHING QUEUE",scheduled,"Queued and awaiting approval") + metric("CAMPAIGNS",campaigns.length,"Campaigns in this workspace")+'</div><div class="av-overview-lower"><section class="av-live-panel"><div class="av-live-panel-head"><h3>Recent workspace activity</h3><span>Latest 6 records</span></div>'+activity+'</section>'+nextMarkup+'</div>';
  }
  function renderCalendar(){
    const root=$("av-calendar-live");if(!root)return;
    const posts=snapshot.posts||[],pubs=snapshot.publications||[],strategy=snapshot.strategyCalendar||[];
    const now=Date.now();
    const entries=posts.map(post=>{const dest=pubs.filter(p=>p.post_id===post.id);const when=dest.map(p=>p.scheduled_at).filter(Boolean).sort()[0]||post.scheduled_at||post.created_at;return {...post,when,channel:dest.map(p=>p.platform).filter(Boolean).join(", "),state:dest.map(p=>p.status).join(", ")||post.status,publicationStates:dest.map(p=>p.status)};}).sort((a,b)=>String(a.when||"").localeCompare(String(b.when||"")));
    const matches=entries.filter(item=>{
      const status=String(item.status||"").toLowerCase(),pub=item.publicationStates.map(x=>String(x||"").toLowerCase());
      if(calendarFilter==="upcoming"&&!(item.when&&new Date(item.when).getTime()>=now&&pub.some(x=>["queued","awaiting_approval","publishing","scheduled"].includes(x))))return false;
      if(calendarFilter==="drafts"&&status!=="draft"&&!pub.includes("draft"))return false;
      if(calendarFilter==="published"&&status!=="published"&&!pub.includes("published"))return false;
      const needle=calendarSearch.trim().toLowerCase();
      return !needle||[item.title,item.caption,item.content,item.channel,item.status].some(value=>String(value||"").toLowerCase().includes(needle));
    });
    const filters=[["all","All content"],["upcoming","Upcoming"],["drafts","Drafts"],["published","Published"]];
    root.innerHTML='<div class="av-calendar-toolbar"><label class="av-calendar-search"><span>Search content</span><input id="av-calendar-search" type="search" placeholder="Search titles, captions or channels…" value="'+escapeHtml(calendarSearch)+'"></label><div class="av-calendar-filters" role="group" aria-label="Filter calendar">'+filters.map(([key,label])=>'<button type="button" data-calendar-filter="'+key+'" class="'+(calendarFilter===key?'is-active':'')+'" aria-pressed="'+(calendarFilter===key?'true':'false')+'">'+label+'</button>').join("")+'</div></div><div class="av-calendar-columns"><div class="av-live-panel"><div class="av-live-panel-head"><h3>Content & publishing timeline</h3><span>'+matches.length+' of '+entries.length+' items</span></div>'+(matches.length?matches.map(item=>'<article class="av-live-row"><span class="av-row-date">'+escapeHtml(item.when?new Date(item.when).toLocaleDateString():"—")+'</span><div><b>'+escapeHtml(item.title||"Untitled content")+'</b><small>'+escapeHtml(item.channel||"No channel selected")+' · '+escapeHtml(item.state)+'</small></div><span class="av-row-state">'+escapeHtml(item.status||"draft")+'</span></article>').join(""):'<div class="av-empty-card"><h3>No matching content</h3><p>Try another filter or create a post to start filling your calendar.</p><a class="av-outline" href="#content-composer">Create a post ↗</a></div>')+'</div><div class="av-live-panel"><div class="av-live-panel-head"><h3>Strategy calendar</h3><span>'+strategy.length+' ideas</span></div>'+(strategy.length?strategy.slice(0,12).map(item=>'<article class="av-live-row"><span class="av-row-date">DAY '+escapeHtml(item.day)+'</span><div><b>'+escapeHtml(item.topic||item.format||"Content idea")+'</b><small>'+escapeHtml(item.format||"Strategy idea")+'</small></div></article>').join(""):'<p class="av-empty">No saved strategy calendar for this brand yet.</p>')+'</div></div>';
  }
  function renderSocial(){
    const root=$("av-social-live");if(!root)return;
    const accounts=Array.isArray(snapshot.accounts)?snapshot.accounts:[];
    const connected=accounts.filter(a=>a.status==="connected"&&!a.token_expired&&!a.token_expiring_soon).length;
    const attention=accounts.filter(a=>a.status==="reauthorization_required"||a.token_expired||a.token_expiring_soon||a.status!=="connected").length;
    const stateOf=a=>a.status==="reauthorization_required"?"Reconnect required":a.token_expired?"Token expired":a.token_expiring_soon?"Token expiring soon":a.status==="connected"?"Connected":String(a.status||"Unknown").replace(/_/g," ");
    const detailOf=a=>a.last_error_code?"Connection issue · "+a.last_error_code:a.token_expired?"The access token has expired. Reconnect this account to restore publishing.":a.token_expiring_soon?"The access token expires soon. Reconnect before publishing is interrupted.":a.status==="connected"?"Connection is active.":"Review this account's connection in settings.";
    const cards=accounts.length?'<div class="av-social-summary"><div><b>'+connected+'</b><span>Healthy connections</span></div><div><b>'+attention+'</b><span>Need attention</span></div><div><b>'+accounts.length+'</b><span>Total accounts</span></div></div><div class="av-social-grid">'+accounts.map(a=>{
      const needsAttention=a.status!=="connected"||a.token_expired||a.token_expiring_soon;
      return '<article class="av-social-card '+(needsAttention?'has-attention':'')+'"><div class="av-social-mark">'+escapeHtml(String(a.platform||"?").slice(0,1).toUpperCase())+'</div><div class="av-social-info"><b>'+escapeHtml(a.account_name||a.platform||"Social account")+'</b><small>'+escapeHtml(String(a.platform||"").toUpperCase())+' · '+escapeHtml(a.account_handle||a.external_account_id||"")+'</small><span class="av-connection-state '+(needsAttention?"is-attention":"is-connected")+'">'+escapeHtml(stateOf(a))+'</span><small>'+escapeHtml(detailOf(a))+'</small>'+(a.last_verified_at?'<small>Last verified · '+escapeHtml(new Date(a.last_verified_at).toLocaleString())+'</small>':'<small>Not yet verified</small>')+'</div><a class="av-social-action" href="/marketing-connections.html">'+(needsAttention?"Reconnect / review":"Manage account")+' ↗</a></article>';
    }).join("")+'</div>':'<div class="av-empty-card"><h3>No social accounts yet</h3><p>Connect a channel to start planning and publishing from your workspace.</p><a class="av-outline" href="/marketing-connections.html">Connect social accounts ↗</a></div>';
    root.innerHTML=cards;
  }
  function renderAgents(agents,runs=[]){
    const root=$("av-agents-live");if(!root)return;
    const list=Array.isArray(agents)?agents:[];
    const history=Array.isArray(runs)?runs:[];
    const agentNames=new Map(list.map(agent=>[agent.id,agent.name||"AI Agent"]));
    const cards=list.length?'<div class="av-agent-grid">'+list.map(a=>'<article class="av-agent-card"><span class="av-agent-mark" data-av-icon="bot" aria-hidden="true"></span><div><b>'+escapeHtml(a.name||"AI Agent")+'</b><small>'+escapeHtml(a.module||"workspace")+' · '+escapeHtml(a.model||"AI")+'</small><span class="av-connection-state '+(a.status==="active"?"is-connected":"is-attention")+'">'+escapeHtml(a.status||"unknown")+'</span>'+(a.description?'<p>'+escapeHtml(a.description)+'</p>':'')+'</div></article>').join("")+'</div>':'<div class="av-empty-card"><h3>No AI agents configured</h3><p>AI agents created for this workspace will appear here. You can still use AIVANTA’s built-in content and strategy tools.</p></div>';
    const fmt=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?"—":date.toLocaleString(undefined,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"});};
    const summary=run=>{const input=run.input_summary;const prompt=typeof input==="string"?input:(input&&typeof input.prompt==="string"?input.prompt:"Agent task");return prompt.slice(0,180);};
    const runsMarkup=history.length?history.slice(0,30).map(run=>'<article class="av-agent-run"><div class="av-agent-run-main"><b>'+escapeHtml(agentNames.get(run.agent_id)||"AI Agent")+'</b><p>'+escapeHtml(summary(run))+'</p><small>'+escapeHtml(run.trigger_type||"task")+' · '+escapeHtml(fmt(run.created_at))+'</small></div><div class="av-agent-run-meta"><span class="av-agent-run-status is-'+escapeHtml(run.status||"unknown")+'">'+escapeHtml(run.status||"unknown")+'</span>'+(Number(run.total_tokens)>0?'<small>'+escapeHtml(Number(run.total_tokens).toLocaleString())+' tokens</small>':'')+'</div></article>').join(""):'<p class="av-empty">Agent task history will appear here after the first run.</p>';
    root.innerHTML=cards+'<section class="av-agent-history"><div class="av-live-panel-head"><h3>Recent execution history</h3><span>'+history.length+' recent runs</span></div>'+runsMarkup+'</section>';
  }
  function init(options={}){onAgents=options.onAgents||null;mount();}
  window.AIVANTA_WORKSPACE_SHELL={init,setData,show,renderAgents,getActive:()=>active};
})();