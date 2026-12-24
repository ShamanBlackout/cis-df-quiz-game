(() => {
  'use strict';

  const QUESTIONS = Array.isArray(window.CIS_DF_QUESTIONS) ? window.CIS_DF_QUESTIONS : [];
  const STORAGE_KEY = 'cmdb_quest_cis_df_v1';

  const DOMAINS = [
    { num: 1, name: 'Configuration', weight: 15, quota: 9, color: '#38bdf8' },
    { num: 2, name: 'Ingest', weight: 19, quota: 11, color: '#22d3ee' },
    { num: 3, name: 'Govern', weight: 35, quota: 21, color: '#62d84e' },
    { num: 4, name: 'Insight', weight: 20, quota: 12, color: '#fbbf24' },
    { num: 5, name: 'CSDM Fundamentals', weight: 11, quota: 7, color: '#c084fc' }
  ];

  const EXAM_TOTAL_QUESTIONS = 60;
  const EXAM_MAX_SECONDS = 90 * 60; // 5400 seconds (90 minutes)
  const EXAM_PASS_PCT = 70;

  const RANKS = [
    { xp: 0, title: 'CMDB Intern' },
    { xp: 500, title: 'CI Analyst' },
    { xp: 1500, title: 'CMDB Specialist' },
    { xp: 3500, title: 'IRE Architect' },
    { xp: 7000, title: 'Governance Lead' },
    { xp: 12000, title: 'CSDM Grandmaster' }
  ];

  // -------------------- Audio Engine --------------------
  const AudioFX = {
    ctx: null,
    ensure() {
      if (!state.settings.sound) return null;
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC) this.ctx = new AC();
        }
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume();
        }
        return this.ctx;
      } catch {
        return null;
      }
    },
    tone(freq, dur, type = 'sine', vol = 0.08, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    },
    click() {
      this.tone(540, 0.05, 'triangle', 0.05);
    },
    correct(streak = 1) {
      const base = streak >= 5 ? 660 : 523.25;
      this.tone(base, 0.11, 'triangle', 0.09, 0);
      this.tone(base * 1.25, 0.11, 'triangle', 0.09, 0.07);
      this.tone(base * 1.5, 0.16, 'sine', 0.1, 0.14);
    },
    wrong() {
      this.tone(220, 0.16, 'sawtooth', 0.07, 0);
      this.tone(165, 0.22, 'sawtooth', 0.07, 0.1);
    },
    powerup() {
      this.tone(587.33, 0.08, 'sine', 0.07, 0);
      this.tone(880, 0.14, 'sine', 0.08, 0.07);
    },
    victory() {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this.tone(f, 0.18, 'triangle', 0.09, idx * 0.09);
      });
    }
  };

  // -------------------- Persistent State --------------------
  function defaultState() {
    return {
      xp: 0,
      bestScores: { arcade: 0, survival: 0, blitz: 0, examPct: 0 },
      masteredIds: [],
      missedIds: [],
      flaggedIds: [],
      runHistory: [],
      settings: {
        acceptCommunity: false,
        shuffleOptions: false,
        showVotes: true,
        sound: true
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const def = defaultState();
      return {
        ...def,
        ...parsed,
        bestScores: { ...def.bestScores, ...(parsed.bestScores || {}) },
        settings: { ...def.settings, ...(parsed.settings || {}) },
        masteredIds: Array.isArray(parsed.masteredIds) ? parsed.masteredIds : [],
        missedIds: Array.isArray(parsed.missedIds) ? parsed.missedIds : [],
        flaggedIds: Array.isArray(parsed.flaggedIds) ? parsed.flaggedIds : [],
        runHistory: Array.isArray(parsed.runHistory) ? parsed.runHistory : []
      };
    } catch {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }

  let state = loadState();
  let selectedDomains = new Set([1, 2, 3, 4, 5]);
  let selectedTypeFilter = 'all';
  let navFilter = 'all';
  let reviewFilter = 'all';

  let session = null;
  let activePointerDrag = null;
  let suppressNextChipClick = false;

  // -------------------- Helpers --------------------
  const $ = (id) => document.getElementById(id);

  function getDomainNum(q) {
    return q.blueprintDomain || q.topicNum || 1;
  }

  function getDomainMeta(dNum) {
    return DOMAINS.find((d) => d.num === dNum) || DOMAINS[0];
  }

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDuration(totalSec) {
    const sec = Math.max(0, Math.floor(totalSec));
    const m = Math.floor(sec / 60);
    const s = String(sec % 60).padStart(2, '0');
    return `${String(m).padStart(2, '0')}:${s}`;
  }

  function getRank(xp) {
    let cur = RANKS[0].title;
    for (const r of RANKS) {
      if (xp >= r.xp) cur = r.title;
    }
    return cur;
  }

  function isContested(q) {
    if (!q.votes || q.votes.length === 0) return false;
    if (q.votes.length > 1) return true;
    return q.votes[0].option !== q.answer;
  }

  function getTopCommunityOption(q) {
    if (!q.votes || q.votes.length === 0) return null;
    const sorted = q.votes.slice().sort((a, b) => b.pct - a.pct);
    return sorted[0].option;
  }

  function spawnConfetti(count = 28) {
    const layer = $('confettiLayer');
    const colors = ['#62d84e', '#38bdf8', '#fbbf24', '#c084fc', '#fb7185'];
    for (let i = 0; i < count; i++) {
      const el = document.createElement('div');
      el.className = 'confetti-piece';
      el.style.left = Math.random() * 100 + 'vw';
      el.style.top = '-12px';
      el.style.background = colors[i % colors.length];
      el.style.animationDelay = (Math.random() * 0.35) + 's';
      el.style.transform = `rotate(${Math.random() * 360}deg)`;
      layer.appendChild(el);
      setTimeout(() => el.remove(), 1700);
    }
  }

  // -------------------- Blueprint Stratified Exam Builder --------------------
  function buildBlueprintExamDeck(prioritizeWeak = false) {
    const picked = [];

    DOMAINS.forEach((dom) => {
      const domainQs = QUESTIONS.filter((q) => getDomainNum(q) === dom.num);
      const byObj = new Map();
      domainQs.forEach((q) => {
        const key = q.blueprintObj || `${dom.num}.1`;
        if (!byObj.has(key)) byObj.set(key, []);
        byObj.get(key).push(q);
      });

      const objBuckets = shuffle(Array.from(byObj.values())).map((bucket) => {
        if (!prioritizeWeak) return shuffle(bucket);
        const missed = shuffle(bucket.filter((q) => state.missedIds.includes(q.id)));
        const unseen = shuffle(bucket.filter((q) => !state.masteredIds.includes(q.id) && !state.missedIds.includes(q.id)));
        const mastered = shuffle(bucket.filter((q) => state.masteredIds.includes(q.id) && !state.missedIds.includes(q.id)));
        return [...missed, ...unseen, ...mastered];
      });

      const domPicked = [];
      let round = 0;
      while (domPicked.length < dom.quota) {
        let addedAny = false;
        for (const bucket of objBuckets) {
          if (round < bucket.length && domPicked.length < dom.quota) {
            domPicked.push(bucket[round]);
            addedAny = true;
          }
        }
        if (!addedAny) break;
        round++;
      }
      picked.push(...domPicked);
    });

    return shuffle(picked);
  }

  // -------------------- Home & HUD Sync --------------------
  function switchScreen(screenId) {
    cleanupPointerDrag();
    ['screenHome', 'screenGame', 'screenResults'].forEach((id) => {
      $(id).classList.toggle('active', id === screenId);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function refreshHomeAndHud() {
    $('hudRank').textContent = getRank(state.xp);
    $('hudXp').textContent = `${state.xp.toLocaleString()} XP`;
    $('hudMastery').textContent = `${state.masteredIds.length} / ${QUESTIONS.length}`;
    $('soundIcon').textContent = state.settings.sound ? '🔊' : '🔇';

    const pct = QUESTIONS.length ? Math.round((state.masteredIds.length / QUESTIONS.length) * 100) : 0;
    $('homeMasteryPct').textContent = `${pct}%`;
    const circumference = 2 * Math.PI * 52;
    $('homeRingFill').style.strokeDashoffset = String(circumference * (1 - pct / 100));

    $('bestExam').textContent = `${state.bestScores.examPct || 0}%`;
    $('bestArcade').textContent = state.bestScores.arcade.toLocaleString();
    $('bestSurvival').textContent = state.bestScores.survival.toLocaleString();
    if ($('bestBlitzInline')) $('bestBlitzInline').textContent = state.bestScores.blitz.toLocaleString();

    const missedBtn = $('btnPracticeMissed');
    $('missedCountBtn').textContent = state.missedIds.length;
    missedBtn.classList.toggle('hidden', state.missedIds.length === 0);

    const histBadge = $('historyCountBadge');
    if (histBadge) {
      histBadge.textContent = state.runHistory.length;
      histBadge.classList.toggle('hidden', state.runHistory.length === 0);
    }

    $('flaggedCountChip').textContent = state.flaggedIds.length;

    // Render Blueprint Domain Tiles
    const grid = $('topicsGrid');
    grid.innerHTML = '';
    DOMAINS.forEach((d) => {
      const domQs = QUESTIONS.filter((q) => getDomainNum(q) === d.num);
      const mastered = domQs.filter((q) => state.masteredIds.includes(q.id)).length;
      const barPct = domQs.length ? Math.round((mastered / domQs.length) * 100) : 0;
      const objCount = new Set(domQs.map((q) => q.blueprintObj)).size;

      const tile = document.createElement('div');
      tile.className = 'topic-tile' + (selectedDomains.has(d.num) ? ' selected' : '');
      tile.setAttribute('role', 'button');
      tile.setAttribute('tabindex', '0');
      tile.innerHTML = `
        <div class="topic-tile-top">
          <span>Domain ${d.num} · ${d.weight}% (${d.quota}/60)</span>
          <span>${mastered}/${domQs.length}</span>
        </div>
        <div class="topic-tile-name">${escapeHtml(d.name)}</div>
        <div class="topic-bar"><div class="topic-bar-fill" style="width:${barPct}%; background:${d.color}"></div></div>
        <div class="topic-tile-foot">
          <span class="mode-meta">${domQs.length} Qs in bank</span>
          <button type="button" class="topic-obj-link">Objectives (${objCount})</button>
        </div>
      `;

      tile.querySelector('.topic-obj-link').addEventListener('click', (e) => {
        e.stopPropagation();
        openObjectivesModal(d);
      });

      const toggleDomain = () => {
        if (selectedDomains.has(d.num)) {
          if (selectedDomains.size > 1) selectedDomains.delete(d.num);
        } else {
          selectedDomains.add(d.num);
        }
        AudioFX.click();
        refreshHomeAndHud();
      };
      tile.addEventListener('click', toggleDomain);
      tile.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggleDomain();
        }
      });
      grid.appendChild(tile);
    });

    $('optAcceptCommunity').checked = state.settings.acceptCommunity;
    $('optShuffleOptions').checked = state.settings.shuffleOptions;
    $('optShowVotes').checked = state.settings.showVotes;
  }

  function openObjectivesModal(domain) {
    $('objectivesTitle').textContent = `Domain ${domain.num}: ${domain.name} (${domain.weight}% · ${domain.quota} Qs per Exam)`;
    $('objectivesSub').textContent = 'Select any blueprint objective to drill matching questions';
    const domQs = QUESTIONS.filter((q) => getDomainNum(q) === domain.num);
    const byObj = new Map();
    domQs.forEach((q) => {
      const code = q.blueprintObj || `${domain.num}.1`;
      if (!byObj.has(code)) {
        byObj.set(code, { code, text: q.blueprintObjText || domain.name, qs: [] });
      }
      byObj.get(code).qs.push(q);
    });

    const list = $('objectivesList');
    list.innerHTML = '';
    Array.from(byObj.values())
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
      .forEach((obj) => {
        const mastered = obj.qs.filter((q) => state.masteredIds.includes(q.id)).length;
        const row = document.createElement('div');
        row.className = 'obj-row';
        row.innerHTML = `
          <div class="obj-row-info">
            <div class="obj-code">Objective ${escapeHtml(obj.code)} · ${mastered}/${obj.qs.length} mastered</div>
            <div class="obj-title">${escapeHtml(obj.text)}</div>
          </div>
          <button type="button" class="btn btn-primary btn-xs">▶ Drill (${obj.qs.length})</button>
        `;
        row.querySelector('button').addEventListener('click', () => {
          $('modalObjectives').classList.add('hidden');
          startGame('arcade', obj.qs, `OBJ ${obj.code}`);
        });
        list.appendChild(row);
      });

    $('modalObjectives').classList.remove('hidden');
  }

  function getFilteredPool(mode) {
    if (mode === 'dragdrop') {
      const dd = QUESTIONS.filter((q) => q.type === 'dragdrop' && selectedDomains.has(getDomainNum(q)));
      return dd.length ? dd : QUESTIONS.filter((q) => q.type === 'dragdrop');
    }
    if (mode === 'contested') {
      const contested = QUESTIONS.filter((q) => isContested(q));
      return contested.length ? contested : QUESTIONS.slice(0, 20);
    }
    if (mode === 'missed') {
      return QUESTIONS.filter((q) => state.missedIds.includes(q.id));
    }

    return QUESTIONS.filter((q) => {
      if (!selectedDomains.has(getDomainNum(q))) return false;
      if (selectedTypeFilter === 'single') return q.type === 'single';
      if (selectedTypeFilter === 'multi') return q.type === 'multi';
      if (selectedTypeFilter === 'dragdrop') return q.type === 'dragdrop';
      if (selectedTypeFilter === 'unmastered') return !state.masteredIds.includes(q.id);
      if (selectedTypeFilter === 'flagged') return state.flaggedIds.includes(q.id);
      return true;
    });
  }

  // -------------------- Start & Run Game --------------------
  function startBlueprintExam() {
    const style = $('examStyleSelect').value; // 'strict' | 'coach'
    const prioritizeWeak = $('examPrioritizeWeak').checked;
    const deck = buildBlueprintExamDeck(prioritizeWeak);
    startGame(style === 'strict' ? 'exam_strict' : 'exam_coach', deck, 'CIS-DF 60-Q EXAM');
  }

  function startGame(mode, customList = null, customLabel = null) {
    stopTimer();
    let pool = customList ? customList.slice() : getFilteredPool(mode);
    if (pool.length === 0) {
      alert('No questions match your current domain/type filter! Try switching the filter back to "All Types".');
      return;
    }

    let ordered = false;
    let limit = pool.length;
    if (mode === 'arcade') {
      limit = customList ? pool.length : Math.min(pool.length, parseInt($('arcadeLength').value, 10) || 20);
    } else if (mode === 'marathon') {
      mode = 'arcade';
      limit = pool.length;
    } else if (mode === 'study') {
      ordered = $('studyOrdered').checked;
    }

    const isExamMode = mode === 'exam_strict' || mode === 'exam_coach';
    const deck = isExamMode
      ? pool.slice(0, EXAM_TOTAL_QUESTIONS)
      : (ordered ? pool.slice().sort((a, b) => a.id - b.id) : shuffle(pool)).slice(0, limit);

    const hasPowerups = mode === 'arcade' || mode === 'survival' || mode === 'blitz' || mode === 'exam_coach';
    const hasTimer = mode === 'blitz' || isExamMode;

    session = {
      mode,
      isExamMode,
      isStrictExam: mode === 'exam_strict',
      isReviewMode: false,
      reviewIndices: [],
      reviewPos: 0,
      reviewFilterMode: 'all',
      customLabel,
      deck,
      idx: 0,
      score: 0,
      streak: 0,
      bestStreak: 0,
      hearts: mode === 'survival' ? 3 : null,
      maxTime: isExamMode ? EXAM_MAX_SECONDS : (mode === 'blitz' ? 90 : null),
      timeLeft: isExamMode ? EXAM_MAX_SECONDS : (mode === 'blitz' ? 90 : null),
      timerId: null,
      startedAt: Date.now(),
      questionStartAt: Date.now(),
      recordedInHistory: false,
      runRecord: null,
      powerups: {
        fifty: hasPowerups ? 2 : 0,
        oracle: hasPowerups ? 2 : 0,
        shield: hasPowerups ? 1 : 0
      },
      responses: {}, // Used in exam_strict to store mutable answers per q.id
      history: [],
      answered: false,
      currentRendered: null
    };

    const modeNames = {
      exam_strict: 'CIS-DF EXAM (STRICT)',
      exam_coach: 'CIS-DF EXAM (COACH)',
      arcade: customLabel || 'ARCADE QUEST',
      survival: 'BOSS SURVIVAL',
      blitz: '90s BLITZ',
      dragdrop: 'DRAG & DROP LAB',
      study: 'ZEN STUDY',
      contested: 'SPLIT-VOTE ARENA',
      missed: 'MISSED DRILL'
    };
    $('arenaModeTag').textContent = modeNames[mode] || mode.toUpperCase();

    $('btnQuitGame').textContent = '← Exit';
    $('hudScoreWrap').querySelector('.metric-label').textContent = 'SCORE';
    $('btnExamNav').innerHTML = '<span>📋 Grid (1–60)</span>';
    $('hudHeartsWrap').classList.toggle('hidden', mode !== 'survival');
    $('hudTimerWrap').classList.toggle('hidden', !hasTimer);
    $('hudExamProgressWrap').classList.toggle('hidden', !session.isStrictExam);
    $('hudStreakWrap').classList.toggle('hidden', session.isStrictExam);
    $('hudScoreWrap').classList.toggle('hidden', session.isStrictExam);

    $('btnExamNav').classList.toggle('hidden', !session.isStrictExam);
    $('btnFinishExamTop').classList.toggle('hidden', !session.isStrictExam);

    ['pu5050', 'puOracle', 'puShield'].forEach((id) => {
      $(id).classList.toggle('hidden', !hasPowerups);
    });

    if (hasTimer) {
      startSessionTimer();
    }

    switchScreen('screenGame');
    renderCurrentQuestion();
  }

  function stopTimer() {
    if (session && session.timerId) {
      clearInterval(session.timerId);
      session.timerId = null;
    }
  }

  function startSessionTimer() {
    updateTimerDisplay();
    session.timerId = setInterval(() => {
      if (!session || session.timeLeft === null) return;
      session.timeLeft = Math.max(0, session.timeLeft - 1);
      updateTimerDisplay();
      if (session.timeLeft <= 0) {
        stopTimer();
        if (session.isStrictExam) {
          finalizeStrictExam('Time Expired (90:00)');
        } else {
          finishSession('Time Up!');
        }
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const t = Math.max(0, session.timeLeft || 0);
    const el = $('hudTimer');
    el.textContent = formatDuration(t);
    const warnThreshold = session.isExamMode ? 15 * 60 : 30;
    const urgentThreshold = session.isExamMode ? 5 * 60 : 15;
    el.classList.toggle('warn', t <= warnThreshold && t > urgentThreshold);
    el.classList.toggle('urgent', t <= urgentThreshold);
  }

  function isQuestionAnsweredInStrict(q) {
    const r = session.responses[q.id];
    if (!r) return false;
    if (q.type === 'dragdrop') {
      return Array.isArray(r.slots) && r.slots.some((s) => s !== null);
    }
    return Array.isArray(r.selectedOrig) && r.selectedOrig.length > 0;
  }

  function getStrictAnsweredCount() {
    return session.deck.filter((q) => isQuestionAnsweredInStrict(q)).length;
  }

  function updateArenaHud() {
    const total = session.deck.length;
    const cur = Math.min(session.idx + 1, total);
    $('arenaCounter').textContent = `Q ${cur} / ${total}`;

    if (session.isStrictExam) {
      const ansCount = getStrictAnsweredCount();
      $('hudExamAnswered').textContent = `${ansCount} / ${total}`;
      $('arenaProgressFill').style.width = `${Math.round((ansCount / total) * 100)}%`;
      return;
    }

    const mult = getMultiplier(session.streak);
    $('hudStreak').textContent = `🔥 ${session.streak} (${mult}x)`;
    $('hudScore').textContent = session.score.toLocaleString();
    $('arenaProgressFill').style.width = `${Math.round(((session.idx + (session.answered ? 1 : 0)) / total) * 100)}%`;

    if (session.mode === 'survival') {
      const h = Math.max(0, session.hearts);
      $('hudHearts').textContent = '❤️'.repeat(h) + '🖤'.repeat(3 - h);
    }

    $('pu5050Count').textContent = session.powerups.fifty;
    $('puOracleCount').textContent = session.powerups.oracle;
    $('puShieldCount').textContent = session.powerups.shield;

    $('pu5050').disabled = session.answered || session.powerups.fifty <= 0;
    $('puOracle').disabled = session.answered || session.powerups.oracle <= 0;
    $('puShield').disabled = session.answered || session.powerups.shield <= 0;
  }

  function getMultiplier(streak) {
    if (streak >= 10) return 5;
    if (streak >= 6) return 3;
    if (streak >= 3) return 2;
    return 1;
  }

  // -------------------- Question Rendering --------------------
  function renderCurrentQuestion() {
    const q = session.deck[session.idx];
    const domMeta = getDomainMeta(getDomainNum(q));
    session.answered = false;
    session.questionStartAt = Date.now();

    $('questionStage').classList.remove('shake');
    $('feedbackBanner').classList.add('hidden');
    $('feedbackBanner').className = 'feedback-banner hidden';
    $('oracleBox').classList.add('hidden');
    $('oracleBox').innerHTML = '';
    $('btnNextQuestion').classList.add('hidden');

    $('qTopicBadge').textContent = `Domain ${domMeta.num} · ${domMeta.name} (${domMeta.weight}%)`;
    $('qObjBadge').textContent = `Obj ${q.blueprintObj || domMeta.num + '.1'}`;
    $('qNumberBadge').textContent = `Exam Q #${q.id}`;
    const kindText =
      q.type === 'dragdrop'
        ? `Drag & Drop (${q.pairs.length} matches)`
        : q.type === 'multi'
          ? `Multi-Select (Choose ${q.chooseCount})`
          : 'Single Choice';
    $('qKindBadge').textContent = kindText;

    $('qObjSubline').textContent = q.blueprintObjText ? `Blueprint Focus: ${q.blueprintObjText}` : '';
    syncFlagButton(q.id);
    $('qStem').textContent = q.question;

    // Optional Table
    const tableWrap = $('qTableWrap');
    if (q.table) {
      tableWrap.classList.remove('hidden');
      const thead = q.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
      const tbody = q.table.rows
        .map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
        .join('');
      tableWrap.innerHTML = `<table class="q-data-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;
    } else {
      tableWrap.classList.add('hidden');
      tableWrap.innerHTML = '';
    }

    if (q.type === 'dragdrop') {
      $('optionsList').classList.add('hidden');
      $('optionsList').innerHTML = '';
      $('dragdropBoard').classList.remove('hidden');
      renderDragDrop(q);
    } else {
      $('dragdropBoard').classList.add('hidden');
      $('optionsList').classList.remove('hidden');
      renderMcqOptions(q);
    }

    if (session.isStrictExam) {
      $('btnSubmitAnswer').classList.add('hidden');
      $('btnExamPrev').classList.remove('hidden');
      $('btnExamPrev').disabled = session.idx === 0;
      $('btnExamNext').classList.remove('hidden');
      $('btnExamNext').textContent = session.idx >= session.deck.length - 1 ? 'Review & Submit →' : 'Save & Next →';
      $('kbdHint').textContent = 'Exam Shortcuts: 1–5 select · ←/→ navigate · G open 1–60 grid · F flag';
    } else {
      $('btnExamPrev').classList.add('hidden');
      $('btnExamNext').classList.add('hidden');
      $('kbdHint').textContent = 'Shortcuts: 1–5 select · Enter submit/next · F flag';
      if (q.type === 'dragdrop') {
        $('btnSubmitAnswer').classList.remove('hidden');
        $('btnSubmitAnswer').textContent = 'Check Matches';
      } else if (q.type === 'multi') {
        $('btnSubmitAnswer').classList.remove('hidden');
        $('btnSubmitAnswer').textContent = `Check Answer (0 / ${q.chooseCount})`;
      } else {
        $('btnSubmitAnswer').classList.add('hidden');
      }
    }

    updateArenaHud();
  }

  function syncFlagButton(qId) {
    const flagged = state.flaggedIds.includes(qId);
    const btn = $('btnFlagQ');
    btn.classList.toggle('flagged', flagged);
    btn.textContent = flagged ? '★ Flagged' : '☆ Flag';
  }

  function renderMcqOptions(q) {
    const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
    let savedResp = session.isStrictExam ? session.responses[q.id] : null;
    let displayOpts;

    if (savedResp && savedResp.displayOpts) {
      displayOpts = savedResp.displayOpts;
    } else {
      const sourceOpts = state.settings.shuffleOptions ? shuffle(q.options) : q.options.slice();
      displayOpts = sourceOpts.map((opt, idx) => ({
        displayLabel: LETTERS[idx],
        origLabel: opt.label,
        text: opt.text,
        mostVoted: opt.mostVoted
      }));
      if (session.isStrictExam) {
        session.responses[q.id] = { displayOpts, selectedOrig: [] };
        savedResp = session.responses[q.id];
      }
    }

    const selectedSet = new Set(savedResp ? savedResp.selectedOrig : []);
    session.currentRendered = {
      type: q.type,
      displayOpts,
      selectedOrig: selectedSet,
      eliminatedOrig: new Set()
    };

    const list = $('optionsList');
    list.innerHTML = '';
    displayOpts.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn' + (selectedSet.has(opt.origLabel) ? ' selected' : '');
      btn.dataset.orig = opt.origLabel;
      btn.innerHTML = `
        <span class="opt-key">${opt.displayLabel}</span>
        <span class="opt-text">${escapeHtml(opt.text)}</span>
      `;
      btn.addEventListener('click', () => handleOptionClick(opt.origLabel));
      list.appendChild(btn);
    });
  }

  function handleOptionClick(origLabel) {
    if (session.answered) return;
    const cur = session.currentRendered;
    if (cur.eliminatedOrig.has(origLabel)) return;

    const q = session.deck[session.idx];
    AudioFX.click();

    if (session.isStrictExam) {
      if (q.type === 'single') {
        cur.selectedOrig = new Set([origLabel]);
      } else {
        if (cur.selectedOrig.has(origLabel)) {
          cur.selectedOrig.delete(origLabel);
        } else {
          cur.selectedOrig.add(origLabel);
        }
      }
      session.responses[q.id].selectedOrig = Array.from(cur.selectedOrig);
      document.querySelectorAll('#optionsList .option-btn').forEach((btn) => {
        btn.classList.toggle('selected', cur.selectedOrig.has(btn.dataset.orig));
      });
      updateArenaHud();
      return;
    }

    if (q.type === 'single') {
      cur.selectedOrig = new Set([origLabel]);
      submitAnswer();
    } else {
      if (cur.selectedOrig.has(origLabel)) {
        cur.selectedOrig.delete(origLabel);
      } else {
        cur.selectedOrig.add(origLabel);
      }
      document.querySelectorAll('#optionsList .option-btn').forEach((btn) => {
        btn.classList.toggle('selected', cur.selectedOrig.has(btn.dataset.orig));
      });
      $('btnSubmitAnswer').textContent = `Check Answer (${cur.selectedOrig.size} / ${q.chooseCount})`;
    }
  }

  // -------------------- Drag & Drop Interactive Board --------------------
  function cleanupPointerDrag() {
    if (!activePointerDrag) return;
    window.removeEventListener('pointermove', activePointerDrag.onMove);
    window.removeEventListener('pointerup', activePointerDrag.onUp);
    window.removeEventListener('pointercancel', activePointerDrag.onCancel);
    window.removeEventListener('blur', activePointerDrag.onCancel);
    if (activePointerDrag.ghostEl && activePointerDrag.ghostEl.parentNode) {
      activePointerDrag.ghostEl.parentNode.removeChild(activePointerDrag.ghostEl);
    }
    if (activePointerDrag.chipEl) {
      activePointerDrag.chipEl.classList.remove('is-dragging-source');
    }
    document.querySelectorAll('.dd-slot-row.drag-over, .dd-dropzone.drag-over, .dd-bank.drag-over').forEach((el) => {
      el.classList.remove('drag-over');
    });
    activePointerDrag = null;
  }

  function renderDragDrop(q) {
    cleanupPointerDrag();
    let savedResp = session.isStrictExam ? session.responses[q.id] : null;
    if (savedResp && savedResp.pairs) {
      session.currentRendered = {
        type: 'dragdrop',
        pairs: savedResp.pairs,
        bankOrder: savedResp.bankOrder,
        slots: savedResp.slots.slice(),
        lockedSlots: new Set(),
        pickedItem: null,
        pickedFromSlot: null
      };
      redrawDragDrop(savedResp.bankOrder);
      return;
    }

    const shuffledItems = shuffle(q.dragItems);
    const shuffledPairs = shuffle(q.pairs);

    session.currentRendered = {
      type: 'dragdrop',
      pairs: shuffledPairs,
      bankOrder: shuffledItems,
      slots: new Array(shuffledPairs.length).fill(null),
      lockedSlots: new Set(),
      pickedItem: null,
      pickedFromSlot: null
    };

    if (session.isStrictExam) {
      session.responses[q.id] = {
        pairs: shuffledPairs,
        bankOrder: shuffledItems,
        slots: session.currentRendered.slots.slice()
      };
    }

    redrawDragDrop(shuffledItems);
  }

  function syncStrictDragDropState() {
    if (!session || !session.isStrictExam) return;
    const q = session.deck[session.idx];
    const cur = session.currentRendered;
    if (q && q.type === 'dragdrop' && cur) {
      session.responses[q.id] = {
        pairs: cur.pairs,
        bankOrder: cur.bankOrder,
        slots: cur.slots.slice()
      };
      updateArenaHud();
    }
  }

  function redrawDragDrop(bankOrdering = null) {
    cleanupPointerDrag();
    const q = session.deck[session.idx];
    const cur = session.currentRendered;
    const order = bankOrdering || cur.bankOrder || q.dragItems;
    const placedSet = new Set(cur.slots.filter(Boolean));
    const bankItems = order.filter((item) => !placedSet.has(item));

    const bankEl = $('ddBank');
    bankEl.innerHTML = '';
    if (bankItems.length === 0) {
      const emptyHint = document.createElement('div');
      emptyHint.className = 'dd-bank-empty';
      emptyHint.textContent = 'All items placed — click or drag an item back here to remove it';
      bankEl.appendChild(emptyHint);
    } else {
      bankItems.forEach((item) => {
        bankEl.appendChild(makeChipEl(item, null));
      });
    }

    bankEl.onclick = () => {
      if (session.answered) return;
      if (cur.pickedFromSlot !== null && !cur.lockedSlots.has(cur.pickedFromSlot)) {
        cur.slots[cur.pickedFromSlot] = null;
        cur.pickedItem = null;
        cur.pickedFromSlot = null;
        AudioFX.click();
        syncStrictDragDropState();
        redrawDragDrop();
      }
    };

    const slotsEl = $('ddSlots');
    slotsEl.innerHTML = '';
    cur.pairs.forEach((pair, slotIdx) => {
      const row = document.createElement('div');
      row.className = 'dd-slot-row';
      row.dataset.slot = String(slotIdx);

      const dz = document.createElement('div');
      dz.className = 'dd-dropzone';
      const placed = cur.slots[slotIdx];
      if (placed) {
        dz.appendChild(makeChipEl(placed, slotIdx));
      } else {
        dz.textContent = 'Drop or click here';
      }

      row.addEventListener('click', (e) => {
        if (session.answered || cur.lockedSlots.has(slotIdx)) return;
        if (cur.pickedItem) {
          e.stopPropagation();
          placeIntoSlot(cur.pickedItem, cur.pickedFromSlot, slotIdx);
        } else if (cur.slots[slotIdx] && e.target === dz) {
          cur.slots[slotIdx] = null;
          AudioFX.click();
          syncStrictDragDropState();
          redrawDragDrop();
        }
      });

      const desc = document.createElement('div');
      desc.className = 'dd-target-desc';
      desc.textContent = pair.target;

      row.appendChild(dz);
      row.appendChild(desc);
      slotsEl.appendChild(row);
    });
  }

  function pointInRect(x, y, rect) {
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  }

  function makeChipEl(itemText, slotIdx) {
    const cur = session.currentRendered;
    const chip = document.createElement('div');
    chip.className = 'dd-chip';
    if (cur.pickedItem === itemText) chip.classList.add('active-pick');
    chip.textContent = itemText;
    const isLocked = slotIdx !== null && cur.lockedSlots.has(slotIdx);

    chip.addEventListener('dragstart', (e) => e.preventDefault());

    chip.addEventListener('pointerdown', (e) => {
      if (session.answered || isLocked) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      cleanupPointerDrag();
      const rect = chip.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;

      const drag = {
        chipEl: chip,
        ghostEl: null,
        started: false,
        hoveredSlot: null,
        hoveredBank: false,
        onMove: null,
        onUp: null,
        onCancel: null
      };

      const updateDropHighlights = (clientX, clientY) => {
        let matchedSlot = null;
        document.querySelectorAll('#ddSlots .dd-slot-row').forEach((rowEl) => {
          const sIdx = parseInt(rowEl.dataset.slot, 10);
          const locked = cur.lockedSlots.has(sIdx);
          const hit = !locked && pointInRect(clientX, clientY, rowEl.getBoundingClientRect());
          rowEl.classList.toggle('drag-over', hit);
          const dzEl = rowEl.querySelector('.dd-dropzone');
          if (dzEl) dzEl.classList.toggle('drag-over', hit);
          if (hit) matchedSlot = sIdx;
        });

        const bankEl = $('ddBank');
        const hitBank = slotIdx !== null && matchedSlot === null && pointInRect(clientX, clientY, bankEl.getBoundingClientRect());
        bankEl.classList.toggle('drag-over', hitBank);

        drag.hoveredSlot = matchedSlot;
        drag.hoveredBank = hitBank;
      };

      drag.onMove = (ev) => {
        const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
        if (!drag.started && dist > 5) {
          drag.started = true;
          chip.classList.add('is-dragging-source');
          const ghost = chip.cloneNode(true);
          ghost.classList.remove('is-dragging-source', 'active-pick');
          ghost.classList.add('dd-drag-ghost');
          ghost.style.width = `${rect.width}px`;
          ghost.style.left = `${ev.clientX - offsetX}px`;
          ghost.style.top = `${ev.clientY - offsetY}px`;
          document.body.appendChild(ghost);
          drag.ghostEl = ghost;
        }
        if (drag.started) {
          ev.preventDefault();
          drag.ghostEl.style.left = `${ev.clientX - offsetX}px`;
          drag.ghostEl.style.top = `${ev.clientY - offsetY}px`;
          updateDropHighlights(ev.clientX, ev.clientY);
        }
      };

      drag.onUp = (ev) => {
        if (drag.started) {
          updateDropHighlights(ev.clientX, ev.clientY);
          const targetSlot = drag.hoveredSlot;
          const hitBank = drag.hoveredBank;
          cleanupPointerDrag();
          suppressNextChipClick = true;
          setTimeout(() => { suppressNextChipClick = false; }, 80);

          if (targetSlot !== null && !cur.lockedSlots.has(targetSlot)) {
            placeIntoSlot(itemText, slotIdx, targetSlot);
          } else if (hitBank && slotIdx !== null && !cur.lockedSlots.has(slotIdx)) {
            cur.slots[slotIdx] = null;
            cur.pickedItem = null;
            cur.pickedFromSlot = null;
            AudioFX.click();
            syncStrictDragDropState();
            redrawDragDrop();
          }
        } else {
          cleanupPointerDrag();
        }
      };

      drag.onCancel = () => {
        cleanupPointerDrag();
      };

      activePointerDrag = drag;
      window.addEventListener('pointermove', drag.onMove, { passive: false });
      window.addEventListener('pointerup', drag.onUp);
      window.addEventListener('pointercancel', drag.onCancel);
      window.addEventListener('blur', drag.onCancel);
    });

    chip.addEventListener('click', (e) => {
      if (suppressNextChipClick) {
        e.stopPropagation();
        return;
      }
      if (session.answered || isLocked) return;
      e.stopPropagation();
      AudioFX.click();
      if (cur.pickedItem === itemText) {
        if (slotIdx !== null) {
          cur.slots[slotIdx] = null;
        }
        cur.pickedItem = null;
        cur.pickedFromSlot = null;
      } else if (slotIdx !== null && cur.pickedItem) {
        placeIntoSlot(cur.pickedItem, cur.pickedFromSlot, slotIdx);
        return;
      } else {
        cur.pickedItem = itemText;
        cur.pickedFromSlot = slotIdx;
      }
      syncStrictDragDropState();
      redrawDragDrop();
    });

    return chip;
  }

  function placeIntoSlot(item, fromSlot, targetSlot) {
    const cur = session.currentRendered;
    if (cur.lockedSlots.has(targetSlot)) return;
    if (fromSlot !== null && cur.lockedSlots.has(fromSlot)) return;

    const existing = cur.slots[targetSlot];
    cur.slots[targetSlot] = item;
    if (fromSlot !== null) {
      cur.slots[fromSlot] = existing;
    }
    cur.pickedItem = null;
    cur.pickedFromSlot = null;
    AudioFX.click();
    syncStrictDragDropState();
    redrawDragDrop();
  }

  // -------------------- Exam / Review Navigator Modal --------------------
  function openExamNavModal() {
    if (!session || (!session.isStrictExam && !session.isReviewMode)) return;
    navFilter = 'all';
    document.querySelectorAll('#navFilterPills .chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.nfilter === 'all');
    });
    renderExamNavGrid();
    $('modalExamNav').classList.remove('hidden');
  }

  function renderExamNavGrid() {
    const isRev = Boolean(session.isReviewMode);
    const legendEl = $('navLegend');
    const allChip = document.querySelector('#navFilterPills [data-nfilter="all"]');
    const unansChip = document.querySelector('#navFilterPills [data-nfilter="unanswered"]');
    const corrChip = document.querySelector('#navFilterPills [data-nfilter="correct"]');
    const missChip = document.querySelector('#navFilterPills [data-nfilter="missed"]');

    if (isRev) {
      $('examNavTitle').textContent = 'Review Question Navigator';
      legendEl.innerHTML = `
        <span><i class="leg-dot current"></i> Current</span>
        <span><i class="leg-dot answered"></i> Correct</span>
        <span><i class="leg-dot missed"></i> Incorrect</span>
        <span><i class="leg-dot flagged"></i> Flagged</span>
      `;
      allChip.textContent = `All (${session.reviewIndices.length})`;
      unansChip.style.display = 'none';
      corrChip.style.display = '';
      missChip.style.display = '';
      $('examSubmitWarn').classList.add('hidden');
      $('btnConfirmSubmitExam').classList.add('hidden');
      $('btnCancelSubmit').textContent = 'Close Grid';

      const corrCount = session.reviewIndices.filter((hi) => session.history[hi].isCorrect).length;
      const missCount = session.reviewIndices.length - corrCount;
      const flagCount = session.reviewIndices.filter((hi) => state.flaggedIds.includes(session.history[hi].id)).length;
      $('examNavSummary').textContent = `${corrCount} correct · ${missCount} missed · ${flagCount} flagged`;

      const grid = $('examNavGrid');
      grid.innerHTML = '';
      session.reviewIndices.forEach((histIdx, revPos) => {
        const h = session.history[histIdx];
        const flagged = state.flaggedIds.includes(h.id);
        if (navFilter === 'correct' && !h.isCorrect) return;
        if (navFilter === 'missed' && h.isCorrect) return;
        if (navFilter === 'flagged' && !flagged) return;

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'nav-cell';
        if (revPos === session.reviewPos) cell.classList.add('current');
        else cell.classList.add(h.isCorrect ? 'answered' : 'review-miss');
        if (flagged) cell.classList.add('flagged');

        cell.innerHTML = `${histIdx + 1}${flagged ? '<span class="nav-flag-star">★</span>' : ''}`;
        cell.title = `Q #${histIdx + 1} (Exam #${h.id} · ${h.isCorrect ? 'Correct' : 'Incorrect'})`;
        cell.addEventListener('click', () => {
          session.reviewPos = revPos;
          $('modalExamNav').classList.add('hidden');
          AudioFX.click();
          renderReviewQuestion();
        });
        grid.appendChild(cell);
      });
      return;
    }

    $('examNavTitle').textContent = `Exam Question Navigator (1–${session.deck.length})`;
    legendEl.innerHTML = `
      <span><i class="leg-dot current"></i> Current</span>
      <span><i class="leg-dot answered"></i> Answered</span>
      <span><i class="leg-dot flagged"></i> Flagged</span>
      <span><i class="leg-dot blank"></i> Unanswered</span>
    `;
    allChip.textContent = `All (${session.deck.length})`;
    unansChip.style.display = '';
    corrChip.style.display = 'none';
    missChip.style.display = 'none';
    $('btnConfirmSubmitExam').classList.remove('hidden');
    $('btnCancelSubmit').textContent = 'Continue Reviewing';

    const total = session.deck.length;
    const answeredCount = getStrictAnsweredCount();
    const unansweredCount = total - answeredCount;
    const flaggedInExam = session.deck.filter((q) => state.flaggedIds.includes(q.id)).length;

    $('examNavSummary').textContent = `${answeredCount} of ${total} answered · ${unansweredCount} blank · ${flaggedInExam} flagged`;

    const warnEl = $('examSubmitWarn');
    if (unansweredCount > 0 || flaggedInExam > 0) {
      warnEl.classList.remove('hidden');
      warnEl.textContent = `Heads up: ${unansweredCount} unanswered and ${flaggedInExam} flagged question(s).`;
    } else {
      warnEl.classList.add('hidden');
    }

    const grid = $('examNavGrid');
    grid.innerHTML = '';

    session.deck.forEach((q, idx) => {
      const answered = isQuestionAnsweredInStrict(q);
      const flagged = state.flaggedIds.includes(q.id);
      if (navFilter === 'unanswered' && answered) return;
      if (navFilter === 'flagged' && !flagged) return;

      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'nav-cell';
      if (idx === session.idx) cell.classList.add('current');
      else if (answered) cell.classList.add('answered');
      if (flagged) cell.classList.add('flagged');

      cell.innerHTML = `${idx + 1}${flagged ? '<span class="nav-flag-star">★</span>' : ''}`;
      cell.title = `Question ${idx + 1} (Exam #${q.id} · Domain ${getDomainNum(q)})`;
      cell.addEventListener('click', () => {
        session.idx = idx;
        $('modalExamNav').classList.add('hidden');
        AudioFX.click();
        renderCurrentQuestion();
      });
      grid.appendChild(cell);
    });
  }

  function finalizeStrictExam(reasonHeadline = 'CIS-DF Mock Exam Graded') {
    stopTimer();
    session.isStrictExam = false;
    $('modalExamNav').classList.add('hidden');

    session.history = [];
    let correctCount = 0;

    session.deck.forEach((q) => {
      const resp = session.responses[q.id];
      let isCorrect = false;
      let userSummary = 'Unanswered';
      let keySummary = '';

      if (q.type === 'dragdrop') {
        const pairs = (resp && resp.pairs) ? resp.pairs : q.pairs;
        const slots = (resp && resp.slots) ? resp.slots : new Array(pairs.length).fill(null);
        let matches = 0;
        pairs.forEach((p, idx) => {
          if (slots[idx] === p.item) matches++;
        });
        isCorrect = matches === pairs.length;
        userSummary = slots.some((s) => s !== null) ? `${matches}/${pairs.length} matched` : 'Unanswered';
        keySummary = pairs.map((p) => `${p.item} → ${p.target}`).join(' | ');
      } else {
        const sel = (resp && resp.selectedOrig) ? resp.selectedOrig.slice().sort().join('') : '';
        const officialAns = q.answer.split('').sort().join('');
        const topVote = getTopCommunityOption(q);
        const topVoteSorted = topVote ? topVote.split('').sort().join('') : null;

        isCorrect = Boolean(sel) && (
          sel === officialAns ||
          (state.settings.acceptCommunity && topVoteSorted && sel === topVoteSorted)
        );
        userSummary = sel || 'Unanswered';
        keySummary = q.answer;
      }

      if (isCorrect) {
        correctCount++;
        if (!state.masteredIds.includes(q.id)) state.masteredIds.push(q.id);
        state.missedIds = state.missedIds.filter((id) => id !== q.id);
      } else {
        if (!state.missedIds.includes(q.id)) state.missedIds.push(q.id);
      }

      session.history.push({
        id: q.id,
        domainNum: getDomainNum(q),
        objCode: q.blueprintObj || '',
        question: q.question,
        isCorrect,
        userSummary,
        keySummary
      });
    });

    const pct = session.deck.length ? Math.round((correctCount / session.deck.length) * 100) : 0;
    const passed = pct >= EXAM_PASS_PCT;
    const xpGain = correctCount * 25 + (session.deck.length - correctCount) * 5 + (passed ? 200 : 0);
    state.xp += xpGain;
    session.score = pct;
    if (pct > (state.bestScores.examPct || 0)) {
      state.bestScores.examPct = pct;
    }
    saveState();

    finishSession(reasonHeadline, {
      isExamReport: true,
      correctCount,
      total: session.deck.length,
      pct,
      passed,
      timeUsedSec: session.maxTime - (session.timeLeft || 0),
      xpGain
    });
  }

  // -------------------- Instant Grading & Feedback (Arcade / Survival / Blitz / Coach / Study) --------------------
  function submitAnswer() {
    if (session.answered || session.isStrictExam) return;
    const q = session.deck[session.idx];
    const cur = session.currentRendered;

    if (q.type === 'multi' && cur.selectedOrig.size === 0) {
      $('questionStage').classList.add('shake');
      return;
    }

    if (q.type === 'dragdrop' && cur.slots.every((s) => s === null)) {
      $('questionStage').classList.add('shake');
      return;
    }

    session.answered = true;
    const elapsedSec = (Date.now() - session.questionStartAt) / 1000;
    let isCorrect = false;
    let userSummary = '';
    let keySummary = '';

    if (q.type === 'dragdrop') {
      let matches = 0;
      const rows = document.querySelectorAll('#ddSlots .dd-slot-row');
      cur.pairs.forEach((pair, idx) => {
        const placed = cur.slots[idx];
        const ok = placed === pair.item;
        if (ok) matches++;
        const row = rows[idx];
        row.classList.add(ok ? 'slot-correct' : 'slot-wrong');
        if (!ok) {
          const note = document.createElement('div');
          note.className = 'dd-correction';
          note.textContent = `Correct match: ${pair.item}`;
          row.appendChild(note);
        }
      });
      isCorrect = matches === cur.pairs.length;
      userSummary = `${matches}/${cur.pairs.length} matched`;
      keySummary = cur.pairs.map((p) => `${p.item} → ${p.target}`).join(' | ');
    } else {
      const userAns = Array.from(cur.selectedOrig).sort().join('');
      const officialAns = q.answer.split('').sort().join('');
      const topVote = getTopCommunityOption(q);
      const topVoteSorted = topVote ? topVote.split('').sort().join('') : null;

      isCorrect = userAns === officialAns || (state.settings.acceptCommunity && topVoteSorted && userAns === topVoteSorted);

      const officialSet = new Set(q.answer.split(''));
      document.querySelectorAll('#optionsList .option-btn').forEach((btn) => {
        const orig = btn.dataset.orig;
        btn.disabled = true;
        const picked = cur.selectedOrig.has(orig);
        const inKey = officialSet.has(orig);
        if (inKey && picked) {
          btn.classList.add('correct');
        } else if (inKey && !picked) {
          btn.classList.add(q.type === 'multi' ? 'missed-key' : 'correct');
        } else if (!inKey && picked) {
          btn.classList.add('wrong');
        }
      });

      const mapDisplay = (origChars) =>
        origChars
          .split('')
          .map((o) => {
            const found = cur.displayOpts.find((d) => d.origLabel === o);
            return found ? found.displayLabel : o;
          })
          .join('');

      userSummary = mapDisplay(userAns);
      keySummary = state.settings.shuffleOptions
        ? `${mapDisplay(q.answer)} (Exam key: ${q.answer})`
        : q.answer;
    }

    let pointsGained = 0;
    let xpGained = 0;
    let bonusMsg = '';

    if (isCorrect) {
      session.streak++;
      session.bestStreak = Math.max(session.bestStreak, session.streak);
      const mult = getMultiplier(session.streak);
      const basePts = q.type === 'dragdrop' ? 180 : q.type === 'multi' ? 130 : 100;
      const speedBonus = session.mode === 'blitz' && elapsedSec <= 6 ? 50 : 0;
      pointsGained = basePts * mult + speedBonus;
      xpGained = q.type === 'dragdrop' ? 35 : 20;
      session.score += pointsGained;
      state.xp += xpGained;

      if (session.mode === 'blitz') {
        session.timeLeft += 3;
        updateTimerDisplay();
        bonusMsg = speedBonus ? ' (+3s & Speed Bonus!)' : ' (+3s)';
      }
      if (session.mode === 'survival' && session.streak % 7 === 0 && session.hearts < 3) {
        session.hearts++;
        bonusMsg = ' (+1 Heart Restored!)';
      }
      if (session.streak > 0 && session.streak % 5 === 0 && (session.mode === 'arcade' || session.mode === 'survival' || session.mode === 'exam_coach')) {
        session.powerups.fifty++;
        bonusMsg = ' (+1 ✂️ 50/50 Charge!)';
      }

      if (!state.masteredIds.includes(q.id)) state.masteredIds.push(q.id);
      state.missedIds = state.missedIds.filter((id) => id !== q.id);

      AudioFX.correct(session.streak);
      if (session.streak >= 5 && session.streak % 5 === 0) spawnConfetti(20);
    } else {
      session.streak = 0;
      xpGained = 5;
      state.xp += xpGained;
      if (!state.missedIds.includes(q.id)) state.missedIds.push(q.id);
      if (session.mode === 'survival') {
        session.hearts = Math.max(0, session.hearts - 1);
      } else if (session.mode === 'blitz') {
        session.timeLeft = Math.max(0, session.timeLeft - 4);
        updateTimerDisplay();
        bonusMsg = ' (-4s)';
      }
      $('questionStage').classList.add('shake');
      AudioFX.wrong();
    }

    saveState();
    if (q.type === 'dragdrop') {
      session.responses[q.id] = {
        pairs: cur.pairs,
        bankOrder: cur.bankOrder,
        slots: cur.slots.slice()
      };
    } else {
      session.responses[q.id] = {
        displayOpts: cur.displayOpts,
        selectedOrig: Array.from(cur.selectedOrig)
      };
    }
    session.history.push({
      id: q.id,
      domainNum: getDomainNum(q),
      objCode: q.blueprintObj || '',
      question: q.question,
      isCorrect,
      userSummary,
      keySummary
    });

    const fb = $('feedbackBanner');
    fb.classList.remove('hidden', 'fb-ok', 'fb-bad');
    fb.classList.add(isCorrect ? 'fb-ok' : 'fb-bad');
    $('fbTitle').textContent = isCorrect
      ? `✅ Correct!${session.streak >= 3 ? ` ${session.streak}x Streak!` : ''}${bonusMsg}`
      : `❌ Not quite${bonusMsg}`;
    $('fbPoints').textContent = isCorrect ? `+${pointsGained} pts · +${xpGained} XP` : `+${xpGained} XP`;

    if (q.type === 'dragdrop') {
      $('fbAnswerLine').textContent = isCorrect
        ? 'All items matched accurately!'
        : 'Check the highlighted slots above for the exact correct pairings.';
    } else {
      $('fbAnswerLine').innerHTML = `<strong>Official Answer:</strong> ${escapeHtml(keySummary)}`;
    }

    const fbVotes = $('fbVotes');
    fbVotes.innerHTML = '';
    if (state.settings.showVotes && ((q.votes && q.votes.length) || q.discussionCount)) {
      if (q.votes && q.votes.length) {
        q.votes.forEach((v) => {
          const pill = document.createElement('span');
          pill.className = 'vote-pill';
          pill.textContent = `Community ${v.option}: ${v.pct}%`;
          fbVotes.appendChild(pill);
        });
      }
      if (q.discussionCount) {
        const disc = document.createElement('span');
        disc.className = 'vote-pill';
        disc.textContent = `💬 ${q.discussionCount} ExamTopics comments`;
        fbVotes.appendChild(disc);
      }
    }

    $('btnSubmitAnswer').classList.add('hidden');
    $('btnNextQuestion').classList.remove('hidden');

    if (session.mode === 'survival' && session.hearts <= 0) {
      $('btnNextQuestion').textContent = 'View Final Results →';
    } else if (session.idx >= session.deck.length - 1) {
      $('btnNextQuestion').textContent = 'Finish Run →';
    } else {
      $('btnNextQuestion').textContent = 'Next Question →';
    }

    updateArenaHud();
  }

  function advanceQuestion() {
    if (!session) return;
    if ((session.mode === 'survival' && session.hearts <= 0) || (session.mode === 'blitz' && session.timeLeft <= 0)) {
      finishSession(session.mode === 'survival' ? 'CMDB Core Crashed (0 Hearts)' : 'Time Up!');
      return;
    }
    if (session.idx >= session.deck.length - 1) {
      if (session.mode === 'exam_coach') {
        const correctCount = session.history.filter((h) => h.isCorrect).length;
        const pct = Math.round((correctCount / session.deck.length) * 100);
        if (pct > (state.bestScores.examPct || 0)) {
          state.bestScores.examPct = pct;
          saveState();
        }
        finishSession('CIS-DF Coach Exam Complete!', {
          isExamReport: true,
          correctCount,
          total: session.deck.length,
          pct,
          passed: pct >= EXAM_PASS_PCT,
          timeUsedSec: session.maxTime - (session.timeLeft || 0),
          xpGain: session.history.reduce((s, h) => s + (h.isCorrect ? 20 : 5), 0)
        });
      } else {
        finishSession('Quest Complete!');
      }
      return;
    }
    session.idx++;
    AudioFX.click();
    renderCurrentQuestion();
  }

  // -------------------- Power-Ups --------------------
  function use5050() {
    if (!session || session.answered || session.isStrictExam || session.powerups.fifty <= 0) return;
    const q = session.deck[session.idx];
    const cur = session.currentRendered;

    if (q.type === 'dragdrop') {
      const openIdx = cur.pairs.findIndex((p, i) => cur.slots[i] !== p.item && !cur.lockedSlots.has(i));
      if (openIdx < 0) return;
      const correctItem = cur.pairs[openIdx].item;
      const prevSlot = cur.slots.indexOf(correctItem);
      if (prevSlot >= 0) cur.slots[prevSlot] = null;
      cur.slots[openIdx] = correctItem;
      cur.lockedSlots.add(openIdx);
      cur.pickedItem = null;
      cur.pickedFromSlot = null;
      redrawDragDrop();
    } else {
      const keySet = new Set(q.answer.split(''));
      const wrongAvailable = cur.displayOpts.filter(
        (o) => !keySet.has(o.origLabel) && !cur.eliminatedOrig.has(o.origLabel)
      );
      if (wrongAvailable.length === 0) return;
      const toRemove = Math.max(1, Math.floor(wrongAvailable.length / 2));
      shuffle(wrongAvailable)
        .slice(0, toRemove)
        .forEach((o) => {
          cur.eliminatedOrig.add(o.origLabel);
          cur.selectedOrig.delete(o.origLabel);
        });
      document.querySelectorAll('#optionsList .option-btn').forEach((btn) => {
        if (cur.eliminatedOrig.has(btn.dataset.orig)) {
          btn.classList.add('eliminated');
          btn.classList.remove('selected');
        }
      });
      if (q.type === 'multi') {
        $('btnSubmitAnswer').textContent = `Check Answer (${cur.selectedOrig.size} / ${q.chooseCount})`;
      }
    }

    session.powerups.fifty--;
    AudioFX.powerup();
    updateArenaHud();
  }

  function useOracle() {
    if (!session || session.answered || session.isStrictExam || session.powerups.oracle <= 0) return;
    const q = session.deck[session.idx];
    const box = $('oracleBox');
    box.classList.remove('hidden');

    if (q.type === 'dragdrop') {
      const cur = session.currentRendered;
      const hintIdx = cur.pairs.findIndex((p, i) => cur.slots[i] !== p.item);
      if (hintIdx >= 0) {
        box.innerHTML = `📊 <strong>Oracle Hint:</strong> "<em>${escapeHtml(cur.pairs[hintIdx].target)}</em>" pairs with <strong>${escapeHtml(cur.pairs[hintIdx].item)}</strong>.`;
      }
    } else if (q.votes && q.votes.length > 0) {
      const voteText = q.votes.map((v) => `<strong>${v.option}</strong> (${v.pct}%)`).join(', ');
      box.innerHTML = `📊 <strong>Community Poll Oracle:</strong> ExamTopics voters say ${voteText}.`;
    } else {
      const firstKey = q.answer[0];
      box.innerHTML = `📊 <strong>Oracle Hint:</strong> No public vote split recorded — at least one correct option includes <strong>${escapeHtml(firstKey)}</strong>.`;
    }

    session.powerups.oracle--;
    AudioFX.powerup();
    updateArenaHud();
  }

  function useShieldSkip() {
    if (!session || session.answered || session.isStrictExam || session.powerups.shield <= 0) return;
    session.powerups.shield--;
    AudioFX.powerup();
    const q = session.deck[session.idx];
    const cur = session.currentRendered;
    if (q.type === 'dragdrop' && cur) {
      session.responses[q.id] = { pairs: cur.pairs, bankOrder: cur.bankOrder, slots: cur.slots.slice() };
    } else if (cur) {
      session.responses[q.id] = { displayOpts: cur.displayOpts, selectedOrig: [] };
    }
    session.history.push({
      id: q.id,
      domainNum: getDomainNum(q),
      objCode: q.blueprintObj || '',
      question: q.question,
      isCorrect: true,
      userSummary: 'Skipped (Shield)',
      keySummary: q.type === 'dragdrop' ? 'Drag & Drop' : q.answer
    });
    if (session.idx >= session.deck.length - 1) {
      finishSession('Quest Complete!');
    } else {
      session.idx++;
      renderCurrentQuestion();
    }
  }

  // -------------------- Run History & Test Comparison --------------------
  const MAX_RUN_HISTORY = 50;

  function formatRunDate(isoStr) {
    try {
      const d = new Date(isoStr);
      return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function formatSigned(val, unit = '') {
    if (val > 0) return `+${val}${unit}`;
    if (val < 0) return `−${Math.abs(val)}${unit}`;
    return `0${unit}`;
  }

  function recordSessionRun(headline, examMeta, total, correctCount, acc, runXp) {
    if (!session || total <= 0) return null;
    if (session.recordedInHistory && session.runRecord) return session.runRecord;

    const timeUsedSec = examMeta
      ? examMeta.timeUsedSec
      : Math.max(1, Math.round((Date.now() - (session.startedAt || Date.now())) / 1000));
    const answeredCount = session.history.filter((h) => h.userSummary !== 'Unanswered').length;

    const domains = {};
    DOMAINS.forEach((d) => {
      const items = session.history.filter((h) => h.domainNum === d.num);
      const ok = items.filter((h) => h.isCorrect).length;
      domains[d.num] = {
        correct: ok,
        total: items.length,
        pct: items.length ? Math.round((ok / items.length) * 100) : null
      };
    });

    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      mode: session.mode,
      modeLabel: $('arenaModeTag').textContent || session.mode.toUpperCase(),
      isExam: Boolean(examMeta),
      headline,
      correctCount,
      answeredCount,
      total,
      accuracy: acc,
      score: session.score,
      passed: examMeta ? examMeta.passed : null,
      timeUsedSec,
      xpGain: runXp,
      bestStreak: session.bestStreak,
      domains,
      questionResults: session.history.map((h) => ({ id: h.id, ok: h.isCorrect ? 1 : 0 }))
    };

    state.runHistory = [record, ...state.runHistory].slice(0, MAX_RUN_HISTORY);
    session.recordedInHistory = true;
    session.runRecord = record;
    return record;
  }

  function getPriorCandidateRuns(targetRun, allRuns = state.runHistory) {
    const older = allRuns.filter((r) => r.id !== targetRun.id);
    return older.slice().sort((a, b) => {
      const aMatch = targetRun.isExam ? (a.isExam ? 1 : 0) : (a.mode === targetRun.mode ? 1 : 0);
      const bMatch = targetRun.isExam ? (b.isExam ? 1 : 0) : (b.mode === targetRun.mode ? 1 : 0);
      if (aMatch !== bMatch) return bMatch - aMatch;
      return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
    });
  }

  function findDefaultBaselineRun(targetRun, allRuns = state.runHistory) {
    const candidates = getPriorCandidateRuns(targetRun, allRuns);
    return candidates.length ? candidates[0] : null;
  }

  function computeRunComparison(currentRun, prevRun) {
    const accDelta = currentRun.accuracy - prevRun.accuracy;
    const correctDelta = currentRun.correctCount - prevRun.correctCount;
    const curSecPerQ = Math.round(currentRun.timeUsedSec / Math.max(1, currentRun.answeredCount || currentRun.total));
    const prevSecPerQ = Math.round(prevRun.timeUsedSec / Math.max(1, prevRun.answeredCount || prevRun.total));
    const timeDelta = currentRun.timeUsedSec - prevRun.timeUsedSec;
    const paceDelta = curSecPerQ - prevSecPerQ;

    const domainRows = DOMAINS.map((d) => {
      const curD = (currentRun.domains && currentRun.domains[d.num]) || { correct: 0, total: 0, pct: null };
      const prevD = (prevRun.domains && prevRun.domains[d.num]) || { correct: 0, total: 0, pct: null };
      const deltaPct = curD.pct !== null && prevD.pct !== null ? curD.pct - prevD.pct : null;
      return { domain: d, cur: curD, prev: prevD, deltaPct };
    });

    const prevMap = new Map((prevRun.questionResults || []).map((q) => [q.id, q.ok === 1]));
    const improvedIds = [];
    const regressedIds = [];
    let unchangedRight = 0;
    let unchangedWrong = 0;
    (currentRun.questionResults || []).forEach((q) => {
      if (!prevMap.has(q.id)) return;
      const prevOk = prevMap.get(q.id);
      const curOk = q.ok === 1;
      if (!prevOk && curOk) improvedIds.push(q.id);
      else if (prevOk && !curOk) regressedIds.push(q.id);
      else if (curOk) unchangedRight++;
      else unchangedWrong++;
    });

    const comparableDomains = domainRows.filter((r) => r.deltaPct !== null);
    let topGain = null;
    let topDrop = null;
    comparableDomains.forEach((r) => {
      if (r.deltaPct > 0 && (!topGain || r.deltaPct > topGain.deltaPct)) topGain = r;
      if (r.deltaPct < 0 && (!topDrop || r.deltaPct < topDrop.deltaPct)) topDrop = r;
    });

    return {
      accDelta,
      correctDelta,
      curSecPerQ,
      prevSecPerQ,
      timeDelta,
      paceDelta,
      domainRows,
      topGain,
      topDrop,
      sharedCount: improvedIds.length + regressedIds.length + unchangedRight + unchangedWrong,
      improvedIds,
      regressedIds,
      unchangedRight,
      unchangedWrong
    };
  }

  function formatRunOptionLabel(run, indexLabel = '') {
    const scorePart = run.isExam ? `${run.accuracy}% (${run.correctCount}/${run.total})` : `${run.accuracy}% (${run.correctCount}/${run.total})`;
    const passPart = run.isExam ? (run.passed ? ' · PASS' : ' · NOT YET') : '';
    const prefix = indexLabel ? `${indexLabel} · ` : '';
    return `${prefix}${run.modeLabel} — ${scorePart}${passPart} · ${formatRunDate(run.timestamp)}`;
  }

  function renderComparisonPanel(containerEl, currentRun, baselineRun, candidateRuns, onSelectBaseline, onClose = null) {
    containerEl.innerHTML = '';

    if (!currentRun || !baselineRun) {
      containerEl.innerHTML = `
        <div class="compare-head">
          <div>
            <h3>Previous vs. Current Performance</h3>
            <p class="modal-sub">Track score, domain growth, pacing, and recurring question progress across tests</p>
          </div>
          ${onClose ? '<button type="button" class="btn btn-outline btn-xs" id="btnCloseCompareInline">Close</button>' : ''}
        </div>
        <div class="compare-empty">
          Complete at least one more exam or quiz run to compare your performance against a previous test.
        </div>
      `;
      if (onClose && containerEl.querySelector('#btnCloseCompareInline')) {
        containerEl.querySelector('#btnCloseCompareInline').addEventListener('click', onClose);
      }
      return;
    }

    const cmp = computeRunComparison(currentRun, baselineRun);
    const accBadgeCls = cmp.accDelta > 0 ? 'delta-up' : cmp.accDelta < 0 ? 'delta-down' : 'delta-flat';
    const accBadgeTxt = cmp.accDelta > 0
      ? `▲ +${cmp.accDelta}%${currentRun.total === baselineRun.total ? ` (${formatSigned(cmp.correctDelta, ' Qs')})` : ''}`
      : cmp.accDelta < 0
        ? `▼ −${Math.abs(cmp.accDelta)}%${currentRun.total === baselineRun.total ? ` (${formatSigned(cmp.correctDelta, ' Qs')})` : ''}`
        : '= No change (0%)';

    let outcomePrev = `${baselineRun.correctCount}/${baselineRun.total} (${baselineRun.accuracy}%)`;
    let outcomeCur = `${currentRun.correctCount}/${currentRun.total} (${currentRun.accuracy}%)`;
    let outcomeDeltaTxt = `${formatSigned(cmp.correctDelta, ' correct')}`;
    let outcomeCls = cmp.correctDelta > 0 ? 'delta-up' : cmp.correctDelta < 0 ? 'delta-down' : 'delta-flat';
    let outcomeLabel = 'Correct Answers';

    if (currentRun.isExam && baselineRun.isExam) {
      outcomeLabel = 'Certification Benchmark (70%)';
      outcomePrev = baselineRun.passed ? 'PASS' : 'NOT YET';
      outcomeCur = currentRun.passed ? 'PASS' : 'NOT YET';
      if (!baselineRun.passed && currentRun.passed) {
        outcomeDeltaTxt = '🎓 Cleared 70% Pass Target!';
        outcomeCls = 'delta-up';
      } else if (baselineRun.passed && !currentRun.passed) {
        outcomeDeltaTxt = '⚠️ Slipped below 70%';
        outcomeCls = 'delta-down';
      } else {
        outcomeDeltaTxt = currentRun.passed ? '✓ Maintained Pass' : `${70 - currentRun.accuracy}% away from 70%`;
        outcomeCls = currentRun.passed ? 'delta-up' : 'delta-flat';
      }
    } else if (!currentRun.isExam && !baselineRun.isExam && currentRun.mode === baselineRun.mode) {
      outcomeLabel = 'Arcade / Run Score';
      outcomePrev = baselineRun.score.toLocaleString();
      outcomeCur = currentRun.score.toLocaleString();
      const sDelta = currentRun.score - baselineRun.score;
      outcomeDeltaTxt = sDelta > 0 ? `▲ +${sDelta.toLocaleString()} pts` : sDelta < 0 ? `▼ −${Math.abs(sDelta).toLocaleString()} pts` : '= Tied score';
      outcomeCls = sDelta > 0 ? 'delta-up' : sDelta < 0 ? 'delta-down' : 'delta-flat';
    }

    const absTimeDiff = Math.abs(cmp.timeDelta);
    const timeBadgeTxt = cmp.timeDelta < 0
      ? `⚡ ${formatDuration(absTimeDiff)} faster (${cmp.paceDelta <= 0 ? `${cmp.paceDelta}s/Q` : `+${cmp.paceDelta}s/Q`})`
      : cmp.timeDelta > 0
        ? `⏱ +${formatDuration(absTimeDiff)} longer (${cmp.paceDelta >= 0 ? `+${cmp.paceDelta}s/Q` : `${cmp.paceDelta}s/Q`})`
        : '= Same duration';
    const timeBadgeCls = cmp.timeDelta < 0 ? 'delta-info' : cmp.timeDelta > 0 ? 'delta-flat' : 'delta-flat';

    const overlapHtml = cmp.sharedCount > 0
      ? `
        <div class="compare-kpi-pair">
          <span class="compare-prev-val">${cmp.sharedCount} shared Qs</span>
          <span class="compare-cur-val">${cmp.improvedIds.length} improved</span>
        </div>
        <span class="delta-badge ${cmp.improvedIds.length >= cmp.regressedIds.length ? 'delta-up' : 'delta-down'}">
          +${cmp.improvedIds.length} fixed · −${cmp.regressedIds.length} regressed
        </span>
        <div class="compare-sub-note">${cmp.unchangedRight} stayed right · ${cmp.unchangedWrong} missed twice</div>
      `
      : `
        <div class="compare-kpi-pair">
          <span class="compare-prev-val">${baselineRun.total} Qs</span>
          <span class="compare-cur-val">0 shared Qs</span>
        </div>
        <span class="delta-badge delta-flat">Disjoint question draw</span>
        <div class="compare-sub-note">Compare domain percentages below</div>
      `;

    const domRowsHtml = cmp.domainRows
      .filter((r) => r.cur.total > 0 || r.prev.total > 0)
      .map((r) => {
        const prevTxt = r.prev.total > 0 ? `${r.prev.correct}/${r.prev.total} (${r.prev.pct}%)` : '—';
        const curTxt = r.cur.total > 0 ? `<strong>${r.cur.correct}/${r.cur.total} (${r.cur.pct}%)</strong>` : '—';
        const dCls = r.deltaPct === null ? 'delta-flat' : r.deltaPct > 0 ? 'delta-up' : r.deltaPct < 0 ? 'delta-down' : 'delta-flat';
        const dTxt = r.deltaPct === null ? 'N/A' : r.deltaPct > 0 ? `▲ +${r.deltaPct}%` : r.deltaPct < 0 ? `▼ −${Math.abs(r.deltaPct)}%` : '0%';
        const prevBarW = r.prev.pct !== null ? r.prev.pct : 0;
        const curBarW = r.cur.pct !== null ? r.cur.pct : 0;
        return `
          <div class="compare-dom-row">
            <div class="compare-dom-name">${r.domain.num}. ${escapeHtml(r.domain.name)} <small>(${r.domain.weight}%)</small></div>
            <div class="compare-dual-bars" title="Grey: Previous (${prevTxt}) · Blue: Current">
              <div class="compare-bar-track"><div class="compare-bar-prev" style="width:${prevBarW}%"></div></div>
              <div class="compare-bar-track"><div class="compare-bar-cur" style="width:${curBarW}%"></div></div>
            </div>
            <div class="compare-dom-stat">Prev: ${prevTxt}</div>
            <div class="compare-dom-stat">Now: ${curTxt}</div>
            <div><span class="delta-badge ${dCls}">${dTxt}</span></div>
          </div>
        `;
      })
      .join('');

    const highlightPills = [];
    if (cmp.topGain) {
      highlightPills.push(`<span class="delta-badge delta-up">📈 Biggest Gain: ${escapeHtml(cmp.topGain.domain.name)} (+${cmp.topGain.deltaPct}%)</span>`);
    }
    if (cmp.topDrop) {
      highlightPills.push(`<span class="delta-badge delta-down">📉 Slipped Most: ${escapeHtml(cmp.topDrop.domain.name)} (−${Math.abs(cmp.topDrop.deltaPct)}%)</span>`);
    }

    containerEl.innerHTML = `
      <div class="compare-head">
        <div>
          <h3>Previous Test vs. Current Performance</h3>
          <p class="modal-sub">Comparing <strong>Current</strong> (${escapeHtml(currentRun.modeLabel)}, ${formatRunDate(currentRun.timestamp)}) vs <strong>Baseline</strong> (${escapeHtml(baselineRun.modeLabel)}, ${formatRunDate(baselineRun.timestamp)})</p>
        </div>
        <div class="compare-controls">
          <select class="mini-select" id="compareBaselineSelect" aria-label="Choose previous test baseline"></select>
          ${onClose ? '<button type="button" class="btn btn-outline btn-xs" id="btnCloseCompareInline">Hide</button>' : ''}
        </div>
      </div>

      <div class="compare-summary-grid">
        <div class="compare-kpi">
          <div class="compare-kpi-label">Accuracy</div>
          <div class="compare-kpi-pair">
            <span class="compare-prev-val">Prev ${baselineRun.accuracy}%</span>
            <span class="compare-cur-val">${currentRun.accuracy}%</span>
          </div>
          <span class="delta-badge ${accBadgeCls}">${accBadgeTxt}</span>
          <div class="compare-sub-note">${baselineRun.correctCount}/${baselineRun.total} → ${currentRun.correctCount}/${currentRun.total} correct</div>
        </div>

        <div class="compare-kpi">
          <div class="compare-kpi-label">${escapeHtml(outcomeLabel)}</div>
          <div class="compare-kpi-pair">
            <span class="compare-prev-val">Prev ${escapeHtml(outcomePrev)}</span>
            <span class="compare-cur-val">${escapeHtml(outcomeCur)}</span>
          </div>
          <span class="delta-badge ${outcomeCls}">${escapeHtml(outcomeDeltaTxt)}</span>
          <div class="compare-sub-note">XP: +${baselineRun.xpGain} vs +${currentRun.xpGain}</div>
        </div>

        <div class="compare-kpi">
          <div class="compare-kpi-label">Time &amp; Pace</div>
          <div class="compare-kpi-pair">
            <span class="compare-prev-val">Prev ${formatDuration(baselineRun.timeUsedSec)}</span>
            <span class="compare-cur-val">${formatDuration(currentRun.timeUsedSec)}</span>
          </div>
          <span class="delta-badge ${timeBadgeCls}">${escapeHtml(timeBadgeTxt)}</span>
          <div class="compare-sub-note">Avg pace: ${cmp.prevSecPerQ}s/Q → ${cmp.curSecPerQ}s/Q</div>
        </div>

        <div class="compare-kpi">
          <div class="compare-kpi-label">Repeated Questions</div>
          ${overlapHtml}
        </div>
      </div>

      <div class="compare-domain-wrap">
        <div class="compare-domain-title">Blueprint Domain Comparison (Grey top bar = Previous · Cyan bottom bar = Current)</div>
        <div class="compare-dom-list">${domRowsHtml}</div>
      </div>

      <div class="compare-highlights">
        <div class="compare-highlight-pills">${highlightPills.join('')}</div>
        ${cmp.regressedIds.length > 0 ? `<button type="button" class="btn btn-danger btn-xs" id="btnDrillRegressed">🩹 Drill Regressed (${cmp.regressedIds.length})</button>` : ''}
      </div>
    `;

    const selEl = containerEl.querySelector('#compareBaselineSelect');
    candidateRuns.forEach((run, i) => {
      const opt = document.createElement('option');
      opt.value = run.id;
      const comparableTag = (currentRun.isExam && run.isExam) || (!currentRun.isExam && run.mode === currentRun.mode)
        ? (i === 0 ? 'Previous Matching' : 'Matching')
        : 'Other';
      opt.textContent = formatRunOptionLabel(run, comparableTag);
      opt.selected = run.id === baselineRun.id;
      selEl.appendChild(opt);
    });
    selEl.addEventListener('change', () => onSelectBaseline(selEl.value));

    if (onClose && containerEl.querySelector('#btnCloseCompareInline')) {
      containerEl.querySelector('#btnCloseCompareInline').addEventListener('click', onClose);
    }
    const drillRegBtn = containerEl.querySelector('#btnDrillRegressed');
    if (drillRegBtn && cmp.regressedIds.length > 0) {
      drillRegBtn.addEventListener('click', () => {
        $('modalHistory').classList.add('hidden');
        const qs = QUESTIONS.filter((q) => cmp.regressedIds.includes(q.id));
        startGame('arcade', qs, `REGRESSED (${qs.length} Qs)`);
      });
    }
  }

  function openHistoryModal() {
    $('modalHistory').classList.remove('hidden');
    const body = $('historyModalBody');

    if (state.runHistory.length === 0) {
      $('historyModalSub').textContent = 'No completed tests logged yet';
      body.innerHTML = '<div class="compare-empty">Finish any 60-Q Mock Exam or Arcade quiz run to record it here and unlock Previous vs. Current comparisons.</div>';
      return;
    }

    let selectedA = state.runHistory[0].id;
    let defB = findDefaultBaselineRun(state.runHistory[0], state.runHistory);
    let selectedB = defB ? defB.id : state.runHistory[0].id;

    const renderModalBody = () => {
      const runA = state.runHistory.find((r) => r.id === selectedA) || state.runHistory[0];
      const otherRuns = getPriorCandidateRuns(runA, state.runHistory);
      const runB = otherRuns.find((r) => r.id === selectedB) || otherRuns[0] || null;

      $('historyModalSub').textContent = `${state.runHistory.length} completed run${state.runHistory.length === 1 ? '' : 's'} saved in browser storage`;

      body.innerHTML = `
        <div class="history-selectors">
          <label class="history-select-field">
            Current / Target Test (A)
            <select id="histSelectA" class="mini-select"></select>
          </label>
          <label class="history-select-field">
            Previous / Baseline Test (B)
            <select id="histSelectB" class="mini-select"></select>
          </label>
        </div>
        <div class="compare-report-card" id="modalCompareSlot"></div>
        <div>
          <div class="history-log-title">Saved Test Log (Most Recent First)</div>
          <div class="history-run-list" id="historyRunList"></div>
        </div>
      `;

      const selA = body.querySelector('#histSelectA');
      state.runHistory.forEach((r, idx) => {
        const opt = document.createElement('option');
        opt.value = r.id;
        opt.textContent = formatRunOptionLabel(r, idx === 0 ? 'Latest' : `#${state.runHistory.length - idx}`);
        opt.selected = r.id === runA.id;
        selA.appendChild(opt);
      });

      const selB = body.querySelector('#histSelectB');
      if (otherRuns.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'Need at least 2 saved tests to compare';
        selB.appendChild(opt);
        selB.disabled = true;
      } else {
        otherRuns.forEach((r) => {
          const opt = document.createElement('option');
          opt.value = r.id;
          opt.textContent = formatRunOptionLabel(r);
          opt.selected = runB && r.id === runB.id;
          selB.appendChild(opt);
        });
      }

      selA.addEventListener('change', () => {
        selectedA = selA.value;
        const nextRunA = state.runHistory.find((r) => r.id === selectedA) || state.runHistory[0];
        const nextDefB = findDefaultBaselineRun(nextRunA, state.runHistory);
        selectedB = nextDefB ? nextDefB.id : '';
        renderModalBody();
      });
      selB.addEventListener('change', () => {
        selectedB = selB.value;
        renderModalBody();
      });

      renderComparisonPanel(
        body.querySelector('#modalCompareSlot'),
        runA,
        runB,
        otherRuns,
        (newBaselineId) => {
          selectedB = newBaselineId;
          renderModalBody();
        },
        null
      );

      const logEl = body.querySelector('#historyRunList');
      state.runHistory.forEach((r, idx) => {
        const row = document.createElement('div');
        row.className = 'history-run-row' +
          (r.id === runA.id ? ' is-selected-a' : runB && r.id === runB.id ? ' is-selected-b' : '');
        const passChip = r.isExam
          ? `<span class="delta-badge ${r.passed ? 'delta-up' : 'delta-down'}">${r.passed ? 'PASS' : 'NOT YET'}</span>`
          : '';
        row.innerHTML = `
          <div class="history-run-meta">
            <strong>#${state.runHistory.length - idx} · ${escapeHtml(r.modeLabel)}</strong>
            ${passChip}
            <span>${r.correctCount}/${r.total} (${r.accuracy}%)</span>
            <span>⏱ ${formatDuration(r.timeUsedSec)}</span>
            <span class="mode-meta">${escapeHtml(formatRunDate(r.timestamp))}</span>
          </div>
          <div class="history-run-btns">
            <button type="button" class="btn btn-outline btn-xs" data-set-a="${escapeHtml(r.id)}">Set A</button>
            <button type="button" class="btn btn-outline btn-xs" data-set-b="${escapeHtml(r.id)}">Set B</button>
          </div>
        `;
        row.querySelector('[data-set-a]').addEventListener('click', () => {
          selectedA = r.id;
          if (selectedB === r.id) {
            const alt = findDefaultBaselineRun(r, state.runHistory);
            selectedB = alt ? alt.id : '';
          }
          renderModalBody();
        });
        row.querySelector('[data-set-b]').addEventListener('click', () => {
          if (r.id === selectedA && state.runHistory.length > 1) {
            selectedA = state.runHistory.find((x) => x.id !== r.id).id;
          }
          selectedB = r.id;
          renderModalBody();
        });
        logEl.appendChild(row);
      });
    };

    renderModalBody();
  }

  // -------------------- Finish & Results --------------------
  function finishSession(headline, examMeta = null) {
    stopTimer();
    const total = session.history.length;
    const correctCount = examMeta ? examMeta.correctCount : session.history.filter((h) => h.isCorrect).length;
    const acc = examMeta ? examMeta.pct : (total ? Math.round((correctCount / total) * 100) : 0);

    if (session.mode === 'arcade' && session.score > state.bestScores.arcade) {
      state.bestScores.arcade = session.score;
    } else if (session.mode === 'survival' && session.score > state.bestScores.survival) {
      state.bestScores.survival = session.score;
    } else if (session.mode === 'blitz' && session.score > state.bestScores.blitz) {
      state.bestScores.blitz = session.score;
    }
    const runXp = examMeta ? examMeta.xpGain : session.history.reduce((s, h) => s + (h.isCorrect ? 20 : 5), 0);
    const currentRun = recordSessionRun(headline, examMeta, total, correctCount, acc, runXp);
    saveState();
    refreshHomeAndHud();

    const passPill = $('resPassPill');
    if (examMeta) {
      passPill.classList.remove('hidden', 'pass', 'fail');
      passPill.classList.add(examMeta.passed ? 'pass' : 'fail');
      passPill.textContent = examMeta.passed ? `PASS · ${acc}% (Target ${EXAM_PASS_PCT}%)` : `NOT YET · ${acc}% (Target ${EXAM_PASS_PCT}%)`;
      $('resScoreLabel').textContent = 'Exam Score';
      $('resScore').textContent = `${correctCount} / ${total}`;
      $('resThirdLabel').textContent = 'Time Used';
      $('resBestStreak').textContent = `${formatDuration(examMeta.timeUsedSec)} / 90:00`;
      $('resSub').textContent = examMeta.passed
        ? 'Congratulations! You cleared the 70% CIS-DF blueprint benchmark.'
        : 'Review your weakest blueprint domains below and drill targeted objectives.';
    } else {
      passPill.classList.add('hidden');
      $('resScoreLabel').textContent = 'Score';
      $('resScore').textContent = session.score.toLocaleString();
      $('resThirdLabel').textContent = 'Best Streak';
      $('resBestStreak').textContent = `${session.bestStreak}x`;
      $('resSub').textContent = `Answered ${correctCount} of ${total} correctly in ${$('arenaModeTag').textContent}.`;
    }

    $('resHeadline').textContent = headline;
    $('resTrophy').textContent = acc >= 80 ? '🏆' : acc >= 70 ? '🎓' : acc >= 55 ? '🎖️' : '🛡️';
    $('resAccuracy').textContent = `${acc}%`;
    $('resXp').textContent = `+${runXp} XP`;

    // Domain Report Bars (always show for exams or runs with >=10 questions across domains)
    const showDomainReport = Boolean(examMeta) || total >= 10;
    const reportCard = $('domainReportCard');
    reportCard.classList.toggle('hidden', !showDomainReport);
    let weakestDomain = null;

    if (showDomainReport) {
      const barsEl = $('domainReportBars');
      barsEl.innerHTML = '';
      let minPct = 101;
      DOMAINS.forEach((d) => {
        const items = session.history.filter((h) => h.domainNum === d.num);
        if (items.length === 0) return;
        const ok = items.filter((h) => h.isCorrect).length;
        const dPct = Math.round((ok / items.length) * 100);
        if (dPct < minPct) {
          minPct = dPct;
          weakestDomain = d;
        }
        const row = document.createElement('div');
        row.className = 'dr-row';
        row.innerHTML = `
          <div class="dr-label">${d.num}. ${escapeHtml(d.name)} <small>(${d.weight}%)</small></div>
          <div class="dr-track"><div class="dr-fill" style="width:${dPct}%; background:${dPct >= 70 ? '#62d84e' : dPct >= 50 ? '#fbbf24' : '#fb7185'}"></div></div>
          <div class="dr-score">${ok}/${items.length} (${dPct}%)</div>
        `;
        barsEl.appendChild(row);
      });
    }

    const wrongInRun = session.history.filter((h) => !h.isCorrect).map((h) => h.id);

    const stepAllBtn = $('btnStepReviewAll');
    stepAllBtn.classList.toggle('hidden', session.history.length === 0);
    stepAllBtn.textContent = `📖 Step Through All (${session.history.length})`;
    stepAllBtn.onclick = () => startStepReview('all', 0);

    const stepMissedBtn = $('btnStepReviewMissed');
    stepMissedBtn.classList.toggle('hidden', wrongInRun.length === 0);
    stepMissedBtn.textContent = `🔍 Step Through Missed (${wrongInRun.length})`;
    stepMissedBtn.onclick = () => startStepReview('missed', -1);

    const compareCard = $('compareReportCard');
    const compareBtn = $('btnComparePrev');
    compareCard.classList.add('hidden');
    compareBtn.classList.remove('is-toggle-active');

    if (currentRun) {
      compareBtn.classList.remove('hidden');
      const candidateRuns = getPriorCandidateRuns(currentRun, state.runHistory);
      let activeBaselineId = candidateRuns.length ? candidateRuns[0].id : null;

      const updateCompareBtnLabel = (isOpen) => {
        if (!candidateRuns.length) {
          compareBtn.textContent = isOpen ? '📊 Hide Comparison' : '📊 Compare vs. Previous (1st Run)';
          return;
        }
        const base = candidateRuns.find((r) => r.id === activeBaselineId) || candidateRuns[0];
        const diff = currentRun.accuracy - base.accuracy;
        const diffTxt = diff > 0 ? `+${diff}%` : diff < 0 ? `−${Math.abs(diff)}%` : '0%';
        compareBtn.textContent = isOpen ? '📊 Hide Comparison' : `📊 Compare vs. Previous (${diffTxt})`;
      };

      const renderInlineCompare = () => {
        const base = candidateRuns.find((r) => r.id === activeBaselineId) || candidateRuns[0] || null;
        renderComparisonPanel(
          compareCard,
          currentRun,
          base,
          candidateRuns,
          (newId) => {
            activeBaselineId = newId;
            renderInlineCompare();
            updateCompareBtnLabel(true);
          },
          () => {
            compareCard.classList.add('hidden');
            compareBtn.classList.remove('is-toggle-active');
            updateCompareBtnLabel(false);
          }
        );
      };

      updateCompareBtnLabel(false);
      compareBtn.onclick = () => {
        const isCurrentlyHidden = compareCard.classList.contains('hidden');
        if (isCurrentlyHidden) {
          renderInlineCompare();
          compareCard.classList.remove('hidden');
          compareBtn.classList.add('is-toggle-active');
          updateCompareBtnLabel(true);
          AudioFX.click();
        } else {
          compareCard.classList.add('hidden');
          compareBtn.classList.remove('is-toggle-active');
          updateCompareBtnLabel(false);
          AudioFX.click();
        }
      };
    } else {
      compareBtn.classList.add('hidden');
    }

    $('btnRetryWrongRun').classList.toggle('hidden', wrongInRun.length === 0);
    $('btnRetryWrongRun').onclick = () => {
      const qs = QUESTIONS.filter((q) => wrongInRun.includes(q.id));
      startGame('arcade', qs, 'RETRY MISSED');
    };

    const drillBtn = $('btnDrillWeakest');
    if (weakestDomain && wrongInRun.length > 0) {
      drillBtn.classList.remove('hidden');
      drillBtn.textContent = `🎯 Drill ${weakestDomain.name}`;
      drillBtn.onclick = () => {
        const qs = QUESTIONS.filter((q) => getDomainNum(q) === weakestDomain.num);
        startGame('arcade', qs, `DRILL: ${weakestDomain.name.toUpperCase()}`);
      };
    } else {
      drillBtn.classList.add('hidden');
    }

    reviewFilter = 'all';
    document.querySelectorAll('#reviewFilterPills .chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.rfilter === 'all');
    });
    renderResultsBreakdown();

    if (acc >= 70) {
      AudioFX.victory();
      spawnConfetti(42);
    }

    switchScreen('screenResults');
  }

  function renderResultsBreakdown() {
    if (!session) return;
    const revList = $('resReviewList');
    revList.innerHTML = '';

    session.history.forEach((h, i) => {
      if (reviewFilter === 'missed' && h.isCorrect) return;
      if (reviewFilter === 'flagged' && !state.flaggedIds.includes(h.id)) return;

      const flaggedMark = state.flaggedIds.includes(h.id) ? ' · ★ Flagged' : '';
      const item = document.createElement('div');
      item.className = 'review-item' + (h.isCorrect ? '' : ' miss');
      item.title = 'Click to inspect full question and answer breakdown';
      item.innerHTML = `
        <div>
          <div class="review-item-meta">${h.isCorrect ? '✅' : '❌'} #${i + 1} · Exam Q #${h.id} (Domain ${h.domainNum}${h.objCode ? ' · Obj ' + escapeHtml(h.objCode) : ''}${flaggedMark})</div>
          <div>${escapeHtml(h.question.slice(0, 150))}${h.question.length > 150 ? '…' : ''}</div>
          <div class="review-item-ans">Your answer: ${escapeHtml(h.userSummary)} · Key: ${escapeHtml(h.keySummary)}</div>
        </div>
        <span class="review-item-inspect">Inspect →</span>
      `;
      item.addEventListener('click', () => startStepReview('all', i));
      revList.appendChild(item);
    });
  }

  // -------------------- Step-Through Exam Review Mode --------------------
  function startStepReview(filterMode = 'all', startHistoryIdx = 0) {
    if (!session || session.history.length === 0) return;
    const indices = [];
    session.history.forEach((h, i) => {
      if (filterMode === 'missed' && h.isCorrect) return;
      if (filterMode === 'flagged' && !state.flaggedIds.includes(h.id)) return;
      indices.push(i);
    });
    if (indices.length === 0) return;

    session.isReviewMode = true;
    session.reviewFilterMode = filterMode;
    session.reviewIndices = indices;
    const foundPos = startHistoryIdx >= 0 ? indices.indexOf(startHistoryIdx) : 0;
    session.reviewPos = foundPos >= 0 ? foundPos : 0;

    $('btnQuitGame').textContent = '← Results';
    $('arenaModeTag').textContent = filterMode === 'missed' ? 'REVIEW MISSED' : 'EXAM REVIEW';
    $('hudHeartsWrap').classList.add('hidden');
    $('hudTimerWrap').classList.add('hidden');
    $('hudExamProgressWrap').classList.add('hidden');
    $('hudStreakWrap').classList.add('hidden');
    $('hudScoreWrap').classList.remove('hidden');
    $('hudScoreWrap').querySelector('.metric-label').textContent = 'RESULT';

    const okCount = session.history.filter((h) => h.isCorrect).length;
    const pct = Math.round((okCount / session.history.length) * 100);
    $('hudScore').textContent = `${okCount}/${session.history.length} (${pct}%)`;

    $('btnExamNav').classList.remove('hidden');
    $('btnExamNav').innerHTML = `<span>📋 Review Grid (${indices.length})</span>`;
    $('btnFinishExamTop').classList.add('hidden');
    ['pu5050', 'puOracle', 'puShield'].forEach((id) => $(id).classList.add('hidden'));

    switchScreen('screenGame');
    renderReviewQuestion();
  }

  function exitReviewToResults() {
    if (!session) return;
    session.isReviewMode = false;
    $('modalExamNav').classList.add('hidden');
    $('btnQuitGame').textContent = '← Exit';
    $('hudScoreWrap').querySelector('.metric-label').textContent = 'SCORE';
    switchScreen('screenResults');
  }

  function renderReviewQuestion() {
    cleanupPointerDrag();
    const histIdx = session.reviewIndices[session.reviewPos];
    const hist = session.history[histIdx];
    const q = QUESTIONS.find((item) => item.id === hist.id);
    if (!q) return;

    const domMeta = getDomainMeta(getDomainNum(q));
    session.answered = true;
    session.idx = histIdx;

    $('arenaCounter').textContent = `Review ${session.reviewPos + 1} / ${session.reviewIndices.length}`;
    $('arenaProgressFill').style.width = `${Math.round(((session.reviewPos + 1) / session.reviewIndices.length) * 100)}%`;

    $('questionStage').classList.remove('shake');
    $('oracleBox').classList.add('hidden');
    $('oracleBox').innerHTML = '';

    $('qTopicBadge').textContent = `Domain ${domMeta.num} · ${domMeta.name} (${domMeta.weight}%)`;
    $('qObjBadge').textContent = `Obj ${q.blueprintObj || domMeta.num + '.1'}`;
    $('qNumberBadge').textContent = `Exam Q #${q.id} (Item #${histIdx + 1})`;
    const kindText =
      q.type === 'dragdrop'
        ? `Drag & Drop (${q.pairs.length} matches)`
        : q.type === 'multi'
          ? `Multi-Select (Choose ${q.chooseCount})`
          : 'Single Choice';
    $('qKindBadge').textContent = kindText;

    $('qObjSubline').textContent = q.blueprintObjText ? `Blueprint Focus: ${q.blueprintObjText}` : '';
    syncFlagButton(q.id);
    $('qStem').textContent = q.question;

    const tableWrap = $('qTableWrap');
    if (q.table) {
      tableWrap.classList.remove('hidden');
      const thead = q.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
      const tbody = q.table.rows
        .map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
        .join('');
      tableWrap.innerHTML = `<table class="q-data-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`;
    } else {
      tableWrap.classList.add('hidden');
      tableWrap.innerHTML = '';
    }

    const savedResp = session.responses[q.id];

    if (q.type === 'dragdrop') {
      $('optionsList').classList.add('hidden');
      $('optionsList').innerHTML = '';
      $('dragdropBoard').classList.remove('hidden');

      const pairs = (savedResp && savedResp.pairs) ? savedResp.pairs : q.pairs;
      const order = (savedResp && savedResp.bankOrder) ? savedResp.bankOrder : q.dragItems;
      const slots = (savedResp && savedResp.slots) ? savedResp.slots : new Array(pairs.length).fill(null);
      const placedSet = new Set(slots.filter(Boolean));
      const bankItems = order.filter((item) => !placedSet.has(item));

      const bankEl = $('ddBank');
      bankEl.onclick = null;
      bankEl.innerHTML = '';
      if (bankItems.length === 0) {
        const emptyHint = document.createElement('div');
        emptyHint.className = 'dd-bank-empty';
        emptyHint.textContent = 'No unplaced items';
        bankEl.appendChild(emptyHint);
      } else {
        bankItems.forEach((item) => {
          const chip = document.createElement('div');
          chip.className = 'dd-chip is-review-chip';
          chip.textContent = item;
          bankEl.appendChild(chip);
        });
      }

      const slotsEl = $('ddSlots');
      slotsEl.innerHTML = '';
      pairs.forEach((pair, slotIdx) => {
        const placed = slots[slotIdx];
        const ok = placed === pair.item;
        const row = document.createElement('div');
        row.className = 'dd-slot-row ' + (ok ? 'slot-correct' : 'slot-wrong');

        const dz = document.createElement('div');
        dz.className = 'dd-dropzone';
        if (placed) {
          const chip = document.createElement('div');
          chip.className = 'dd-chip is-review-chip';
          chip.textContent = placed;
          dz.appendChild(chip);
        } else {
          dz.textContent = 'Unanswered';
        }

        const desc = document.createElement('div');
        desc.className = 'dd-target-desc';
        desc.textContent = pair.target;

        row.appendChild(dz);
        row.appendChild(desc);

        if (!ok) {
          const note = document.createElement('div');
          note.className = 'dd-correction';
          note.textContent = `Correct match: ${pair.item}`;
          row.appendChild(note);
        }
        slotsEl.appendChild(row);
      });
    } else {
      $('dragdropBoard').classList.add('hidden');
      $('optionsList').classList.remove('hidden');

      const displayOpts = (savedResp && savedResp.displayOpts)
        ? savedResp.displayOpts
        : q.options.map((opt) => ({
            displayLabel: opt.label,
            origLabel: opt.label,
            text: opt.text,
            mostVoted: opt.mostVoted
          }));
      const selectedSet = new Set(savedResp && savedResp.selectedOrig ? savedResp.selectedOrig : []);
      const officialSet = new Set(q.answer.split(''));

      const list = $('optionsList');
      list.innerHTML = '';
      displayOpts.forEach((opt) => {
        const picked = selectedSet.has(opt.origLabel);
        const inKey = officialSet.has(opt.origLabel);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.disabled = true;
        btn.className = 'option-btn';
        let tagHtml = '';
        if (inKey && picked) {
          btn.classList.add('correct');
          tagHtml = '<span class="opt-review-tag tag-ok">✓ Your Pick · Correct</span>';
        } else if (inKey && !picked) {
          btn.classList.add(q.type === 'multi' && selectedSet.size > 0 ? 'missed-key' : 'correct');
          tagHtml = '<span class="opt-review-tag tag-key">★ Correct Answer</span>';
        } else if (!inKey && picked) {
          btn.classList.add('wrong');
          tagHtml = '<span class="opt-review-tag tag-bad">✗ Your Pick</span>';
        }
        btn.innerHTML = `
          <span class="opt-key">${opt.displayLabel}</span>
          <span class="opt-text">${escapeHtml(opt.text)}</span>
          ${tagHtml}
        `;
        list.appendChild(btn);
      });
    }

    const fb = $('feedbackBanner');
    fb.classList.remove('hidden', 'fb-ok', 'fb-bad');
    fb.classList.add(hist.isCorrect ? 'fb-ok' : 'fb-bad');
    const statusLabel = hist.isCorrect
      ? 'Correct'
      : hist.userSummary === 'Unanswered'
        ? 'Unanswered'
        : 'Incorrect';
    $('fbTitle').textContent = `${hist.isCorrect ? '✅' : '❌'} Question #${histIdx + 1}: ${statusLabel}`;
    $('fbPoints').textContent = `Domain ${domMeta.num} · ${domMeta.name}`;

    if (q.type === 'dragdrop') {
      $('fbAnswerLine').innerHTML = `<strong>Your Result:</strong> ${escapeHtml(hist.userSummary)}`;
    } else {
      $('fbAnswerLine').innerHTML = `<strong>Your Answer:</strong> ${escapeHtml(hist.userSummary)} &nbsp;·&nbsp; <strong>Official Answer:</strong> ${escapeHtml(hist.keySummary)}`;
    }

    const fbVotes = $('fbVotes');
    fbVotes.innerHTML = '';
    if ((q.votes && q.votes.length) || q.discussionCount) {
      if (q.votes && q.votes.length) {
        q.votes.forEach((v) => {
          const pill = document.createElement('span');
          pill.className = 'vote-pill';
          pill.textContent = `Community ${v.option}: ${v.pct}%`;
          fbVotes.appendChild(pill);
        });
      }
      if (q.discussionCount) {
        const disc = document.createElement('span');
        disc.className = 'vote-pill';
        disc.textContent = `💬 ${q.discussionCount} ExamTopics comments`;
        fbVotes.appendChild(disc);
      }
    }

    $('btnSubmitAnswer').classList.add('hidden');
    $('btnNextQuestion').classList.add('hidden');
    $('btnExamPrev').classList.remove('hidden');
    $('btnExamPrev').disabled = session.reviewPos === 0;
    $('btnExamNext').classList.remove('hidden');
    $('btnExamNext').textContent =
      session.reviewPos >= session.reviewIndices.length - 1 ? 'Back to Score Report →' : 'Next Question →';
    $('kbdHint').textContent = 'Review Shortcuts: ←/→ step through · G open review grid · F flag';
  }

  // -------------------- Question Bank Explorer Modal --------------------
  function getExplorerMatches() {
    const query = $('explorerSearch').value.trim().toLowerCase();
    const domVal = $('explorerTopic').value;
    const statusVal = $('explorerStatus').value;

    return QUESTIONS.filter((q) => {
      if (domVal !== 'all' && String(getDomainNum(q)) !== domVal) return false;
      if (statusVal === 'missed' && !state.missedIds.includes(q.id)) return false;
      if (statusVal === 'flagged' && !state.flaggedIds.includes(q.id)) return false;
      if (statusVal === 'mastered' && !state.masteredIds.includes(q.id)) return false;
      if (statusVal === 'unseen' && (state.masteredIds.includes(q.id) || state.missedIds.includes(q.id))) return false;
      if (statusVal === 'contested' && !isContested(q)) return false;

      if (query) {
        const cleanQNum = query.replace(/^#/, '');
        if (/^\d+$/.test(cleanQNum) && String(q.id) === cleanQNum) return true;
        const blob = [
          `#${q.id}`,
          q.topic,
          q.blueprintDomainName || '',
          q.blueprintObj || '',
          q.blueprintObjText || '',
          q.question,
          ...(q.options || []).map((o) => o.text),
          ...(q.dragItems || []),
          ...(q.pairs || []).map((p) => p.target)
        ]
          .join(' ')
          .toLowerCase();
        if (!blob.includes(query)) return false;
      }
      return true;
    });
  }

  function renderExplorer() {
    const matches = getExplorerMatches();
    $('explorerCount').textContent = `Showing ${matches.length} of ${QUESTIONS.length} questions`;
    const list = $('explorerList');
    list.innerHTML = '';

    matches.slice(0, 100).forEach((q) => {
      const card = document.createElement('div');
      card.className = 'exp-card';
      let ansHtml = '';
      if (q.type === 'dragdrop') {
        ansHtml = q.pairs.map((p) => `<div><strong>${escapeHtml(p.item)}</strong> → ${escapeHtml(p.target)}</div>`).join('');
      } else {
        const keySet = new Set(q.answer.split(''));
        const matchedOpts = q.options
          .filter((o) => keySet.has(o.label))
          .map((o) => `${o.label}. ${o.text}`)
          .join(' | ');
        ansHtml = `<strong>Answer ${escapeHtml(q.answer)}:</strong> ${escapeHtml(matchedOpts)}`;
      }
      const statusBadge = state.masteredIds.includes(q.id)
        ? '✅ Mastered'
        : state.missedIds.includes(q.id)
          ? '🩹 Missed'
          : '• Unseen';
      const domName = q.blueprintDomainName || q.topic;
      card.innerHTML = `
        <div class="exp-head">
          <span>Q #${q.id} · ${escapeHtml(domName)} (${escapeHtml(q.blueprintObj || '')})</span>
          <span>${statusBadge}</span>
        </div>
        <div class="exp-q">${escapeHtml(q.question)}</div>
        <div class="exp-ans">${ansHtml}</div>
      `;
      list.appendChild(card);
    });

    if (matches.length > 100) {
      const note = document.createElement('div');
      note.className = 'explorer-count';
      note.textContent = `Showing first 100 matches — refine your search or click "▶ Play These" to drill all ${matches.length}.`;
      list.appendChild(note);
    }
  }

  // -------------------- Event Bindings --------------------
  function bindEvents() {
    $('homeLogo').addEventListener('click', () => {
      stopTimer();
      switchScreen('screenHome');
      refreshHomeAndHud();
    });
    $('homeLogo').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        $('homeLogo').click();
      }
    });

    $('btnStartExamHero').addEventListener('click', startBlueprintExam);
    $('btnStartBlueprintExam').addEventListener('click', startBlueprintExam);

    $('btnQuickPlay').addEventListener('click', () => {
      $('arcadeLength').value = '20';
      startGame('arcade');
    });
    $('btnMarathon').addEventListener('click', () => {
      startGame('marathon', QUESTIONS.slice(), 'FULL 283 MARATHON');
    });
    $('btnPracticeMissed').addEventListener('click', () => startGame('missed'));

    document.querySelectorAll('.start-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => startGame(btn.dataset.mode));
    });

    document.querySelectorAll('#typeFilterPills .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#typeFilterPills .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        selectedTypeFilter = chip.dataset.type;
        AudioFX.click();
      });
    });

    $('btnQuitGame').addEventListener('click', () => {
      if (session && session.isReviewMode) {
        exitReviewToResults();
        return;
      }
      if (session && session.isStrictExam && getStrictAnsweredCount() > 0) {
        if (!confirm('Exit this 90-minute exam without grading?')) return;
      }
      stopTimer();
      switchScreen('screenHome');
      refreshHomeAndHud();
    });

    $('btnSubmitAnswer').addEventListener('click', submitAnswer);
    $('btnNextQuestion').addEventListener('click', advanceQuestion);

    // Strict Exam & Review Navigation
    $('btnExamPrev').addEventListener('click', () => {
      if (!session) return;
      if (session.isReviewMode) {
        if (session.reviewPos <= 0) return;
        session.reviewPos--;
        AudioFX.click();
        renderReviewQuestion();
        return;
      }
      if (!session.isStrictExam || session.idx <= 0) return;
      session.idx--;
      AudioFX.click();
      renderCurrentQuestion();
    });
    $('btnExamNext').addEventListener('click', () => {
      if (!session) return;
      if (session.isReviewMode) {
        if (session.reviewPos >= session.reviewIndices.length - 1) {
          exitReviewToResults();
        } else {
          session.reviewPos++;
          AudioFX.click();
          renderReviewQuestion();
        }
        return;
      }
      if (!session.isStrictExam) return;
      if (session.idx >= session.deck.length - 1) {
        openExamNavModal();
      } else {
        session.idx++;
        AudioFX.click();
        renderCurrentQuestion();
      }
    });
    $('btnExamNav').addEventListener('click', openExamNavModal);
    $('btnFinishExamTop').addEventListener('click', openExamNavModal);
    $('closeExamNav').addEventListener('click', () => $('modalExamNav').classList.add('hidden'));
    $('btnCancelSubmit').addEventListener('click', () => $('modalExamNav').classList.add('hidden'));
    $('btnConfirmSubmitExam').addEventListener('click', () => finalizeStrictExam('CIS-DF Mock Exam Graded'));

    document.querySelectorAll('#navFilterPills .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#navFilterPills .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        navFilter = chip.dataset.nfilter;
        renderExamNavGrid();
      });
    });

    document.querySelectorAll('#reviewFilterPills .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('#reviewFilterPills .chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        reviewFilter = chip.dataset.rfilter;
        renderResultsBreakdown();
      });
    });

    $('btnFlagQ').addEventListener('click', () => {
      if (!session) return;
      const activeQ = session.isReviewMode
        ? QUESTIONS.find((item) => item.id === session.history[session.reviewIndices[session.reviewPos]].id)
        : session.deck[session.idx];
      if (!activeQ) return;
      const id = activeQ.id;
      if (state.flaggedIds.includes(id)) {
        state.flaggedIds = state.flaggedIds.filter((x) => x !== id);
      } else {
        state.flaggedIds.push(id);
      }
      saveState();
      syncFlagButton(id);
      if (session.isReviewMode) renderResultsBreakdown();
      AudioFX.click();
    });

    $('pu5050').addEventListener('click', use5050);
    $('puOracle').addEventListener('click', useOracle);
    $('puShield').addEventListener('click', useShieldSkip);

    $('btnPlayAgain').addEventListener('click', () => {
      if (!session) return;
      if (session.isExamMode) {
        startBlueprintExam();
        return;
      }
      const customDeck = session.customLabel ? session.deck.slice() : null;
      startGame(session.mode, customDeck, session.customLabel);
    });
    $('btnBackHome').addEventListener('click', () => {
      switchScreen('screenHome');
      refreshHomeAndHud();
    });

    $('btnSound').addEventListener('click', () => {
      state.settings.sound = !state.settings.sound;
      saveState();
      refreshHomeAndHud();
      if (state.settings.sound) AudioFX.click();
    });

    // Objectives Modal
    $('closeObjectives').addEventListener('click', () => $('modalObjectives').classList.add('hidden'));

    // Explorer Modal
    $('btnExplorer').addEventListener('click', () => {
      $('modalExplorer').classList.remove('hidden');
      renderExplorer();
      $('explorerSearch').focus();
    });
    $('closeExplorer').addEventListener('click', () => $('modalExplorer').classList.add('hidden'));
    $('explorerSearch').addEventListener('input', renderExplorer);
    $('explorerTopic').addEventListener('change', renderExplorer);
    $('explorerStatus').addEventListener('change', renderExplorer);
    $('btnPlayFilteredExplorer').addEventListener('click', () => {
      const matches = getExplorerMatches();
      if (matches.length === 0) return;
      $('modalExplorer').classList.add('hidden');
      startGame('arcade', matches, `CUSTOM (${matches.length} Qs)`);
    });

    // History & Comparison Modal
    $('btnHistory').addEventListener('click', openHistoryModal);
    $('closeHistory').addEventListener('click', () => $('modalHistory').classList.add('hidden'));

    // Settings Modal
    $('btnSettings').addEventListener('click', () => $('modalSettings').classList.remove('hidden'));
    $('closeSettings').addEventListener('click', () => $('modalSettings').classList.add('hidden'));
    $('optAcceptCommunity').addEventListener('change', (e) => {
      state.settings.acceptCommunity = e.target.checked;
      saveState();
    });
    $('optShuffleOptions').addEventListener('change', (e) => {
      state.settings.shuffleOptions = e.target.checked;
      saveState();
    });
    $('optShowVotes').addEventListener('change', (e) => {
      state.settings.showVotes = e.target.checked;
      saveState();
    });
    $('btnExportProgress').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cmdb-quest-progress.json';
      a.click();
      URL.revokeObjectURL(url);
    });
    $('btnResetProgress').addEventListener('click', () => {
      if (!confirm('Reset all XP, high scores, mastered, missed, and flagged question progress?')) return;
      state = defaultState();
      saveState();
      refreshHomeAndHud();
      $('modalSettings').classList.add('hidden');
    });

    ['modalExplorer', 'modalSettings', 'modalExamNav', 'modalObjectives', 'modalHistory'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target.id === id) $(id).classList.add('hidden');
      });
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['modalExplorer', 'modalSettings', 'modalExamNav', 'modalObjectives', 'modalHistory'].forEach((id) => $(id).classList.add('hidden'));
        return;
      }
      if (['modalExplorer', 'modalSettings', 'modalExamNav', 'modalObjectives', 'modalHistory'].some((id) => !$(id).classList.contains('hidden'))) return;
      if (!$('screenGame').classList.contains('active') || !session) return;

      if (session.isReviewMode) {
        if (e.key === 'ArrowLeft') {
          $('btnExamPrev').click();
          return;
        }
        if (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          $('btnExamNext').click();
          return;
        }
        if (e.key.toLowerCase() === 'g') {
          openExamNavModal();
          return;
        }
        if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) {
          $('btnFlagQ').click();
        }
        return;
      }

      const q = session.deck[session.idx];
      const cur = session.currentRendered;
      if (!cur) return;

      if (session.isStrictExam) {
        if (e.key === 'ArrowLeft') {
          $('btnExamPrev').click();
          return;
        }
        if (e.key === 'ArrowRight') {
          $('btnExamNext').click();
          return;
        }
        if (e.key.toLowerCase() === 'g') {
          openExamNavModal();
          return;
        }
      } else if (e.key === 'Enter' || (e.key === ' ' && session.answered)) {
        e.preventDefault();
        if (session.answered) {
          advanceQuestion();
        } else if (q.type === 'multi' || q.type === 'dragdrop') {
          submitAnswer();
        }
        return;
      }

      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey) {
        $('btnFlagQ').click();
        return;
      }

      if (!session.answered && q.type !== 'dragdrop') {
        const keyMap = { '1': 0, '2': 1, '3': 2, '4': 3, '5': 4, '6': 5, a: 0, b: 1, c: 2, d: 3, e: 4, f: 5 };
        const k = e.key.toLowerCase();
        if (k in keyMap && k !== 'f') {
          const idx = keyMap[k];
          if (idx < cur.displayOpts.length) {
            handleOptionClick(cur.displayOpts[idx].origLabel);
          }
        } else if (k === 'f' && cur.displayOpts.length >= 6 && e.shiftKey) {
          handleOptionClick(cur.displayOpts[5].origLabel);
        }
      }
    });
  }

  // -------------------- Boot --------------------
  bindEvents();
  refreshHomeAndHud();
})();
