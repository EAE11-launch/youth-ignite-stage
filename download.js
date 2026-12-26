/* Youth Ignite 2026 — Download Page Minimal Interactions */
'use strict';

(function () {
  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const logoStage = document.getElementById('logo-orbit');
  if (logoStage && !prefersReduced) {
    logoStage.addEventListener('pointermove', (e) => {
      const rect = logoStage.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      logoStage.style.transform = `perspective(600px) rotateY(${(nx * 10).toFixed(1)}deg) rotateX(${(-ny * 10).toFixed(1)}deg)`;
    });
    logoStage.addEventListener('pointerleave', () => {
      logoStage.style.transform = '';
    });
  }

  const dlBtn = document.getElementById('btn-download-exe');
  const dlToast = document.getElementById('dl-toast');
  const step1 = document.getElementById('step-card-1');
  if (dlBtn && dlToast) {
    dlBtn.addEventListener('click', () => {
      dlToast.hidden = false;
      if (step1) step1.classList.add('is-highlighted');
    });
  }
})();
