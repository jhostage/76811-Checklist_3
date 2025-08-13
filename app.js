(function () {
    const micBtn   = document.getElementById('micBtn);
    const micTxt   = document.getElementById('micTxt');
    const statusEl = document.getElementById('status');
    const listEl   = document.getElementById('list');
  
    // Aliases UI
    const aliasesPanel   = document.getElementById('aliasesPanel');
    const toggleAliases  = document.getElementById('toggleAliases');
    const aliasForm      = document.getElementById('aliasForm');
    const aliasSpokenInp = document.getElementById('aliasSpoken');
    const aliasTargetInp = document.getElementById('aliasTarget');
    const aliasListEl    = document.getElementById('aliasList');
    const itemListData   = document.getElementById('itemList');
    const clearAliasesBtn= document.getElementById('clearAliases');
  
    // =========================
    // Persistence (localStorage)
    // =========================
    const STORAGE_KEY   = 'voiceChecklistData.v8';
    const ALIAS_KEY     = 'voiceChecklistAliases.v1';
  
    function saveState() {
      const sections = Array.from(listEl.querySelectorAll('.section')).map(section => {
        const heading = section.querySelector('strong')?.textContent.trim() || '';
        const items = Array.from(section.querySelectorAll('li[data-text]')).map(li => ({
          text: li.querySelector('label')?.textContent.trim() || '',
          checked: !!li.querySelector('input[type="checkbox"]')?.checked,
          highlighted: li.classList.contains('highlighted')
        }));
        return { heading, items };
      });
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(sections)); } catch {}
    }
  
    function saveAliases() {
      try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch {}
    }
  
    function loadAliases() {
      try {
        const raw = localStorage.getItem(ALIAS_KEY);
        aliases = raw ? JSON.parse(raw) : {};
      } catch { aliases = {}; }
    }
  
    let saveTimer = null;
    function saveStateDebounced(ms = 200) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveState(); saveAliases(); }, ms);
    }
  
    function loadState() {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      try {
        const sectionsData = JSON.parse(raw);
        sectionsData.forEach(sectionData => {
          const sectionEl = Array.from(listEl.querySelectorAll('.section'))
            .find(sec => sec.querySelector('strong')?.textContent.trim() === sectionData.heading);
          if (!sectionEl) return;
          const grid = sectionEl.querySelector('.grid');
          if (!grid) return;
          grid.innerHTML = '';
          sectionData.items.forEach(item => {
            const li = createItemLi(item.text);
            const cb = li.querySelector('input[type="checkbox"]');
            if (item.checked) { cb.checked = true; li.classList.add('done'); }
            if (item.highlighted) { li.classList.add('highlighted'); }
            grid.appendChild(li);
          });
        });
        rescanItems();
        refreshItemDatalist();
        renderAliases();
        updateRecognizerGrammar();
      } catch (err) {
        console.error('Failed to load saved checklist:', err);
      }
    }
  
    // =========================
    // Items model (dynamic DOM)
    // =========================
    let items = [];
    function rescanItems() {
      items = Array.from(listEl.querySelectorAll('li[data-text]')).map((li) => ({
        li,
        text: (li.dataset.text || '').toLowerCase(),
        cb:  li.querySelector('input[type="checkbox"]')
      }));
      items.forEach(({li}) => li.setAttribute('draggable', 'true'));
    }
  
    function refreshItemDatalist() {
      itemListData.innerHTML = '';
      Array.from(new Set(items.map(it => it.text))).sort().forEach(t => {
        const opt = document.createElement('option');
        opt.value = t;
        itemListData.appendChild(opt);
      });
    }
  
    function getItemByText(textLower) {
      const t = norm(textLower);
      return items.find(it => it.text === t);
    }
  
    // Utilities
    const norm = s => (s || '').toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  
    function tokenContains(haystack, needle) {
      const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${esc}\\b`, 'i').test(haystack);
    }
  
    // --- Fuzzy matching ---
    function levenshtein(a, b) {
      a = norm(a); b = norm(b);
      const m = a.length, n = b.length;
      if (m === 0) return n;
      if (n === 0) return m;
      const dp = new Array(n + 1);
      for (let j = 0; j <= n; j++) dp[j] = j;
      for (let i = 1; i <= m; i++) {
        let prev = dp[0], tmp;
        dp[0] = i;
        for (let j = 1; j <= n; j++) {
          tmp = dp[j];
          if (a[i-1] === b[j-1]) dp[j] = prev;
          else dp[j] = Math.min(prev + 1, dp[j] + 1, dp[j-1] + 1);
          prev = tmp;
        }
      }
      return dp[n];
    }
    function similarity(a, b) {
      const d = levenshtein(a, b);
      const maxLen = Math.max(norm(a).length, norm(b).length) || 1;
      return 1 - d / maxLen;
    }
  
    // =========================
    // Aliases (learn pronunciations)
    // =========================
    let aliases = {};
    let lastUnknownUtterance = '';
    loadAliases();
  
    function addAlias(aliasSpoken, itemName) {
      const a = norm(aliasSpoken);
      const item = getItemByText(itemName) || getItemByText(norm(itemName));
      if (!a || !item) { statusEl.textContent = `Couldn’t add alias. Check item name.`; return false; }
      aliases[a] = item.text; // map to canonical lowercase item text
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = `Learned: “${aliasSpoken}” → “${itemName}”.`;
      return true;
    }
  
    function removeAlias(key) {
      delete aliases[key];
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = `Removed alias “${key}”.`;
    }
  
    function clearAllAliases() {
      aliases = {};
      saveAliases();
      renderAliases();
      updateRecognizerGrammar();
      statusEl.textContent = 'Cleared all aliases.';
    }
  
    function resolveAlias(utterance) {
      const u = norm(utterance);
      if (aliases[u]) return aliases[u];
      // fuzzy alias
      let bestKey = '', bestScore = 0;
      for (const k in aliases) {
        const s = similarity(u, k);
        if (s > bestScore) { bestScore = s; bestKey = k; }
      }
      if (bestScore >= 0.86) return aliases[bestKey];
      return null;
    }
  
    // =========================
    // Matching items (with aliases)
    // =========================
    function matchItems(utterance, threshold = 0.78) {
      const resolved = resolveAlias(utterance);
      if (resolved) {
        const hit = getItemByText(resolved);
        return hit ? [hit] : [];
      }
  
      const u = norm(utterance);
      const exact = items.filter(it => tokenContains(u, it.text) || tokenContains(it.text, u));
      if (exact.length) return exact;
  
      let best = [], bestScore = 0;
      for (const it of items) {
        const s = similarity(u, it.text);
        if (s >= threshold) {
          best.push([s, it]);
          if (s > bestScore) bestScore = s;
        }
      }
      best = best.filter(([s]) => bestScore - s <= 0.03).map(([,it]) => it);
  
      if (!best.length) {
        let aBest = [], aBestScore = 0;
        for (const k in aliases) {
          const s = similarity(u, k);
          if (s >= 0.82) {
            aBest.push([s, aliases[k]]);
            if (s > aBestScore) aBestScore = s;
          }
        }
        aBest = aBest.filter(([s]) => aBestScore - s <= 0.03).map(([,mapped]) => mapped);
        const uniq = Array.from(new Set(aBest));
        const mappedHits = uniq.map(t => getItemByText(t)).filter(Boolean);
        if (mappedHits.length) return mappedHits;
      }
      return best;
    }
  
    // =========================
    // Create item <li>
    // =========================
    function createItemLi(text) {
      const li = document.createElement('li');
      li.dataset.text = text.toLowerCase();
      li.innerHTML = `<input type="checkbox"><label></label><button class="del" title="Remove">×</button>`;
      li.querySelector('label').textContent = text;
      li.setAttribute('draggable','true');
      return li;
    }
  
    // =========================
    // Add / Remove
    // =========================
    document.addEventListener('submit', (e) => {
      const form = e.target.closest('.adder');
      if (!form) return;
      e.preventDefault();
      const input = form.querySelector('input');
      const pretty = (input.value || '').trim();
      if (!norm(pretty)) return;
      const grid = form.parentElement.nextElementSibling;
      grid.appendChild(createItemLi(pretty));
      input.value = '';
      rescanItems();
      refreshItemDatalist();
      updateRecognizerGrammar();
      saveStateDebounced();
      statusEl.textContent = `Added "${pretty}".`;
    });
  
    document.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.del');
      if (delBtn) {
        const li = delBtn.closest('li[data-text]');
        const name = li?.querySelector('label')?.textContent.trim() || li?.dataset.text || '';
        li?.parentElement?.removeChild(li);
        rescanItems();
        refreshItemDatalist();
        updateRecognizerGrammar();
        saveStateDebounced();
        statusEl.textContent = `Removed "${name}".`;
        return;
      }
    });
  
    // =========================
    // Global spacebar mic toggle — disabled while editing or typing
    // =========================
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Space' && !e.repeat) {
        const ae = document.activeElement;
        if (
          (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) ||
          (ae && ae.isContentEditable)
        ) {
          return; // allow normal space in input/textarea/editable label
        }
        e.preventDefault();
        micBtn.click();
      }
    });
  
    // =========================
    // Init
    // =========================
    rescanItems();
    refreshItemDatalist();
    loadState();
  })();
  
  