/* ==========================================================================
   YOUTH IGNITE 2026 — DYNAMIC DOWNLOAD PORTAL INTERACTIVITY
   Zero-dependency particle engine, interactive mini LED preview & spotlight cards
   ========================================================================== */

'use strict';

(function () {
  const prefersReduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 1. 60fps Duotone Floating Particles (Fire Orange + Electric Cyan) */
  const canvas = document.getElementById('dl-particles');
  if (canvas && !prefersReduced) {
    const ctx = canvas.getContext('2d');
    const particles = [];
    const COUNT = 44;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function spawn(initial) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const isOrange = Math.random() < 0.52;
      return {
        x: isOrange ? Math.random() * (w * 0.58) : w * 0.42 + Math.random() * (w * 0.58),
        y: initial ? Math.random() * h : h + 15 + Math.random() * 40,
        r: 0.9 + Math.random() * 2.1,
        vy: -(0.12 + Math.random() * 0.34),
        vx: (Math.random() - 0.5) * 0.18,
        alpha: 0.14 + Math.random() * 0.4,
        phase: Math.random() * Math.PI * 2,
        color: isOrange ? '255, 118, 36' : '16, 206, 240',
      };
    }

    resize();
    for (let i = 0; i < COUNT; i++) particles.push(spawn(true));
    window.addEventListener('resize', resize);

    function tick(ts) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.y += p.vy;
        p.x += p.vx + Math.sin(ts * 0.0007 + p.phase) * 0.12;
        if (p.y < -20 || p.x < -30 || p.x > w + 30) {
          particles[i] = spawn(false);
          continue;
        }
        const twinkle = 0.65 + 0.35 * Math.sin(ts * 0.0018 + p.phase);
        const a = p.alpha * twinkle;
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3.4);
        grad.addColorStop(0, `rgba(${p.color}, ${a})`);
        grad.addColorStop(0.5, `rgba(${p.color}, ${a * 0.3})`);
        grad.addColorStop(1, `rgba(${p.color}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* 2. Interactive "Try a Quick Preview" Mini LED Wall Switcher */
  const demoTabs = Array.from(document.querySelectorAll('[data-demo-scene]'));
  const demoScenes = Array.from(document.querySelectorAll('[data-mini-scene]'));
  const demoCaption = document.getElementById('demo-caption');
  const miniModeLabel = document.getElementById('mini-mode-label');

  const DEMO_INFO = {
    hero: {
      badge: 'HERO LOGO',
      caption: '<strong>1-Click Hero Screen:</strong> Press L anytime to return smoothly to the animated UNSTOPPABLE poster backdrop.',
    },
    lyrics: {
      badge: 'WORSHIP LYRICS',
      caption: '<strong>Paste & Go Worship Lyrics:</strong> Paste a whole song once and it auto-splits into crisp 2-line slides positioned above the singers.',
    },
    countdown: {
      badge: 'LIVE COUNTDOWN',
      caption: '<strong>Built-In Break Timers:</strong> Start a 5, 10, or 15 minute timer in one click, with live +1 / +5 min adjustments on the fly.',
    },
    slides: {
      badge: 'SPEAKER SLIDES',
      caption: '<strong>Speaker PDF & PowerPoint Slots:</strong> Drag and drop any speaker deck into its slot and advance smoothly with arrow keys or a clicker.',
    },
    media: {
      badge: 'VIDEOS & MEDIA',
      caption: '<strong>Smooth HD Video Player:</strong> Play videos up to 1 GB completely offline with audio, -10s/+10s skip, and a 2-second smooth fade-out.',
    },
  };

  function activateDemo(sceneKey) {
    demoTabs.forEach((btn) => {
      const on = btn.dataset.demoScene === sceneKey;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
    demoScenes.forEach((el) => {
      el.classList.toggle('is-active', el.dataset.miniScene === sceneKey);
    });
    const info = DEMO_INFO[sceneKey];
    if (info) {
      if (miniModeLabel) miniModeLabel.textContent = info.badge;
      if (demoCaption) demoCaption.innerHTML = info.caption;
    }
  }

  demoTabs.forEach((btn) => {
    btn.addEventListener('click', () => activateDemo(btn.dataset.demoScene));
  });

  // Live ticking mini countdown inside the Countdown preview scene
  const miniCdDigits = document.getElementById('mini-cd-digits');
  const miniCdFill = document.getElementById('mini-cd-fill');
  let demoRemaining = 299;
  if (miniCdDigits) {
    setInterval(() => {
      demoRemaining = demoRemaining > 1 ? demoRemaining - 1 : 300;
      const m = String(Math.floor(demoRemaining / 60)).padStart(2, '0');
      const s = String(demoRemaining % 60).padStart(2, '0');
      miniCdDigits.textContent = `${m}:${s}`;
      if (miniCdFill) {
        miniCdFill.style.width = `${Math.round((demoRemaining / 300) * 100)}%`;
      }
    }, 1000);
  }

  /* 3. Interactive Cursor Spotlight on Capability Cards */
  document.querySelectorAll('.feat-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(e.clientX - rect.left)}px`);
      card.style.setProperty('--my', `${Math.round(e.clientY - rect.top)}px`);
    });
  });

  /* 4. Subtle 3D Tilt on the Floating App Logo */
  const logoOrbit = document.getElementById('logo-orbit');
  if (logoOrbit && !prefersReduced) {
    logoOrbit.addEventListener('pointermove', (e) => {
      const rect = logoOrbit.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      logoOrbit.style.transform = `perspective(520px) rotateY(${(nx * 14).toFixed(1)}deg) rotateX(${(-ny * 14).toFixed(1)}deg) scale(1.03)`;
    });
    logoOrbit.addEventListener('pointerleave', () => {
      logoOrbit.style.transform = '';
    });
  }

  /* 5. Tactile Download Confirmation Feedback */
  const dlBtn = document.getElementById('btn-download-exe');
  const dlToast = document.getElementById('dl-toast');
  const step1 = document.getElementById('step-card-1');
  if (dlBtn && dlToast) {
    dlBtn.addEventListener('click', () => {
      dlToast.hidden = false;
      if (step1) step1.classList.add('is-highlighted');
    });
  }

  /* 6. Smooth Scroll-Reveal Sections */
  const revealEls = Array.from(document.querySelectorAll('.reveal'));
  if ('IntersectionObserver' in window && !prefersReduced) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-visible'));
  }
})();
