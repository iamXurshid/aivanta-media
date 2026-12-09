// AIVANTA cinematic scroll choreography — progressive enhancement only.
(() => {
  const root = document.documentElement;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ticking = false;

  const updateProgress = () => {
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const progress = Math.min(1, Math.max(0, window.scrollY / max));
    root.style.setProperty('--cinema-progress', progress.toFixed(4));
    root.style.setProperty('--page-progress', (progress * 100).toFixed(2) + '%');
    root.style.setProperty('--hero-shift', (-progress * 26).toFixed(2) + 'px');
    root.style.setProperty('--hero-scale', (1 - progress * 0.045).toFixed(4));
    ticking = false;
  };
  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(updateProgress);
    }
  };

  const reveal = (scope = document) => {
    if (reduce) return;
    const targets = scope.querySelectorAll(
      '.sectionhead, .data-card, .trend, .radar-card, .brief-item, .company-card, .heatmap-wrap, .story, .newsletter > div, .newsletter form'
    );
    targets.forEach((el, index) => {
      if (el.dataset.cinemaReveal) return;
      el.dataset.cinemaReveal = 'pending';
      el.classList.add('cinema-reveal');
      el.style.setProperty('--reveal-delay', Math.min(index % 6, 5) * 65 + 'ms');
      observer.observe(el);
    });
  };

  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      entry.target.dataset.cinemaReveal = 'shown';
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -35px 0px' });

  reveal();
  const contentObserver = new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(node => {
      if (node.nodeType === 1) {
        if (node.matches?.('.story, .radar-card, .brief-item, .company-card, .trend')) reveal(node.parentElement || document);
        reveal(node);
      }
    }));
  });
  contentObserver.observe(document.querySelector('main') || document.body, { childList: true, subtree: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  updateProgress();

  // Give the section currently occupying the viewport a subtle editorial focus.
  const sections = [...document.querySelectorAll('main > section[id]')];
  const sectionObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => entry.target.classList.toggle('cinema-current', entry.isIntersecting));
  }, { threshold: 0.22 });
  sections.forEach(section => sectionObserver.observe(section));
})();
