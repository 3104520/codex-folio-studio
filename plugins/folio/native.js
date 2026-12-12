(() => {
  if (location.origin !== 'app://-' || location.pathname !== '/index.html') return;
  if (!document.head || !document.body) return;
  if (window.folioDispose) window.folioDispose();

  const VERSION = '2.1';
  const STORAGE_KEY = 'folio.studio.prefs.v2';
  const DEFAULT_PREFS = {
    palette: 'claude',
    fontStyle: 'sans',
    glass: true,
    steps: 'card',
    width: 'standard',
    caret: true,
    mascot: true,
    mascotPos: 'avoid',
    homeRipple: true,
    pinned: false,
    paused: false,
  };

  const PALETTES = [
    { id: 'claude', label: '暖白', bg: '#ffffff', ring: '#d97757' },
    { id: 'claude-warm', label: '暖纸', bg: '#faf9f5', ring: '#d97757' },
    { id: 'claude-dark', label: '炭黑', bg: '#191919', ring: '#d97757' },
    { id: 'obsidian-dark', label: '黑曜石', bg: '#13161d', ring: '#4d6bfe' },
    { id: 'host', label: '宿主', bg: 'linear-gradient(135deg,#fff 50%,#1f1f1f 50%)', ring: '#91888b' },
  ];

  const PRESETS = [
    {
      title: '整理会话交接',
      tag: 'handoff',
      desc: '按已完成、待验证、文件路径与下一步生成交接摘要',
      text: '请按「已完成」「待验证」「关键文件路径」和「下一步计划」整理当前会话交接，保持精炼准确。',
    },
    {
      title: '精简上下文压缩',
      tag: 'clean',
      desc: '提炼核心结论、约束条件与未决问题，去除过程噪音',
      text: '请用简洁要点总结到目前为止已确认的需求、核心设计决策、代码改动与待处理项，忽略中间试错过程。',
    },
    {
      title: '承接进度继续推进',
      tag: 'continue',
      desc: '直接从当前检查点推进下一步并在验证后汇报',
      text: '请承接当前进度直接执行下一步，完成后给出实际验证结果与涉及文件清单。',
    },
    {
      title: '改动自查与回归审查',
      tag: 'review',
      desc: '检查边界条件、样式冲突、性能隐患与可逆性',
      text: '请对本轮全部改动做一次严格自查：重点核对边界条件、潜在回归风险、UI/DOM 兼容性与清理恢复逻辑。',
    },
    {
      title: '一屏变更清单',
      tag: 'summary',
      desc: '输出修改文件列表、核心效果与恢复方式',
      text: '请用一屏总结本会话的所有改动：列出修改的文件路径、主要变化点、验证状态以及回退方式。',
    },
  ];

  const mascotCore = window.__agCsMascotCore || null;
  const crabAssets = window.__agCsCrabAssets || null;
  const motionReduced = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  function loadPrefs() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return {
        palette: PALETTES.some((p) => p.id === raw.palette) ? raw.palette : DEFAULT_PREFS.palette,
        fontStyle: ['sans', 'serif', 'host'].includes(raw.fontStyle) ? raw.fontStyle : DEFAULT_PREFS.fontStyle,
        glass: typeof raw.glass === 'boolean' ? raw.glass : DEFAULT_PREFS.glass,
        steps: ['card', 'guide', 'off'].includes(raw.steps) ? raw.steps : DEFAULT_PREFS.steps,
        width: ['focus', 'standard', 'wide'].includes(raw.width) ? raw.width : DEFAULT_PREFS.width,
        caret: typeof raw.caret === 'boolean' ? raw.caret : DEFAULT_PREFS.caret,
        mascot: typeof raw.mascot === 'boolean' ? raw.mascot : DEFAULT_PREFS.mascot,
        mascotPos: ['avoid', 'right', 'left'].includes(raw.mascotPos) ? raw.mascotPos : DEFAULT_PREFS.mascotPos,
        homeRipple: typeof raw.homeRipple === 'boolean' ? raw.homeRipple : DEFAULT_PREFS.homeRipple,
        pinned: typeof raw.pinned === 'boolean' ? raw.pinned : DEFAULT_PREFS.pinned,
        paused: typeof raw.paused === 'boolean' ? raw.paused : DEFAULT_PREFS.paused,
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {}
  }

  const prefs = loadPrefs();
  const rootEl = document.documentElement;

  const style = document.createElement('style');
  style.id = 'folio-studio-style';
  style.textContent = FOLIO_STYLESHEET;
  document.head.append(style);

  let frame = null;
  let sidebar = null;
  let dock = null;
  let drawer = null;
  let toastEl = null;
  let toastTimer = 0;
  let refreshTimer = 0;
  let activeTab = 'chat';
  let drawerOpen = prefs.pinned;
  let lastRenderKey = '';
  let destroyed = false;
  let crabTypingUntil = 0;
  let crabTypingTimer = 0;
  const crabState = {
    root: null,
    sprite: null,
    strip: null,
    anchor: null,
    wasRunning: false,
    stage: mascotCore ? mascotCore.freshStage(Date.now()) : null,
  };

  function applyRootAttrs() {
    if (prefs.paused) {
      rootEl.removeAttribute('data-folio-active');
      rootEl.removeAttribute('data-folio-drawer-pinned');
    } else {
      rootEl.setAttribute('data-folio-active', '1');
      rootEl.setAttribute('data-folio-palette', prefs.palette);
      rootEl.setAttribute('data-folio-font', prefs.fontStyle || 'sans');
      rootEl.setAttribute('data-folio-glass', prefs.glass ? 'on' : 'off');
      rootEl.setAttribute('data-folio-steps', prefs.steps);
      rootEl.setAttribute('data-folio-width', prefs.width);
      rootEl.setAttribute('data-folio-caret', prefs.caret ? 'on' : 'off');
      rootEl.setAttribute('data-folio-mascot', prefs.mascot ? 'on' : 'off');
      rootEl.setAttribute('data-folio-mascot-pos', prefs.mascotPos || 'avoid');
      if (drawerOpen && prefs.pinned) rootEl.setAttribute('data-folio-drawer-pinned', '1');
      else rootEl.removeAttribute('data-folio-drawer-pinned');
    }
  }

  function showToast(msg) {
    if (!toastEl || !toastEl.isConnected) {
      toastEl = document.createElement('div');
      toastEl.className = 'folio-toast';
      document.body.append(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.setAttribute('data-show', '1');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl?.removeAttribute('data-show');
    }, 2200);
  }

  function isVisible(el, minW = 20, minH = 20) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width >= minW && r.height >= minH;
  }

  // Always pick the currently visible conversation/home host (fixes hidden cached tab bug).
  function findActiveHost() {
    const candidates = [...document.querySelectorAll('[data-includes-composer]')].filter((el) =>
      isVisible(el, 120, 120)
    );
    if (candidates.length) {
      const withTimeline = candidates.filter((el) => el.querySelector('[data-app-action-timeline-scroll]'));
      const pool = withTimeline.length ? withTimeline : candidates;
      return pool[pool.length - 1];
    }
    const mains = [...document.querySelectorAll('[data-app-shell-main-surface], [data-app-shell-workspace]')].filter((el) =>
      isVisible(el, 200, 200)
    );
    return mains.length ? mains[mains.length - 1] : null;
  }

  function findActiveTitlebar() {
    const bars = [...document.querySelectorAll('[data-app-shell-titlebar]')].filter((el) =>
      isVisible(el, 100, 20)
    );
    return bars.length ? bars[bars.length - 1] : null;
  }

  function findDockMount(titlebar) {
    if (!titlebar) return null;
    const summaryBtn = [...titlebar.querySelectorAll('[data-thread-summary-panel-toggle]')].find((b) =>
      isVisible(b, 12, 12)
    );
    if (summaryBtn?.parentElement) {
      return { parent: summaryBtn.parentElement, before: summaryBtn.nextSibling };
    }
    const layoutBtn = [...titlebar.querySelectorAll('[data-app-shell-workspace-layout-toggle="main"]')].find((b) =>
      isVisible(b, 12, 12)
    );
    if (layoutBtn) {
      const group = layoutBtn.closest('[data-control-group]') || layoutBtn;
      if (group.parentElement) {
        return { parent: group.parentElement, before: group };
      }
    }
    const endSlot = titlebar.querySelector('[data-app-shell-header-slot="end"]');
    if (endSlot) {
      const btn = [...endSlot.querySelectorAll('button')].find((b) => isVisible(b, 12, 12));
      if (btn?.parentElement) {
        return { parent: btn.parentElement, before: btn };
      }
    }
    return null;
  }

  function findActiveEditor(host) {
    const scope = host || document;
    const editors = [...scope.querySelectorAll('[data-codex-composer][contenteditable="true"]')].filter((el) =>
      isVisible(el, 40, 16)
    );
    return editors.length ? editors[editors.length - 1] : null;
  }

  // ── Sidebar Alignment (keeps surface backing & titlebar flush with sidebar) ──
  const alignShell = () => {
    if (sidebar && frame && !prefs.paused) {
      const w = sidebar.getBoundingClientRect().width;
      if (w > 40) frame.style.setProperty('--folio-sidebar-width', w + 'px');
    } else if (frame) {
      frame.style.removeProperty('--folio-sidebar-width');
    }
    if (caretEl?.getAttribute('data-visible') === '1') {
      scheduleCaret(false, true);
    }
  };
  const sidebarSize = new ResizeObserver(alignShell);

  // ── Authentic 19-State Claude Code Clawd Sprite Player ────────────────────
  function playCrabAnimation(strip, key, mode) {
    if (!crabState.stage || !crabAssets || !mascotCore) return;
    if (crabState.stage.animation) {
      crabState.stage.animation.cancel();
      crabState.stage.animation = null;
    }
    const sheet = crabAssets.CRAB_SHEETS[key];
    if (!sheet) return;
    if (motionReduced() && !crabState.stage.reaction) {
      strip.style.transform = mascotCore.frameOffset(sheet, sheet.still, crabAssets.CRAB_GUTTER);
      return;
    }
    strip.style.transform = '';
    const keyframes = [];
    const duration = sheet.frames * crabAssets.CRAB_FRAME_MS;
    for (let f = 0; f < sheet.frames; f++) {
      keyframes.push({
        offset: f / sheet.frames,
        transform: mascotCore.frameOffset(sheet, f, crabAssets.CRAB_GUTTER),
        easing: 'steps(1)',
      });
    }
    keyframes.push({
      offset: 1,
      transform: mascotCore.frameOffset(sheet, mode === 'loop' ? 0 : sheet.frames - 1, crabAssets.CRAB_GUTTER),
    });
    const anim = strip.animate(keyframes, {
      duration,
      iterations: mode === 'loop' ? Infinity : 1,
      fill: 'forwards',
    });
    if (document.hidden && mode === 'loop' && typeof anim.pause === 'function') {
      try { anim.pause(); } catch {}
    }
    crabState.stage.animation = anim;
    if (mode === 'once') {
      anim.finished.then(
        () => {
          if (crabState.stage.animation !== anim || !crabState.stage.current || crabState.stage.current.key !== key || crabState.stage.current.done) return;
          crabState.stage.current.done = true;
          mascotCore.finishStage(crabState.stage, key, Date.now(), Math.random);
          stepCrab();
        },
        () => {}
      );
    }
  }

  function showCrabSheet(next, now) {
    if (!crabAssets || !mascotCore || !crabState.root || !crabState.strip) return;
    const sheet = crabAssets.CRAB_SHEETS[next.key];
    const urls = crabAssets.CRAB_SHEET_URLS[next.key];
    if (!sheet || !urls) return;
    const [cw, ch] = mascotCore.cellSize(sheet, crabAssets.CRAB_GUTTER);
    crabState.stage.current = { key: next.key, mode: next.mode, priority: next.priority, start: now };
    if (crabState.stage.reaction && crabState.stage.reaction.key === next.key) {
      crabState.stage.reaction.fresh = false;
    }
    const st = crabState.root.style;
    st.setProperty('--folio-mascot-sheet', `url("${urls.body}")`);
    st.setProperty('--folio-crab-ink', `url("${urls.ink}")`);
    st.setProperty('--folio-mascot-x', String(sheet.box[0]));
    st.setProperty('--folio-mascot-y', String(sheet.box[1]));
    st.setProperty('--folio-mascot-w', String(sheet.box[2]));
    st.setProperty('--folio-mascot-h', String(sheet.box[3]));
    st.setProperty('--folio-mascot-cell-w', String(cw));
    st.setProperty('--folio-mascot-columns', '8');
    st.setProperty('--folio-mascot-strip-h', String(ch * Math.ceil(sheet.frames / 8)));
    crabState.root.setAttribute('data-animation', next.key);
    playCrabAnimation(crabState.strip, next.key, next.mode);
    if (!crabState.root.hasAttribute('data-ready')) crabState.root.setAttribute('data-ready', '');
  }

  function stepCrab() {
    if (destroyed || !mascotCore || !crabAssets || !crabState.root || !crabState.strip || !crabState.stage) return;
    const now = Date.now();
    if (
      crabState.stage.current &&
      crabState.stage.current.mode === 'once' &&
      !crabState.stage.current.done &&
      now - crabState.stage.current.start >= (crabAssets.CRAB_SHEETS[crabState.stage.current.key]?.frames || 1) * crabAssets.CRAB_FRAME_MS
    ) {
      crabState.stage.current.done = true;
      mascotCore.finishStage(crabState.stage, crabState.stage.current.key, now, Math.random);
    }
    const next = mascotCore.decideStage(crabState.stage, now, crabState.stage.level, {
      extras: mascotCore.CRAB_EXTRAS,
      extrasAllowed: !motionReduced() && !document.hidden,
      random: Math.random,
    });
    const switching =
      !crabState.stage.current ||
      next.key !== crabState.stage.current.key ||
      (crabState.stage.reaction && crabState.stage.reaction.fresh);
    const settled = mascotCore.switchSettles(crabState.stage, next, now);
    if (switching && settled) showCrabSheet(next, now);
    if (crabState.stage.timer) clearTimeout(crabState.stage.timer);
    crabState.stage.timer = null;
    const at = mascotCore.nextDecisionAt(
      crabState.stage,
      now,
      switching && !settled,
      (k) => (crabAssets.CRAB_SHEETS[k]?.frames || 1) * crabAssets.CRAB_FRAME_MS
    );
    if (at !== Infinity) {
      crabState.stage.timer = setTimeout(() => {
        if (crabState.stage) crabState.stage.timer = null;
        stepCrab();
      }, Math.max(0, at - now));
    }
  }

  function buildCrabNode() {
    const root = document.createElement('span');
    root.className = 'folio-crab';
    root.setAttribute('aria-hidden', 'true');
    const sprite = document.createElement('span');
    sprite.className = 'folio-crab-sprite';
    const strip = document.createElement('span');
    strip.className = 'folio-crab-strip';
    sprite.appendChild(strip);
    root.appendChild(sprite);

    const hit = document.createElement('span');
    hit.className = 'folio-crab-hit';
    hit.title = 'Clawd · 戳一戳 / 拖拽 / 连续点 4 下挠痒痒';
    hit.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !crabState.stage) return;
      crabState.stage.quietSince = Date.now();
      crabState.stage.press = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, lifted: false };
      try { hit.setPointerCapture(ev.pointerId); } catch {}
    });
    hit.addEventListener('pointermove', (ev) => {
      const p = crabState.stage?.press;
      if (!p || ev.pointerId !== p.id) return;
      if (typeof ev.buttons === 'number' && (ev.buttons & 1) === 0) {
        endPress(ev, false);
        return;
      }
      if (p.lifted || Math.hypot(ev.clientX - p.x, ev.clientY - p.y) < 4) return;
      p.lifted = true;
      crabState.stage.clicks = [];
      crabState.stage.reaction = { key: 'drag', mode: 'loop', fresh: true };
      stepCrab();
    });
    const endPress = (ev, allowPoke) => {
      const p = crabState.stage?.press;
      if (!p || ev.pointerId !== p.id) return;
      const lifted = p.lifted;
      crabState.stage.press = null;
      try { hit.releasePointerCapture?.(ev.pointerId); } catch {}
      if (lifted) {
        crabState.stage.reaction = null;
        stepCrab();
        return;
      }
      if (!allowPoke) return;
      const now = Date.now();
      if (crabState.stage.clicks.length > 0 && now - crabState.stage.clicks[crabState.stage.clicks.length - 1] > 450) {
        crabState.stage.clicks = [];
      }
      crabState.stage.clicks.push(now);
      if (crabState.stage.clicks.length >= 4) {
        crabState.stage.clicks = [];
        crabState.stage.reaction = { key: 'tickle', mode: 'once', fresh: true };
        stepCrab();
        return;
      }
      const box = hit.getBoundingClientRect();
      const key = ev.clientX - box.left < box.width / 2 ? 'poke-left' : 'poke-right';
      crabState.stage.reaction = { key, mode: 'once', fresh: true };
      stepCrab();
    };
    hit.addEventListener('pointerup', (ev) => endPress(ev, true));
    hit.addEventListener('pointercancel', (ev) => endPress(ev, false));
    hit.addEventListener('lostpointercapture', (ev) => endPress(ev, false));
    hit.addEventListener('click', (ev) => ev.stopPropagation());
    root.appendChild(hit);
    return { root, sprite, strip };
  }

  function unmountCrab() {
    if (crabState.stage?.timer) clearTimeout(crabState.stage.timer);
    if (crabState.stage?.animation) crabState.stage.animation.cancel();
    crabState.root?.remove();
    crabState.root = null;
    crabState.sprite = null;
    crabState.strip = null;
    crabState.anchor = null;
    crabState.wasRunning = false;
    if (mascotCore) crabState.stage = mascotCore.freshStage(Date.now());
  }

  function detectCodexRunning(host) {
    const scope = host || document;
    const stopBtn = [...scope.querySelectorAll('button')].find((b) => {
      if (!isVisible(b, 16, 16)) return false;
      const label = (b.getAttribute('aria-label') || b.title || '').trim();
      return /^(停止|停止生成|Stop|Cancel)/i.test(label);
    });
    return Boolean(stopBtn);
  }

  function syncCrabMood(host) {
    if (!mascotCore || !crabAssets || !crabState.root || !crabState.stage) return;
    const now = Date.now();
    const isRunning = detectCodexRunning(host);
    const isUserTyping = now < crabTypingUntil;
    if (crabState.wasRunning && !isRunning) {
      mascotCore.takeMoment(crabState.stage, 'attention', now);
    }
    crabState.wasRunning = isRunning;
    crabState.stage.level = mascotCore.levelFromActiveInfo({
      isThinking: isRunning,
      isRunning: isRunning || isUserTyping,
      hasError: false,
    });
    stepCrab();
  }

  function onCrabVisibility() {
    const anim = crabState.stage?.animation;
    if (!anim) return;
    try {
      if (document.hidden) anim.pause?.();
      else anim.play?.();
    } catch {}
  }

  // ── Composer Card Tagging & Pixel Crab Mascot ─────────────────────────────
  function syncComposerAndCrab(host) {
    if (prefs.paused) {
      unmountCrab();
      return;
    }

    const roots = [...document.querySelectorAll('[data-codex-composer-root]')];
    let activeAnchor = null;

    for (const root of roots) {
      const body = root.querySelector('[data-composer-body]');
      const card = body?.parentElement;
      if (card && card.getAttribute('data-folio-composer-card') !== '1') {
        card.setAttribute('data-folio-composer-card', '1');
      }
      const anchor = card?.parentElement;
      if (anchor && anchor.getAttribute('data-folio-composer-anchor') !== '1') {
        anchor.setAttribute('data-folio-composer-anchor', '1');
      }
      if (anchor && isVisible(card, 120, 40) && (!host || host.contains(anchor))) {
        activeAnchor = anchor;
      }
    }

    if (!activeAnchor || !prefs.mascot || !mascotCore || !crabAssets) {
      unmountCrab();
      return;
    }

    if (!crabState.root || crabState.root.parentElement !== activeAnchor) {
      unmountCrab();
      const built = buildCrabNode();
      crabState.root = built.root;
      crabState.sprite = built.sprite;
      crabState.strip = built.strip;
      crabState.anchor = activeAnchor;
      activeAnchor.append(built.root);
    }

    const popupOpen = [...document.querySelectorAll('[role="listbox"], [data-native-menu-surface]')].some(
      (el) => isVisible(el, 40, 20) && !el.closest('[data-app-shell-left-panel-appearance]')
    );
    if (popupOpen) crabState.root.setAttribute('data-tucked', '1');
    else crabState.root.removeAttribute('data-tucked');

    syncCrabMood(host);
  }

  // ── Execution Step Visual Tagging (Zero React DOM mutation) ───────────────
  function syncStepTags(host) {
    if (!host || prefs.paused) return;
    const sections = host.querySelectorAll('[data-turn-activity-window] [data-history-section], [data-history-section]');
    for (const sec of sections) {
      const keys = [...sec.children].filter((c) => c.hasAttribute('data-transcript-key'));
      if (!keys.length) continue;
      const hasActivity = keys.some((k) => {
        const keyVal = k.getAttribute('data-transcript-key') || '';
        return keyVal.startsWith('activity-') || String(k.className || '').includes('activityRow');
      });
      if (hasActivity) {
        if (sec.getAttribute('data-folio-step-group') !== '1') {
          sec.setAttribute('data-folio-step-group', '1');
        }
        for (const row of keys) {
          const kv = row.getAttribute('data-transcript-key') || '';
          const cls = String(row.className || '');
          const txt = (row.innerText || '').trim().slice(0, 40);
          if (kv.includes('command') || cls.includes('commandRow') || /^(运行了命令|Ran command)/i.test(txt)) {
            row.setAttribute('data-folio-step-icon', 'cmd');
          } else if (kv.includes('diff') || /^(已编辑|编辑了|Edited)/i.test(txt)) {
            row.setAttribute('data-folio-step-icon', 'edit');
          }
        }
      }
    }
  }

  // ── Home Empty View Polish & Interactive Subtle ASCII Ripple ──────────────
  let rippleHost = null;
  let rippleCanvas = null;
  let rippleRaf = 0;
  let rippleActive = false;
  let rippleMouse = { x: -999, y: -999, active: false };
  let rippleWaves = [];

  function stopRipple() {
    rippleActive = false;
    if (rippleRaf) {
      cancelAnimationFrame(rippleRaf);
      rippleRaf = 0;
    }
    rippleHost?.parentElement?.removeAttribute('data-folio-home-surface');
    rippleHost?.remove();
    rippleHost = null;
    rippleCanvas = null;
    rippleWaves = [];
  }

  function startRipple(surface) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (rippleHost && rippleHost.parentElement === surface && rippleActive) return;
    stopRipple();

    surface.setAttribute('data-folio-home-surface', '1');
    rippleHost = document.createElement('div');
    rippleHost.className = 'folio-ripple-host';
    rippleCanvas = document.createElement('canvas');
    rippleCanvas.className = 'folio-ripple-canvas';
    rippleHost.append(rippleCanvas);
    surface.prepend(rippleHost);

    const ctx = rippleCanvas.getContext('2d');
    if (!ctx) return;

    const glyphs = ['·', '∙', '∘', '+'];
    const cell = 28;
    rippleActive = true;

    const resize = () => {
      if (!rippleCanvas || !rippleHost) return;
      const r = rippleHost.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      rippleCanvas.width = Math.max(1, Math.floor(r.width * dpr));
      rippleCanvas.height = Math.max(1, Math.floor(r.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let lastFrame = 0;
    const draw = (now) => {
      if (!rippleActive || !rippleHost?.isConnected) {
        stopRipple();
        return;
      }
      rippleRaf = requestAnimationFrame(draw);
      if (now - lastFrame < 42) return; // ~24fps ultra-lightweight
      lastFrame = now;

      const r = rippleHost.getBoundingClientRect();
      const w = r.width;
      const h = r.height;
      if (w < 60 || h < 60) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (Math.abs(rippleCanvas.width - Math.floor(w * dpr)) > 2 || Math.abs(rippleCanvas.height - Math.floor(h * dpr)) > 2) {
        resize();
      }

      ctx.clearRect(0, 0, w, h);
      const cs = getComputedStyle(rootEl);
      const baseColor = cs.getPropertyValue('--folio-ripple-ink').trim() || '#91888b';
      const waveColor = cs.getPropertyValue('--folio-ripple-wave').trim() || '#d97757';
      const t = now * 0.0012;

      // Prune finished click/move waves
      rippleWaves = rippleWaves.filter((wv) => now - wv.born < 1800);

      ctx.font = '11px "Anthropic Mono Desktop", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const cols = Math.ceil(w / cell);
      const rows = Math.ceil(h / cell);
      for (let row = 0; row < rows; row++) {
        const y = row * cell + cell * 0.5;
        for (let col = 0; col < cols; col++) {
          const x = col * cell + cell * 0.5;
          let energy = 0;
          if (rippleMouse.active) {
            const dx = x - rippleMouse.x;
            const dy = y - rippleMouse.y;
            const d = Math.hypot(dx, dy);
            if (d < 150) energy += (1 - d / 150) * 0.72;
          }
          for (const wv of rippleWaves) {
            const age = (now - wv.born) / 1000;
            const radius = age * 210;
            const dist = Math.abs(Math.hypot(x - wv.x, y - wv.y) - radius);
            if (dist < 42) {
              energy += (1 - dist / 42) * Math.max(0, 1 - age / 1.8) * 0.9;
            }
          }
          const ambient = (Math.sin(col * 0.42 + t) * Math.cos(row * 0.42 - t * 0.7) + 1) * 0.5;
          const alpha = Math.min(0.68, 0.065 + ambient * 0.055 + energy * 0.42);
          ctx.fillStyle = energy > 0.22 ? waveColor : baseColor;
          ctx.globalAlpha = alpha;
          const gIdx = energy > 0.55 ? 3 : energy > 0.25 ? 2 : energy > 0.1 ? 1 : 0;
          ctx.fillText(glyphs[gIdx], x, y);
        }
      }
      ctx.globalAlpha = 1;
    };
    rippleRaf = requestAnimationFrame(draw);
  }

  function onHomePointerMove(e) {
    if (!rippleActive || !rippleHost) return;
    const r = rippleHost.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      rippleMouse = { x: e.clientX - r.left, y: e.clientY - r.top, active: true };
    } else {
      rippleMouse.active = false;
    }
  }

  function onHomePointerDown(e) {
    if (!rippleActive || !rippleHost) return;
    const r = rippleHost.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
      rippleWaves.push({ x: e.clientX - r.left, y: e.clientY - r.top, born: performance.now() });
      if (rippleWaves.length > 5) rippleWaves.shift();
    }
  }

  function syncHomeSurface(host) {
    if (!host || prefs.paused) {
      stopRipple();
      return;
    }
    const isThread =
      host.querySelectorAll('[data-user-message-bubble]').length > 0 ||
      host.querySelectorAll('[data-local-conversation-final-assistant]').length > 0;
    const hasEditor = Boolean(findActiveEditor(host));

    if (!isThread && hasEditor) {
      // Tag centered home greeting heading & logo mark cleanly
      const candidates = [...host.querySelectorAll('h1, h2, h3, [role="heading"], div, span, p')].filter((el) => {
        if (!isVisible(el, 40, 20)) return false;
        const txt = (el.innerText || '').trim();
        return (
          el.children.length <= 3 &&
          txt.length >= 4 &&
          txt.length <= 40 &&
          /我们应该|做些什么|What.*build|Let's build/i.test(txt) &&
          parseFloat(getComputedStyle(el).fontSize) >= 20
        );
      });
      if (candidates.length) {
        const heading = candidates[candidates.length - 1];
        heading.setAttribute('data-folio-home-heading', '1');
        const wrap = heading.parentElement;
        const prevSvg =
          heading.previousElementSibling?.querySelector?.('svg') ||
          wrap?.previousElementSibling?.querySelector?.('svg') ||
          wrap?.querySelector?.('svg');
        if (prevSvg) prevSvg.setAttribute('data-folio-home-mark', '1');
      }
      if (prefs.homeRipple) startRipple(host);
      else stopRipple();
    } else {
      stopRipple();
    }
  }

  // ── Smooth Gliding Terracotta Typing Caret (Leak-Proof & Resize/IME-Safe) ─
  let caretEl = null;
  let caretRaf = 0;
  let caretTypeTimer = 0;
  let isComposing = false;
  let currentCaretEditor = null;

  function ensureCaretEl() {
    if (!caretEl || !caretEl.isConnected) {
      caretEl = document.createElement('div');
      caretEl.className = 'folio-smooth-caret';
      document.body.append(caretEl);
    }
    return caretEl;
  }

  function clearActiveCaretAttrs() {
    if (currentCaretEditor) {
      currentCaretEditor.removeAttribute('data-folio-caret-active');
    }
    document.querySelectorAll('[data-folio-caret-active]').forEach((n) => n.removeAttribute('data-folio-caret-active'));
  }

  function hideCaret() {
    if (caretEl) {
      caretEl.removeAttribute('data-visible');
      caretEl.removeAttribute('data-typing');
      caretEl.removeAttribute('data-snap');
    }
    clearActiveCaretAttrs();
  }

  const caretEditorResize = new ResizeObserver(() => {
    scheduleCaret(false, true);
  });

  function observeCaretEditor(ed) {
    if (currentCaretEditor === ed) return;
    caretEditorResize.disconnect();
    if (currentCaretEditor) {
      currentCaretEditor.removeAttribute('data-folio-caret-active');
    }
    currentCaretEditor = ed || null;
    if (ed) {
      caretEditorResize.observe(ed);
      const card = ed.closest('[data-folio-composer-card="1"]');
      if (card) caretEditorResize.observe(card);
    }
  }

  function measureCaretRect(range, ed, edRect) {
    const isUsable = (r) =>
      r &&
      Number.isFinite(r.left) &&
      Number.isFinite(r.top) &&
      r.height > 2 &&
      r.height < 64 &&
      (r.left > 0 || r.top > 0);

    // 1. Direct collapsed range client rects
    const rects = range.getClientRects?.();
    if (rects && rects.length) {
      for (let i = rects.length - 1; i >= 0; i--) {
        if (isUsable(rects[i])) {
          return { left: rects[i].left, top: rects[i].top, height: rects[i].height };
        }
      }
    }
    const br = range.getBoundingClientRect?.();
    if (isUsable(br) && br.width <= 4) {
      return { left: br.left, top: br.top, height: br.height };
    }

    // 2. Text node neighbor-char probe (fixes wrapped lines & ProseMirror boundary offsets)
    const sc = range.startContainer;
    const so = range.startOffset;
    if (sc && sc.nodeType === Node.TEXT_NODE) {
      const len = sc.nodeValue ? sc.nodeValue.length : 0;
      try {
        if (so > 0) {
          const probe = document.createRange();
          probe.setStart(sc, so - 1);
          probe.setEnd(sc, so);
          const prs = probe.getClientRects();
          const pr = prs.length ? prs[prs.length - 1] : probe.getBoundingClientRect();
          if (isUsable(pr)) {
            return { left: pr.right, top: pr.top, height: pr.height };
          }
        }
        if (so < len) {
          const probe = document.createRange();
          probe.setStart(sc, so);
          probe.setEnd(sc, so + 1);
          const prs = probe.getClientRects();
          const pr = prs.length ? prs[0] : probe.getBoundingClientRect();
          if (isUsable(pr)) {
            return { left: pr.left, top: pr.top, height: pr.height };
          }
        }
      } catch {}
    }

    // 3. Exact current block fallback (handles empty ProseMirror <p><br></p> on any line!)
    const startEl = sc && sc.nodeType === Node.ELEMENT_NODE ? sc : sc?.parentElement;
    let block = startEl?.closest?.('p, li, pre, h1, h2, h3, h4, blockquote, div') || ed;
    if (!ed.contains(block)) block = ed;
    // If cursor sits at child offset inside element, inspect child node directly
    if (sc && sc.nodeType === Node.ELEMENT_NODE && sc.childNodes?.length) {
      const child = sc.childNodes[Math.min(so, sc.childNodes.length - 1)];
      if (child && child.nodeType === Node.ELEMENT_NODE) {
        const cr = child.getBoundingClientRect();
        if (isUsable(cr)) {
          return { left: cr.left, top: cr.top, height: cr.height };
        }
      }
    }
    const brEl = block.querySelector?.('br');
    if (brEl) {
      const bRect = brEl.getBoundingClientRect();
      if (isUsable(bRect)) {
        return { left: bRect.left, top: bRect.top, height: bRect.height };
      }
    }
    const bpr = block.getBoundingClientRect();
    const cs = getComputedStyle(block);
    const fs = parseFloat(cs.fontSize) || 14;
    const h = Math.round(fs * 1.32);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padT = parseFloat(cs.paddingTop) || 0;
    if (bpr.height > 0 && bpr.width > 0) {
      return {
        left: bpr.left + padL,
        top: bpr.top + padT + Math.max(0, (Math.min(bpr.height, h * 1.6) - h) / 2),
        height: h,
      };
    }
    return null;
  }

  function updateSmoothCaret(isTyping = false, snap = false) {
    if (destroyed || document.hidden || !document.hasFocus() || prefs.paused || !prefs.caret || isComposing) {
      hideCaret();
      return;
    }
    const activeEl = document.activeElement;
    const ed = activeEl?.closest?.('[data-codex-composer][contenteditable="true"]');
    if (!ed || !ed.isConnected || !isVisible(ed, 40, 16)) {
      observeCaretEditor(null);
      hideCaret();
      return;
    }

    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) {
      hideCaret();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!ed.contains(range.startContainer)) {
      hideCaret();
      return;
    }

    const edRect = ed.getBoundingClientRect();
    if (edRect.width < 40 || edRect.height < 14) {
      hideCaret();
      return;
    }

    const rect = measureCaretRect(range, ed, edRect);
    if (
      !rect ||
      rect.height <= 2 ||
      rect.left < edRect.left - 3 ||
      rect.left > edRect.right + 3 ||
      rect.top < edRect.top - 4 ||
      rect.top + rect.height > edRect.bottom + 6
    ) {
      // Strictly fall back to native terracotta caret if coordinates ever step outside composer bounds
      hideCaret();
      return;
    }

    const left = Math.min(Math.max(rect.left, edRect.left), edRect.right - 2);
    const top = Math.min(Math.max(rect.top, edRect.top), edRect.bottom - Math.min(rect.height, edRect.height));
    const height = Math.max(15, Math.min(24, Math.round(rect.height)));
    const el = ensureCaretEl();
    const wasVisible = el.getAttribute('data-visible') === '1';
    const editorChanged = currentCaretEditor !== ed;
    observeCaretEditor(ed);
    ed.setAttribute('data-folio-caret-active', '1');

    if (snap || !wasVisible || editorChanged) {
      el.setAttribute('data-snap', '1');
    } else {
      el.removeAttribute('data-snap');
    }
    el.style.height = height + 'px';
    el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    el.setAttribute('data-visible', '1');
    if (snap || !wasVisible || editorChanged) {
      // Force layout flush so next typing glide animates cleanly from this snapped spot
      void el.offsetWidth;
      el.removeAttribute('data-snap');
    }

    if (isTyping) {
      el.setAttribute('data-typing', '1');
      clearTimeout(caretTypeTimer);
      caretTypeTimer = setTimeout(() => el.removeAttribute('data-typing'), 380);

      // Wake & animate Clawd typing while user types in composer
      if (crabState.root && prefs.mascot && !prefs.paused) {
        crabTypingUntil = Date.now() + 1400;
        if (crabState.stage) crabState.stage.quietSince = Date.now();
        syncCrabMood(findActiveHost());
        clearTimeout(crabTypingTimer);
        crabTypingTimer = setTimeout(() => syncCrabMood(findActiveHost()), 1500);
      }
    }
  }

  let pendingCaretSnap = false;
  let pendingCaretTyping = false;
  function scheduleCaret(isTyping = false, snap = false) {
    if (isTyping) pendingCaretTyping = true;
    if (snap) pendingCaretSnap = true;
    if (caretRaf) return;
    caretRaf = requestAnimationFrame(() => {
      caretRaf = 0;
      const t = pendingCaretTyping;
      const s = pendingCaretSnap;
      pendingCaretTyping = false;
      pendingCaretSnap = false;
      updateSmoothCaret(t, s);
    });
  }

  const onSelectionChange = () => scheduleCaret(false, false);
  const onEditorInput = (e) => {
    if (typeof e.isComposing === 'boolean') isComposing = e.isComposing;
    scheduleCaret(true, false);
  };
  const onEditorKeyDown = (e) => {
    if (e.key === 'Escape' && drawerOpen && !prefs.pinned) {
      drawerOpen = false;
      applyRootAttrs();
      renderStudio();
      dock?.querySelector('.folio-toggle')?.focus();
      return;
    }
    if (typeof e.isComposing === 'boolean') isComposing = e.isComposing;
    if (e.target?.closest?.('[data-codex-composer]')) scheduleCaret(true, false);
  };
  const onEditorKeyUp = (e) => {
    if (typeof e.isComposing === 'boolean') isComposing = e.isComposing;
    if (e.target?.closest?.('[data-codex-composer]')) scheduleCaret(false, false);
  };
  const onCompStart = () => {
    isComposing = true;
    hideCaret();
  };
  const onCompEnd = () => {
    isComposing = false;
    scheduleCaret(true, true);
  };
  const onFocusInCapture = (e) => {
    if (e.target?.closest?.('[data-codex-composer]')) {
      isComposing = false;
      scheduleCaret(false, true);
    } else {
      hideCaret();
    }
  };
  const onFocusOutCapture = () => {
    isComposing = false;
    scheduleCaret(false, true);
  };
  const onPointerUpCapture = (e) => {
    if (e.target?.closest?.('[data-codex-composer]')) {
      scheduleCaret(false, false);
    }
  };
  const onScrollCapture = () => {
    if (caretEl?.getAttribute('data-visible') === '1') {
      scheduleCaret(false, true);
    }
  };
  const onWindowBlur = () => {
    isComposing = false;
    hideCaret();
  };
  const onWindowFocus = () => {
    isComposing = false;
    scheduleCaret(false, true);
  };
  const onWindowResize = () => {
    alignShell();
    scheduleCaret(false, true);
  };

  // ── Insert Preset Prompt Cleanly Into Active ProseMirror Composer ─────────
  function insertPresetText(text) {
    const host = findActiveHost();
    const editor = findActiveEditor(host);
    if (!editor) {
      showToast('当前视图没有可编辑输入框');
      return;
    }
    editor.focus();
    const existing = (editor.innerText || '').trim();
    const payload = existing ? '\n\n' + text : text;
    // Move selection to end before inserting
    const sel = document.getSelection();
    if (sel) {
      const r = document.createRange();
      r.selectNodeContents(editor);
      r.collapse(false);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    document.execCommand('insertText', false, payload);
    showToast('已填入输入框，确认后发送');
    if (!prefs.pinned) {
      drawerOpen = false;
      applyRootAttrs();
      renderStudio();
    }
  }

  // ── Studio Control Room UI Helpers ────────────────────────────────────────
  function make(tag, cls, text, parent) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    if (parent) parent.append(el);
    return el;
  }

  function renderStudio(force = false) {
    const host = findActiveHost();
    const titlebar = findActiveTitlebar();
    const mount = findDockMount(titlebar);

    if (mount && (!dock || dock.parentElement !== mount.parent)) {
      dock?.remove();
      dock = document.createElement('aside');
      dock.id = 'folio-dock';
      dock.setAttribute('aria-label', 'Folio 控制室');
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'folio-toggle';
      toggle.title = '打开 Folio Studio 控制室';
      toggle.setAttribute('aria-label', 'Folio 控制室');
      toggle.innerHTML = '<span class="folio-star">✦</span><span>Folio</span>';
      toggle.onclick = (e) => {
        e.stopPropagation();
        drawerOpen = !drawerOpen;
        applyRootAttrs();
        renderStudio(true);
      };
      dock.append(toggle);
      if (mount.before && mount.before.parentElement === mount.parent) {
        mount.parent.insertBefore(dock, mount.before);
      } else {
        mount.parent.append(dock);
      }
    }

    if (dock) {
      const toggle = dock.querySelector('.folio-toggle');
      toggle?.setAttribute('aria-expanded', String(drawerOpen));
    }

    if (!drawerOpen) {
      drawer?.remove();
      drawer = null;
      lastRenderKey = '';
      return;
    }

    const messages = host ? [...host.querySelectorAll('[data-user-message-bubble]')] : [];
    const titles = messages.map((el) => (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 56) || '附件消息');
    const disclosures = host ? [...host.querySelectorAll('[data-turn-disclosure-button][aria-expanded]')] : [];
    const editor = findActiveEditor(host);
    const branchBtn = host
      ? [...host.querySelectorAll('[data-thread-composer-backdrop] button')].find((b) =>
          ['创建聊天分支', 'Fork chat'].includes((b.innerText || '').trim())
        )
      : null;
    const branchReady = Boolean(branchBtn && !branchBtn.disabled && branchBtn.getAttribute('aria-disabled') !== 'true');
    const charCount = host
      ? [...host.querySelectorAll('[data-local-conversation-final-assistant="true"], [data-user-message-bubble]')].reduce(
          (sum, n) => sum + ((n.innerText || '').trim().length || 0),
          0
        )
      : 0;

    const renderKey = JSON.stringify([
      activeTab,
      prefs,
      titles,
      disclosures.map((d) => d.getAttribute('aria-expanded')),
      Boolean(editor),
      branchReady,
      Math.round(charCount / 100),
    ]);
    if (!force && renderKey === lastRenderKey && drawer?.isConnected) return;
    lastRenderKey = renderKey;

    if (!drawer || !drawer.isConnected) {
      drawer = document.createElement('section');
      drawer.id = 'folio-studio-drawer';
      drawer.setAttribute('aria-label', 'Folio Studio 控制室');
      document.body.append(drawer);
    }
    if (prefs.pinned) drawer.setAttribute('data-pinned', '1');
    else drawer.removeAttribute('data-pinned');
    drawer.replaceChildren();

    // Header
    const head = make('div', 'folio-head', '', drawer);
    const brand = make('div', 'folio-brand', '', head);
    make('span', 'folio-brand-mark', '✦', brand);
    make('span', '', 'Folio Studio', brand);
    make('span', 'folio-brand-ver', 'v' + VERSION, brand);

    const headActions = make('div', 'folio-head-actions', '', head);
    const pinBtn = make('button', 'folio-icon-btn', '', headActions);
    pinBtn.type = 'button';
    pinBtn.title = prefs.pinned ? '取消钉选右侧栏' : '钉选右侧控制室';
    pinBtn.setAttribute('aria-pressed', String(prefs.pinned));
    pinBtn.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 2.5h5l-.8 4.2 2.3 2v1.3H4V8.7l2.3-2-.8-4.2Z"/><path d="M8 10v3.8"/></svg>';
    pinBtn.onclick = () => {
      prefs.pinned = !prefs.pinned;
      savePrefs();
      applyRootAttrs();
      renderStudio(true);
    };

    const closeBtn = make('button', 'folio-icon-btn', '✕', headActions);
    closeBtn.type = 'button';
    closeBtn.title = '收起 (Esc)';
    closeBtn.onclick = () => {
      drawerOpen = false;
      if (prefs.pinned) {
        prefs.pinned = false;
        savePrefs();
      }
      applyRootAttrs();
      renderStudio(true);
    };

    // Tabs
    const tabs = make('div', 'folio-tabs', '', drawer);
    tabs.setAttribute('role', 'tablist');
    for (const [id, label] of [
      ['chat', '对话'],
      ['presets', '快捷'],
      ['settings', '设置'],
    ]) {
      const t = make('button', 'folio-tab', label, tabs);
      t.type = 'button';
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(activeTab === id));
      t.onclick = () => {
        activeTab = id;
        renderStudio(true);
      };
    }

    const body = make('div', 'folio-body', '', drawer);

    // ── Tab 1: 对话 (Chat TOC & Steps) ──────────────────────────────────────
    if (activeTab === 'chat') {
      const stat = make('div', 'folio-stat-strip', '', body);
      stat.innerHTML =
        `<span>提问 <strong>${messages.length}</strong></span>` +
        `<span>步骤组 <strong>${disclosures.length}</strong></span>` +
        `<span>约 <strong>${charCount >= 1000 ? (charCount / 1000).toFixed(1) + 'k' : charCount}</strong> 字</span>`;

      const row1 = make('div', 'folio-btn-row', '', body);
      const expandAll = make('button', 'folio-btn', '展开全部步骤', row1);
      expandAll.type = 'button';
      expandAll.disabled = disclosures.length === 0;
      expandAll.onclick = () => {
        const active = findActiveHost();
        active?.querySelectorAll('[data-turn-disclosure-button][aria-expanded="false"]').forEach((b) => b.click());
      };

      const collapseAll = make('button', 'folio-btn', '折叠全部步骤', row1);
      collapseAll.type = 'button';
      collapseAll.disabled = disclosures.length === 0;
      collapseAll.onclick = () => {
        const active = findActiveHost();
        active?.querySelectorAll('[data-turn-disclosure-button][aria-expanded="true"]').forEach((b) => b.click());
      };

      const row2 = make('div', 'folio-btn-row', '', body);
      const toTop = make('button', 'folio-btn', '↑ 跳至顶部', row2);
      toTop.type = 'button';
      toTop.onclick = () => {
        const scroller = findActiveHost()?.querySelector('[data-app-action-timeline-scroll]');
        scroller?.scrollTo({ top: 0, behavior: 'smooth' });
      };
      const toBottom = make('button', 'folio-btn', '↓ 跳至底部', row2);
      toBottom.type = 'button';
      toBottom.onclick = () => {
        const scroller = findActiveHost()?.querySelector('[data-app-action-timeline-scroll]');
        if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
      };

      make('div', 'folio-section-label', '当前会话目录', body);
      if (!titles.length) {
        make('div', 'folio-empty', '当前为新聊天或暂无已渲染提问', body);
      } else {
        const ol = make('ol', 'folio-toc', '', body);
        titles.forEach((title, idx) => {
          const li = make('li', '', '', ol);
          const item = make('button', 'folio-toc-item', '', li);
          item.type = 'button';
          make('span', 'folio-toc-num', String(idx + 1), item);
          make('span', 'folio-toc-text', title, item);
          item.onclick = () => {
            const active = findActiveHost();
            const targetBubble = active?.querySelectorAll('[data-user-message-bubble]')?.[idx];
            if (targetBubble) {
              targetBubble.scrollIntoView({ block: 'center', behavior: 'smooth' });
              targetBubble.removeAttribute('data-folio-jump-flash');
              void targetBubble.offsetWidth;
              targetBubble.setAttribute('data-folio-jump-flash', '1');
              setTimeout(() => targetBubble.removeAttribute('data-folio-jump-flash'), 950);
            }
            if (!prefs.pinned) {
              drawerOpen = false;
              applyRootAttrs();
              renderStudio(true);
            }
          };
        });
      }

      if (branchReady) {
        const forkBtn = make('button', 'folio-btn is-primary', '从当前会话创建分支 ↗', body);
        forkBtn.type = 'button';
        forkBtn.onclick = () => branchBtn.click();
      }
    }

    // ── Tab 2: 快捷 (Presets / `/compact`) ──────────────────────────────────
    if (activeTab === 'presets') {
      make('div', 'folio-section-label', '一键填入常用指令（绝不自动发送）', body);
      const list = make('div', 'folio-preset-list', '', body);
      for (const preset of PRESETS) {
        const btn = make('button', 'folio-preset-btn', '', list);
        btn.type = 'button';
        btn.disabled = !editor;
        const headLine = make('div', 'folio-preset-title', '', btn);
        make('span', '', preset.title, headLine);
        make('span', 'folio-preset-tag', '/' + preset.tag, headLine);
        make('div', 'folio-preset-desc', preset.desc, btn);
        btn.onclick = () => insertPresetText(preset.text);
      }
      if (!editor) {
        make('div', 'folio-empty', '当前会话被原窗口占用时请先新建聊天或创建分支', body);
      } else {
        const focusBtn = make('button', 'folio-btn', '聚焦输入框继续提问', body);
        focusBtn.type = 'button';
        focusBtn.onclick = () => editor.focus();
      }
    }

    // ── Tab 3: 设置 (Live Settings) ─────────────────────────────────────────
    if (activeTab === 'settings') {
      make('div', 'folio-section-label', '主题色板（实时热切换）', body);
      const swatchGrid = make('div', 'folio-swatches', '', body);
      for (const pal of PALETTES) {
        const btn = make('button', 'folio-swatch', '', swatchGrid);
        btn.type = 'button';
        btn.setAttribute('aria-pressed', String(prefs.palette === pal.id));
        const dot = make('span', 'folio-swatch-dot', '', btn);
        dot.style.background = pal.bg;
        dot.style.setProperty('--swatch-ring', pal.ring);
        make('span', '', pal.label, btn);
        btn.onclick = () => {
          prefs.palette = pal.id;
          prefs.paused = false;
          savePrefs();
          applyRootAttrs();
          renderStudio(true);
        };
      }

      const addToggle = (name, sub, key, onChange) => {
        const row = make('div', 'folio-setting-row', '', body);
        const left = make('div', '', '', row);
        make('div', 'folio-setting-name', name, left);
        if (sub) make('div', 'folio-setting-sub', sub, left);
        const sw = make('button', 'folio-switch', '', row);
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(Boolean(prefs[key])));
        sw.onclick = () => {
          prefs[key] = !prefs[key];
          savePrefs();
          applyRootAttrs();
          onChange?.();
          renderStudio(true);
        };
      };

      const addSegmented = (name, key, options) => {
        const row = make('div', 'folio-setting-row', '', body);
        make('div', 'folio-setting-name', name, row);
        const seg = make('div', 'folio-seg', '', row);
        for (const [val, label] of options) {
          const b = make('button', '', label, seg);
          b.type = 'button';
          b.setAttribute('aria-pressed', String(prefs[key] === val));
          b.onclick = () => {
            prefs[key] = val;
            savePrefs();
            applyRootAttrs();
            renderStudio(true);
          };
        }
      };

      addToggle('毛玻璃质感', '输入框与浮层半透明磨砂高光', 'glass');
      addSegmented('字体风格', 'fontStyle', [
        ['sans', '无衬线'],
        ['serif', '衬线'],
        ['host', '原生'],
      ]);
      addSegmented('执行步骤', 'steps', [
        ['card', '卡片'],
        ['guide', '引导线'],
        ['off', '原生'],
      ]);
      addSegmented('阅读宽度', 'width', [
        ['focus', '专注'],
        ['standard', '标准'],
        ['wide', '宽屏'],
      ]);
      addToggle('丝滑光标', '陶土橙 60fps 顺滑输入光标', 'caret', () => scheduleCaret(false));
      addToggle('像素小螃蟹', '输入框上方 Clawd 陪伴挂件', 'mascot', () => syncComposerAndCrab(findActiveHost()));
      addSegmented('小螃蟹位置', 'mascotPos', [
        ['avoid', '避让白龙'],
        ['right', '右肩'],
        ['left', '左肩'],
      ]);
      addToggle('首页波纹', '新聊天空白页交互点阵波纹', 'homeRipple', () => syncHomeSurface(findActiveHost()));

      const footRow = make('div', 'folio-btn-row', '', body);
      const pauseBtn = make('button', 'folio-btn', prefs.paused ? '恢复 Folio 美化' : '暂停对比原生', footRow);
      pauseBtn.type = 'button';
      pauseBtn.onclick = () => {
        prefs.paused = !prefs.paused;
        savePrefs();
        applyRootAttrs();
        alignShell();
        syncComposerAndCrab(findActiveHost());
        syncHomeSurface(findActiveHost());
        if (prefs.paused) hideCaret();
        renderStudio(true);
      };

      const resetBtn = make('button', 'folio-btn', '重置默认', footRow);
      resetBtn.type = 'button';
      resetBtn.onclick = () => {
        Object.assign(prefs, DEFAULT_PREFS);
        savePrefs();
        applyRootAttrs();
        alignShell();
        syncComposerAndCrab(findActiveHost());
        syncHomeSurface(findActiveHost());
        renderStudio(true);
        showToast('已恢复 Folio 默认偏好');
      };
    }
  }

  // ── Main Refresh Coordinator ──────────────────────────────────────────────
  function refresh() {
    applyRootAttrs();
    const currentSidebar = document.querySelector('[data-app-shell-left-panel-appearance]');
    if (currentSidebar !== sidebar) {
      sidebarSize.disconnect();
      frame?.style.removeProperty('--folio-sidebar-width');
      sidebar = currentSidebar;
      frame = sidebar?.closest('[data-app-shell-frame]');
      if (sidebar && frame) {
        sidebarSize.observe(sidebar);
        alignShell();
      }
    }
    const host = findActiveHost();
    syncComposerAndCrab(host);
    syncStepTags(host);
    syncHomeSurface(host);
    renderStudio(false);
    if (caretEl?.getAttribute('data-visible') === '1') {
      scheduleCaret(false, true);
    }
  }

  function dismissOutside(e) {
    if (!drawerOpen || prefs.pinned) return;
    if (dock?.contains(e.target) || drawer?.contains(e.target)) return;
    drawerOpen = false;
    applyRootAttrs();
    renderStudio(true);
  }

  const observer = new MutationObserver((records) => {
    const ownOnly = records.every(
      (r) =>
        dock?.contains(r.target) ||
        drawer?.contains(r.target) ||
        crabState.root?.contains(r.target) ||
        rippleHost?.contains(r.target) ||
        r.target === caretEl ||
        r.target === toastEl
    );
    if (ownOnly) return;
    if (!refreshTimer) {
      const delay = !dock || (prefs.mascot && !crabState.root) ? 40 : 140;
      refreshTimer = setTimeout(() => {
        refreshTimer = 0;
        refresh();
      }, delay);
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-expanded', 'aria-disabled', 'disabled', 'aria-current'],
  });

  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('pointermove', onHomePointerMove, true);
  document.addEventListener('pointerdown', onHomePointerDown, true);
  document.addEventListener('pointerup', onPointerUpCapture, true);
  document.addEventListener('keydown', onEditorKeyDown, true);
  document.addEventListener('keyup', onEditorKeyUp, true);
  document.addEventListener('selectionchange', onSelectionChange, true);
  document.addEventListener('input', onEditorInput, true);
  document.addEventListener('compositionstart', onCompStart, true);
  document.addEventListener('compositionend', onCompEnd, true);
  document.addEventListener('focusin', onFocusInCapture, true);
  document.addEventListener('focusout', onFocusOutCapture, true);
  document.addEventListener('scroll', onScrollCapture, true);
  const onDocVisibility = () => {
    onCrabVisibility();
    if (document.hidden) {
      isComposing = false;
      hideCaret();
    } else {
      scheduleCaret(false, true);
    }
  };
  document.addEventListener('visibilitychange', onDocVisibility);
  window.addEventListener('blur', onWindowBlur);
  window.addEventListener('focus', onWindowFocus);
  window.addEventListener('resize', onWindowResize, { passive: true });

  refresh();

  // ── 100% Clean Reversible Teardown ────────────────────────────────────────
  window.folioDispose = () => {
    destroyed = true;
    clearTimeout(refreshTimer);
    clearTimeout(toastTimer);
    clearTimeout(caretTypeTimer);
    clearTimeout(crabTypingTimer);
    if (caretRaf) cancelAnimationFrame(caretRaf);
    stopRipple();
    unmountCrab();
    caretEditorResize.disconnect();
    sidebarSize.disconnect();
    observer.disconnect();

    document.removeEventListener('pointerdown', dismissOutside, true);
    document.removeEventListener('pointermove', onHomePointerMove, true);
    document.removeEventListener('pointerdown', onHomePointerDown, true);
    document.removeEventListener('pointerup', onPointerUpCapture, true);
    document.removeEventListener('keydown', onEditorKeyDown, true);
    document.removeEventListener('keyup', onEditorKeyUp, true);
    document.removeEventListener('selectionchange', onSelectionChange, true);
    document.removeEventListener('input', onEditorInput, true);
    document.removeEventListener('compositionstart', onCompStart, true);
    document.removeEventListener('compositionend', onCompEnd, true);
    document.removeEventListener('focusin', onFocusInCapture, true);
    document.removeEventListener('focusout', onFocusOutCapture, true);
    document.removeEventListener('scroll', onScrollCapture, true);
    document.removeEventListener('visibilitychange', onDocVisibility);
    window.removeEventListener('blur', onWindowBlur);
    window.removeEventListener('focus', onWindowFocus);
    window.removeEventListener('resize', onWindowResize);

    frame?.style.removeProperty('--folio-sidebar-width');
    dock?.remove();
    drawer?.remove();
    caretEl?.remove();
    toastEl?.remove();
    style.remove();

    for (const attr of [
      'data-folio-active',
      'data-folio-palette',
      'data-folio-font',
      'data-folio-glass',
      'data-folio-steps',
      'data-folio-width',
      'data-folio-caret',
      'data-folio-mascot',
      'data-folio-mascot-pos',
      'data-folio-drawer-pinned',
    ]) {
      rootEl.removeAttribute(attr);
    }
    for (const attr of [
      'data-folio-composer-card',
      'data-folio-composer-anchor',
      'data-folio-step-group',
      'data-folio-step-icon',
      'data-folio-home-surface',
      'data-folio-home-heading',
      'data-folio-home-mark',
      'data-folio-caret-active',
      'data-folio-jump-flash',
    ]) {
      document.querySelectorAll('[' + attr + ']').forEach((n) => n.removeAttribute(attr));
    }

    delete window.folioDispose;
  };
})();
