/* Homepage enhancements: reveal-on-scroll and sticky header state. Content stays visible without JS. */
(() => {
  "use strict";
  const top = document.querySelector(".site-top");
  const onScroll = () => { if (top) top.classList.toggle("is-scrolled", window.scrollY > 8); };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || !("IntersectionObserver" in window)) return;
  const targets = document.querySelectorAll(".section-title,.feature,.module,.channel-list li,.step,.aud-grid article,.faq details,.flow>h2,.flow>p,.cta,.preview,.hero-points");
  const io = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add("is-visible");
      io.unobserve(entry.target);
    });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  targets.forEach(el => {
    const siblings = el.parentElement ? [...el.parentElement.children].indexOf(el) : 0;
    el.style.setProperty("--d", Math.min(siblings, 6) * 0.06 + "s");
    el.classList.add("reveal");
    io.observe(el);
  });
  // Safety: never leave content hidden if the observer misses anything.
  window.setTimeout(() => document.querySelectorAll(".reveal:not(.is-visible)").forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.top < window.innerHeight && r.bottom > 0) el.classList.add("is-visible");
  }), 2500);
})();
