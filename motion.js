(function(){
  "use strict";
  var root=document.documentElement;
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if(reduce)return;
  root.classList.add("av-motion-enabled");
  var cardSelector="main > section,main > article,main > form,main > .panel,main > .shell,main > .wrap,main > .hero,main > .flow,main > .cta,main .panel,main .card,main .metric,main .story,main .feature,main .stat,main .task,main .preview,main .filter-panel,main .notice,main .post-card,main .brand-card,main .connection-card,main .calendar-day,main .metric-card,main .analytics-card,main .workspace-panel,main .step,main .community-section,main .newsletter-section,body > header";
  var interactiveSelector="button,a,[role=button],input,select,textarea,summary,.category-chip,.load-more,.avm-link,.avm-btn,.avm-toggle";
  var observer=("IntersectionObserver" in window)?new IntersectionObserver(function(entries){
    entries.forEach(function(entry){if(entry.isIntersecting){entry.target.classList.add("is-visible");observer.unobserve(entry.target);}});
  },{rootMargin:"0px 0px -36px 0px",threshold:.04}):null;
  var index=0;
  function enhance(scope){
    if(scope.nodeType!==1)return;
    if(scope.matches&&scope.matches(cardSelector)&&!scope.hasAttribute("data-av-motion")){
      scope.setAttribute("data-av-motion",scope.matches("main > .hero,main > .wrap")?"hero":"item");
      scope.style.setProperty("--av-motion-delay",Math.min(index%6,5)*55+"ms");
      index++;
      if(observer)observer.observe(scope);else scope.classList.add("is-visible");
    }
    if(scope.matches&&scope.matches(interactiveSelector))scope.classList.add("av-motion-interactive");
    if(scope.querySelectorAll){
      scope.querySelectorAll(cardSelector).forEach(function(el){if(!el.hasAttribute("data-av-motion"))enhance(el);});
      scope.querySelectorAll(interactiveSelector).forEach(function(el){el.classList.add("av-motion-interactive");});
    }
  }
  function start(){enhance(document.body);if("MutationObserver"in window){new MutationObserver(function(records){records.forEach(function(record){record.addedNodes.forEach(function(node){enhance(node);});});}).observe(document.body,{childList:true,subtree:true});}}
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();