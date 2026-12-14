(() => {
  'use strict';

  const QUESTIONS = Array.isArray(window.CIS_DF_QUESTIONS) ? window.CIS_DF_QUESTIONS : [];
  const STORAGE_KEY = 'cmdb_quest_cis_df_v1';

  const TOPICS = [
    { num: 1, name: 'Configuration', count: 52 },
    { num: 2, name: 'Ingest', count: 39 },
    { num: 3, name: 'Govern', count: 83 },
    { num: 4, name: 'Insight', count: 51 },
    { num: 5, name: 'CSDM Fundamentals', count: 58 }
  ];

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
      bestScores: { arcade: 0, survival: 0, blitz: 0 },
      masteredIds: [],
      missedIds: [],
      flaggedIds: [],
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
        flaggedIds: Array.isArray(parsed.flaggedIds) ? parsed.flaggedIds : []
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
  let selectedTopics = new Set([1, 2, 3, 4, 5]);
  let selectedTypeFilter = 'all';

  // Active Game Session
  let session = null;

  // -------------------- Helpers --------------------
  const $ = (id) => document.getElementById(id);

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

  // -------------------- Home & HUD Sync --------------------
  function switchScreen(screenId) {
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

    $('bestArcade').textContent = state.bestScores.arcade.toLocaleString();
    $('bestSurvival').textContent = state.bestScores.survival.toLocaleString();
    $('bestBlitz').textContent = state.bestScores.blitz.toLocaleString();

    const missedBtn = $('btnPracticeMissed');
    $('missedCountBtn').textContent = state.missedIds.length;
    missedBtn.classList.toggle('hidden', state.missedIds.length === 0);

    $('flaggedCountChip').textContent = state.flaggedIds.length;

    // Render Topic Tiles
    const grid = $('topicsGrid');
    grid.innerHTML = '';
    TOPICS.forEach((t) => {
      const topicQs = QUESTIONS.filter((q) => q.topicNum === t.num);
      const mastered = topicQs.filter((q) => state.masteredIds.includes(q.id)).length;
      const barPct = topicQs.length ? Math.round((mastered / topicQs.length) * 100) : 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'topic-tile' + (selectedTopics.has(t.num) ? ' selected' : '');
      btn.innerHTML = `
        <div class="topic-tile-top">
          <span>Topic ${t.num}</span>
          <span>${mastered}/${topicQs.length}</span>
        </div>
        <div class="topic-tile-name">${escapeHtml(t.name)}</div>
        <div class="topic-bar"><div class="topic-bar-fill" style="width:${barPct}%"></div></div>
      `;
      btn.addEventListener('click', () => {
        if (selectedTopics.has(t.num)) {
          if (selectedTopics.size > 1) selectedTopics.delete(t.num);
        } else {
          selectedTopics.add(t.num);
        }
        AudioFX.click();
        refreshHomeAndHud();
      });
      grid.appendChild(btn);
    });

    // Settings checkboxes
    $('optAcceptCommunity').checked = state.settings.acceptCommunity;
    $('optShuffleOptions').checked = state.settings.shuffleOptions;
    $('optShowVotes').checked = state.settings.showVotes;
  }

  function getFilteredPool(mode) {
    if (mode === 'dragdrop') {
      const dd = QUESTIONS.filter((q) => q.type === 'dragdrop' && selectedTopics.has(q.topicNum));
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
      if (!selectedTopics.has(q.topicNum)) return false;
      if (selectedTypeFilter === 'single') return q.type === 'single';
      if (selectedTypeFilter === 'multi') return q.type === 'multi';
      if (selectedTypeFilter === 'dragdrop') return q.type === 'dragdrop';
      if (selectedTypeFilter === 'unmastered') return !state.masteredIds.includes(q.id);
      if (selectedTypeFilter === 'flagged') return state.flaggedIds.includes(q.id);
      return true;
    });
  }

  // -------------------- Start & Run Game --------------------
  function startGame(mode, customList = null, customLabel = null) {
    stopTimer();
    let pool = customList ? customList.slice() : getFilteredPool(mode);
    if (pool.length === 0) {
      alert('No questions match your current topic/type filter! Try switching the filter back to "All Types".');
      return;
    }

    let ordered = false;
    let limit = pool.length;
    if (mode === 'arcade') {
      limit = Math.min(pool.length, parseInt($('arcadeLength').value, 10) || 20);
    } else if (mode === 'marathon') {
      mode = 'arcade';
      limit = pool.length;
    } else if (mode === 'study') {
      ordered = $('studyOrdered').checked;
    }

    const deck = (ordered ? pool.slice().sort((a, b) => a.id - b.id) : shuffle(pool)).slice(0, limit);

    const hasPowerups = mode === 'arcade' || mode === 'survival' || mode === 'blitz';
    session = {
      mode,
      customLabel,
      deck,
      idx: 0,
      score: 0,
      streak: 0,
      bestStreak: 0,
      hearts: mode === 'survival' ? 3 : null,
      timeLeft: mode === 'blitz' ? 90 : null,
      timerId: null,
      questionStartAt: Date.now(),
      powerups: {
        fifty: hasPowerups ? 2 : 0,
        oracle: hasPowerups ? 2 : 0,
        shield: hasPowerups ? 1 : 0
      },
      history: [],
      answered: false,
      currentRendered: null
    };

    const modeNames = {
      arcade: customLabel || 'ARCADE QUEST',
      survival: 'BOSS SURVIVAL',
      blitz: '90s BLITZ',
      dragdrop: 'DRAG & DROP LAB',
      study: 'ZEN STUDY',
      contested: 'SPLIT-VOTE ARENA',
      missed: 'MISSED DRILL'
    };
    $('arenaModeTag').textContent = modeNames[mode] || mode.toUpperCase();

    $('hudHeartsWrap').classList.toggle('hidden', mode !== 'survival');
    $('hudTimerWrap').classList.toggle('hidden', mode !== 'blitz');
    ['pu5050', 'puOracle', 'puShield'].forEach((id) => {
      $(id).classList.toggle('hidden', !hasPowerups);
    });

    if (mode === 'blitz') {
      startBlitzTimer();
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

  function startBlitzTimer() {
    updateTimerDisplay();
    session.timerId = setInterval(() => {
      if (!session || session.mode !== 'blitz') return;
      session.timeLeft = Math.max(0, session.timeLeft - 1);
      updateTimerDisplay();
      if (session.timeLeft <= 0) {
        stopTimer();
        finishSession('Time Up!');
      }
    }, 1000);
  }

  function updateTimerDisplay() {
    const t = Math.max(0, session.timeLeft || 0);
    const m = Math.floor(t / 60);
    const s = String(t % 60).padStart(2, '0');
    const el = $('hudTimer');
    el.textContent = `0${m}:${s}`;
    el.classList.toggle('urgent', t <= 15);
  }

  function updateArenaHud() {
    const total = session.deck.length;
    const cur = Math.min(session.idx + 1, total);
    $('arenaCounter').textContent = `Q ${cur} / ${total}`;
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
    session.answered = false;
    session.questionStartAt = Date.now();

    $('questionStage').classList.remove('shake');
    $('feedbackBanner').classList.add('hidden');
    $('feedbackBanner').className = 'feedback-banner hidden';
    $('oracleBox').classList.add('hidden');
    $('oracleBox').innerHTML = '';
    $('btnNextQuestion').classList.add('hidden');

    $('qTopicBadge').textContent = `Topic ${q.topicNum} · ${q.topicName}`;
    $('qNumberBadge').textContent = `Exam Q #${q.id}`;
    const kindText =
      q.type === 'dragdrop'
        ? `Drag & Drop (${q.pairs.length} matches)`
        : q.type === 'multi'
          ? `Multi-Select (Choose ${q.chooseCount})`
          : 'Single Choice';
    $('qKindBadge').textContent = kindText;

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
      $('btnSubmitAnswer').classList.remove('hidden');
      $('btnSubmitAnswer').textContent = 'Check Matches';
    } else {
      $('dragdropBoard').classList.add('hidden');
      $('optionsList').classList.remove('hidden');
      renderMcqOptions(q);
      if (q.type === 'multi') {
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
    const sourceOpts = state.settings.shuffleOptions ? shuffle(q.options) : q.options.slice();
    const displayOpts = sourceOpts.map((opt, idx) => ({
      displayLabel: LETTERS[idx],
      origLabel: opt.label,
      text: opt.text,
      mostVoted: opt.mostVoted
    }));

    session.currentRendered = {
      type: q.type,
      displayOpts,
      selectedOrig: new Set(),
      eliminatedOrig: new Set()
    };

    const list = $('optionsList');
    list.innerHTML = '';
    displayOpts.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option-btn';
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
  function renderDragDrop(q) {
    const shuffledItems = shuffle(q.dragItems);
    const shuffledPairs = shuffle(q.pairs);

    session.currentRendered = {
      type: 'dragdrop',
      pairs: shuffledPairs,
      slots: new Array(shuffledPairs.length).fill(null), // holds item string or null
      lockedSlots: new Set(),
      pickedItem: null,
      pickedFromSlot: null
    };

    redrawDragDrop(shuffledItems);
  }

  function redrawDragDrop(bankOrdering = null) {
    const q = session.deck[session.idx];
    const cur = session.currentRendered;
    const placedSet = new Set(cur.slots.filter(Boolean));
    const bankItems = (bankOrdering || q.dragItems).filter((item) => !placedSet.has(item));

    const bankEl = $('ddBank');
    bankEl.innerHTML = '';
    bankItems.forEach((item) => {
      const chip = makeChipEl(item, null);
      bankEl.appendChild(chip);
    });

    bankEl.ondragover = (e) => {
      if (session.answered) return;
      e.preventDefault();
    };
    bankEl.ondrop = (e) => {
      if (session.answered) return;
      e.preventDefault();
      const fromSlot = e.dataTransfer.getData('text/fromSlot');
      if (fromSlot !== '' && fromSlot !== 'null') {
        const idx = parseInt(fromSlot, 10);
        if (!cur.lockedSlots.has(idx)) {
          cur.slots[idx] = null;
          cur.pickedItem = null;
          cur.pickedFromSlot = null;
          AudioFX.click();
          redrawDragDrop();
        }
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

      dz.addEventListener('dragover', (e) => {
        if (session.answered || cur.lockedSlots.has(slotIdx)) return;
        e.preventDefault();
        dz.classList.add('drag-over');
      });
      dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
      dz.addEventListener('drop', (e) => {
        if (session.answered || cur.lockedSlots.has(slotIdx)) return;
        e.preventDefault();
        dz.classList.remove('drag-over');
        const item = e.dataTransfer.getData('text/item');
        const fromSlotStr = e.dataTransfer.getData('text/fromSlot');
        const fromSlot = fromSlotStr !== '' && fromSlotStr !== 'null' ? parseInt(fromSlotStr, 10) : null;
        if (item) placeIntoSlot(item, fromSlot, slotIdx);
      });

      dz.addEventListener('click', (e) => {
        if (session.answered || cur.lockedSlots.has(slotIdx)) return;
        if (cur.pickedItem) {
          e.stopPropagation();
          placeIntoSlot(cur.pickedItem, cur.pickedFromSlot, slotIdx);
        } else if (cur.slots[slotIdx] && e.target === dz) {
          cur.slots[slotIdx] = null;
          AudioFX.click();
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

  function makeChipEl(itemText, slotIdx) {
    const cur = session.currentRendered;
    const chip = document.createElement('div');
    chip.className = 'dd-chip';
    if (cur.pickedItem === itemText) chip.classList.add('active-pick');
    chip.textContent = itemText;
    const isLocked = slotIdx !== null && cur.lockedSlots.has(slotIdx);
    chip.draggable = !session.answered && !isLocked;

    chip.addEventListener('dragstart', (e) => {
      if (session.answered || isLocked) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData('text/item', itemText);
      e.dataTransfer.setData('text/fromSlot', slotIdx === null ? '' : String(slotIdx));
    });

    chip.addEventListener('click', (e) => {
      if (session.answered || isLocked) return;
      e.stopPropagation();
      AudioFX.click();
      if (cur.pickedItem === itemText) {
        // Clicking the same placed chip returns it to bank; clicking same bank chip deselects
        if (slotIdx !== null) {
          cur.slots[slotIdx] = null;
        }
        cur.pickedItem = null;
        cur.pickedFromSlot = null;
      } else if (slotIdx !== null && cur.pickedItem) {
        // Swap / place picked item onto this occupied slot
        placeIntoSlot(cur.pickedItem, cur.pickedFromSlot, slotIdx);
        return;
      } else {
        cur.pickedItem = itemText;
        cur.pickedFromSlot = slotIdx;
      }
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
      cur.slots[fromSlot] = existing; // swap if dragged from another slot
    }
    cur.pickedItem = null;
    cur.pickedFromSlot = null;
    AudioFX.click();
    redrawDragDrop();
  }

  // -------------------- Grading & Feedback --------------------
  function submitAnswer() {
    if (session.answered) return;
    const q = session.deck[session.idx];
    const cur = session.currentRendered;

    if (q.type === 'multi' && cur.selectedOrig.size === 0) {
      $('questionStage').classList.add('shake');
      return;
    }

    if (q.type === 'dragdrop' && cur.slots.some((s) => s === null)) {
      // Allow checking anyway or nudge if completely empty
      if (cur.slots.every((s) => s === null)) {
        $('questionStage').classList.add('shake');
        return;
      }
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

    // Score, Streak, Mastery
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
      if (session.streak > 0 && session.streak % 5 === 0 && (session.mode === 'arcade' || session.mode === 'survival')) {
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
    session.history.push({
      id: q.id,
      topicNum: q.topicNum,
      question: q.question,
      isCorrect,
      userSummary,
      keySummary
    });

    // Show Feedback Banner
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
      finishSession('Quest Complete!');
      return;
    }
    session.idx++;
    AudioFX.click();
    renderCurrentQuestion();
  }

  // -------------------- Power-Ups --------------------
  function use5050() {
    if (!session || session.answered || session.powerups.fifty <= 0) return;
    const q = session.deck[session.idx];
    const cur = session.currentRendered;

    if (q.type === 'dragdrop') {
      const openIdx = cur.pairs.findIndex((p, i) => cur.slots[i] !== p.item && !cur.lockedSlots.has(i));
      if (openIdx < 0) return;
      const correctItem = cur.pairs[openIdx].item;
      // If placed elsewhere wrongly, clear it first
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
    if (!session || session.answered || session.powerups.oracle <= 0) return;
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
    if (!session || session.answered || session.powerups.shield <= 0) return;
    session.powerups.shield--;
    AudioFX.powerup();
    const q = session.deck[session.idx];
    session.history.push({
      id: q.id,
      topicNum: q.topicNum,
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

  // -------------------- Finish & Results --------------------
  function finishSession(headline) {
    stopTimer();
    const total = session.history.length;
    const correctCount = session.history.filter((h) => h.isCorrect).length;
    const acc = total ? Math.round((correctCount / total) * 100) : 0;

    if (session.mode === 'arcade' && session.score > state.bestScores.arcade) {
      state.bestScores.arcade = session.score;
    } else if (session.mode === 'survival' && session.score > state.bestScores.survival) {
      state.bestScores.survival = session.score;
    } else if (session.mode === 'blitz' && session.score > state.bestScores.blitz) {
      state.bestScores.blitz = session.score;
    }
    saveState();
    refreshHomeAndHud();

    $('resHeadline').textContent = headline;
    $('resTrophy').textContent = acc >= 80 ? '🏆' : acc >= 55 ? '🎖️' : '🛡️';
    $('resSub').textContent = `Answered ${correctCount} of ${total} correctly in ${$('arenaModeTag').textContent}.`;
    $('resScore').textContent = session.score.toLocaleString();
    $('resAccuracy').textContent = `${acc}%`;
    $('resBestStreak').textContent = `${session.bestStreak}x`;
    const runXp = session.history.reduce((s, h) => s + (h.isCorrect ? 20 : 5), 0);
    $('resXp').textContent = `+${runXp} XP`;

    const wrongInRun = session.history.filter((h) => !h.isCorrect).map((h) => h.id);
    $('btnRetryWrongRun').classList.toggle('hidden', wrongInRun.length === 0);
    $('btnRetryWrongRun').onclick = () => {
      const qs = QUESTIONS.filter((q) => wrongInRun.includes(q.id));
      startGame('arcade', qs, 'RETRY MISSED');
    };

    const revList = $('resReviewList');
    revList.innerHTML = '';
    session.history.forEach((h) => {
      const item = document.createElement('div');
      item.className = 'review-item' + (h.isCorrect ? '' : ' miss');
      item.innerHTML = `
        <div>
          <div class="review-item-meta">${h.isCorrect ? '✅' : '❌'} Q #${h.id} (Topic ${h.topicNum})</div>
          <div>${escapeHtml(h.question.slice(0, 140))}${h.question.length > 140 ? '…' : ''}</div>
          <div class="review-item-ans">Your answer: ${escapeHtml(h.userSummary)} · Key: ${escapeHtml(h.keySummary)}</div>
        </div>
      `;
      revList.appendChild(item);
    });

    if (acc >= 70) {
      AudioFX.victory();
      spawnConfetti(42);
    }

    switchScreen('screenResults');
  }

  // -------------------- Question Bank Explorer Modal --------------------
  function getExplorerMatches() {
    const query = $('explorerSearch').value.trim().toLowerCase();
    const topicVal = $('explorerTopic').value;
    const statusVal = $('explorerStatus').value;

    return QUESTIONS.filter((q) => {
      if (topicVal !== 'all' && String(q.topicNum) !== topicVal) return false;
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
      card.innerHTML = `
        <div class="exp-head">
          <span>Q #${q.id} · ${escapeHtml(q.topic)}</span>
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
      stopTimer();
      switchScreen('screenHome');
      refreshHomeAndHud();
    });

    $('btnSubmitAnswer').addEventListener('click', submitAnswer);
    $('btnNextQuestion').addEventListener('click', advanceQuestion);

    $('btnFlagQ').addEventListener('click', () => {
      if (!session) return;
      const id = session.deck[session.idx].id;
      if (state.flaggedIds.includes(id)) {
        state.flaggedIds = state.flaggedIds.filter((x) => x !== id);
      } else {
        state.flaggedIds.push(id);
      }
      saveState();
      syncFlagButton(id);
      AudioFX.click();
    });

    $('pu5050').addEventListener('click', use5050);
    $('puOracle').addEventListener('click', useOracle);
    $('puShield').addEventListener('click', useShieldSkip);

    $('btnPlayAgain').addEventListener('click', () => {
      if (!session) return;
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

    // Explorer modal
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

    // Settings modal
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

    // Backdrop click closes modals
    ['modalExplorer', 'modalSettings'].forEach((id) => {
      $(id).addEventListener('click', (e) => {
        if (e.target.id === id) $(id).classList.add('hidden');
      });
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $('modalExplorer').classList.add('hidden');
        $('modalSettings').classList.add('hidden');
        return;
      }
      if (!$('modalExplorer').classList.contains('hidden') || !$('modalSettings').classList.contains('hidden')) return;
      if (!$('screenGame').classList.contains('active') || !session) return;

      const q = session.deck[session.idx];
      const cur = session.currentRendered;
      if (!cur) return;

      if (e.key === 'Enter' || (e.key === ' ' && session.answered)) {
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
