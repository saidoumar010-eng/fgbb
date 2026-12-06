/* =========================================================================
   FGBB — motion.js. Pilote la couche de mouvement définie dans motion.css.

   Trois rôles, et rien d'autre :
     1. relief de l'en-tête dès que la page défile ;
     2. apparition du contenu injecté dans la vue (#view) — cascade courte,
        et report au défilement pour ce qui est sous la ligne de flottaison ;
     3. interrupteur « silencieux » pour les rafraîchissements automatiques
        (scores en direct), qui ne doivent jamais rejouer d'animation.

   Aucune dépendance. Sans effet si l'utilisateur demande moins de mouvement.
   ========================================================================= */
(function () {
  'use strict';

  var root = document.documentElement;
  var reduced = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  /* ------------------------------------------- 1. relief de l'en-tête */
  var ticking = false;
  function syncScrolled() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () {
      root.classList.toggle('is-scrolled', window.scrollY > 8);
      ticking = false;
    });
  }
  window.addEventListener('scroll', syncScrolled, { passive: true });
  syncScrolled();

  /* --------------------------------------- 2. apparition du contenu */
  // Le pas de cascade vient de --mo-step : une seule source, dans motion.css.
  var STEP = parseFloat(getComputedStyle(root).getPropertyValue('--mo-step')) || 28;
  var MAX_STEPS = 10; // au-delà, plus de décalage : une liste reste lisible
  var LOADERS = '.skeleton, .loading, .error-banner';

  var view = document.getElementById('view');
  var quietUntil = 0;
  var lastHash = null;
  var holding = [];

  // Observateur de défilement : joue l'entrée des blocs restés hors écran.
  var io = 'IntersectionObserver' in window
    ? new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          io.unobserve(e.target);
          play(e.target, 'mo-in', 0);
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -6% 0px' })
    : null;

  function play(el, cls, delay) {
    el.classList.remove('mo-hold');
    if (delay) el.style.setProperty('--mo-delay', delay + 'ms');
    el.classList.add(cls);
    var done = function () {
      el.classList.remove(cls);
      el.style.removeProperty('--mo-delay');
    };
    el.addEventListener('animationend', done, { once: true });
    // Filet : si l'animation ne démarre pas (onglet en arrière-plan…),
    // l'élément ne doit pas rester figé à l'état initial.
    setTimeout(done, 1200 + (delay || 0));
  }

  function hold(el) {
    el.classList.add('mo-hold');
    holding.push(el);
    io.observe(el);
  }

  // Un squelette remplacé par du vrai contenu : c'est une arrivée, pas un
  // simple échange — elle mérite la même entrée qu'un changement de page.
  function replacedLoader(records) {
    for (var i = 0; i < records.length; i++) {
      var rm = records[i].removedNodes;
      for (var j = 0; j < rm.length; j++) {
        if (rm[j].nodeType === 1 && rm[j].matches && rm[j].matches(LOADERS)) return true;
      }
    }
    return false;
  }

  // Les nœuds ajoutés, débarrassés de ceux contenus dans un autre nœud ajouté.
  function topLevelAdded(records) {
    var added = [];
    var i, j, r, n;
    for (i = 0; i < records.length; i++) {
      r = records[i];
      if (r.type !== 'childList') continue;
      for (j = 0; j < r.addedNodes.length; j++) {
        n = r.addedNodes[j];
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'SCRIPT' || n.tagName === 'STYLE' || n.tagName === 'TEMPLATE') continue;
        added.push(n);
      }
    }
    if (!added.length) return added;
    var set = new Set(added);
    return added.filter(function (el) {
      if (el.closest('[data-no-motion]')) return false;
      for (var p = el.parentNode; p; p = p.parentNode) if (set.has(p)) return false;
      return true;
    });
  }

  // Un conteneur unique (ex. <div class="home">) : la cascade porte sur
  // ses enfants, pas sur lui, sinon la page entière bouge d'un bloc.
  function cascadeTargets(group) {
    if (group.length !== 1) return group;
    var kids = group[0].children;
    if (kids.length < 2 || kids.length > 24) return group;
    return Array.prototype.slice.call(kids);
  }

  function animate(records) {
    if (reduced.matches || Date.now() < quietUntil) return;

    var added = topLevelAdded(records);
    if (!added.length) return;

    // Un écran de chargement n'inaugure pas une page : il s'efface seul.
    var onlyLoaders = added.every(function (el) { return el.matches(LOADERS); });
    if (onlyLoaders) return;

    var hash = location.hash || '#';
    var fresh = hash !== lastHash;
    lastHash = hash;
    var rise = fresh || replacedLoader(records);
    var cls = rise ? 'mo-in' : 'mo-in-soft';
    var step = rise ? STEP : Math.round(STEP / 2);

    // Regroupement par parent : une cascade par liste, pas une par page.
    var groups = new Map();
    added.forEach(function (el) {
      var k = el.parentNode;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(el);
    });

    var fold = window.innerHeight * 0.98;
    groups.forEach(function (group) {
      var targets = cascadeTargets(group);
      var shown = 0;
      targets.forEach(function (el) {
        if (el.matches(LOADERS)) return;
        var box = el.getBoundingClientRect();
        // Sous la ligne de flottaison : on attend que l'œil y arrive.
        if (io && rise && box.height > 0 && box.top > fold) { hold(el); return; }
        play(el, cls, Math.min(shown++, MAX_STEPS) * step);
      });
    });
  }

  if (view && 'MutationObserver' in window) {
    new MutationObserver(animate).observe(view, { childList: true, subtree: true });
    // Un changement de route remet la cascade à zéro et libère l'attente.
    window.addEventListener('hashchange', function () {
      holding.forEach(function (el) { el.classList.remove('mo-hold'); if (io) io.unobserve(el); });
      holding = [];
    });
  }

  /* ------------------------------------------- 3. mode « silencieux » */
  // Appelé par app.js avant un rafraîchissement automatique : le contenu
  // se met à jour sans rejouer d'animation d'entrée.
  window.FGBBMotion = {
    quiet: function (ms) { quietUntil = Date.now() + (ms || 6000); },
    resume: function () { quietUntil = 0; },
  };
})();
