(() => {
  'use strict';

  const APP_VERSION = '1.0';
  const DB_NAME = 'brecho_gestao_db';
  const DB_VERSION = 1;

  const CATEGORIES = ['Roupas', 'Acessórios', 'Brinquedos'];
  const AUDIENCES = ['Feminino', 'Masculino', 'Unissex', 'Infantil'];
  const CONDITIONS = ['Seminovo', 'Novo com tag', 'Bom estado'];
  const SIZES = ['P', 'M', 'G', 'GG', 'XG', '34', '36', '38', '40', '42', '44', '46', '48', 'Único', 'Infantil', 'Bebê'];
  const PAYMENT_METHODS = ['Pix', 'Dinheiro', 'Cartão', 'Fiado'];

  const DEFAULT_SETTINGS = {
    key: 'brecho_defaults',
    storeName: 'Brechó',
    pixKey: '',
    captionFooter: '',
    darkMode: false,
    nextCodeNumber: 1,
    lastBackupAt: null,
    changesSinceBackup: 0,
    backupReminderDays: 7
  };

  let db = null;
  let toastTimeout = null;
  let launchPhotos = [];

  const state = {
    items: [],
    clients: [],
    transactions: [],
    settings: { ...DEFAULT_SETTINGS },
    currentView: 'launch', // 'launch' | 'stock' | 'clients' | 'finance'
    stockCategory: 'Todas',
    stockStatus: 'Disponível',
    stockSearch: '',
    clientSearch: '',
    finTab: 'day', // 'day' | 'ledger' | 'settings'
    finDate: todayISO(),
    bannerDismissed: false
  };

  // =========================================================================
  // 1. SERVICE WORKER & INDEXEDDB
  // =========================================================================
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW não registrado:', err);
      });
    });
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const database = e.target.result;
        if (!database.objectStoreNames.contains('items')) {
          database.createObjectStore('items', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('clients')) {
          database.createObjectStore('clients', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('transactions')) {
          database.createObjectStore('transactions', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('settings')) {
          database.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = (e) => {
        db = e.target.result;
        resolve(db);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  function dbGetAll(storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function dbPut(storeName, value) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(value);
      req.onerror = () => reject(req.error);
    });
  }

  function dbDelete(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function dbClear(storeName) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  // =========================================================================
  // 2. UTILITÁRIOS
  // =========================================================================
  function uid() {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'id_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9);
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatBRL(val) {
    return (Number(val) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function formatDateBR(iso) {
    if (!iso) return '';
    const parts = String(iso).slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
  }

  function formatDateTime(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  function getCategoryEmoji(cat) {
    if (cat === 'Roupas') return '👗';
    if (cat === 'Acessórios') return '👜';
    if (cat === 'Brinquedos') return '🧸';
    return '🛍️';
  }

  function statusSlug(st) {
    return String(st || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }

  function formatCode(num) {
    return `#${String(Math.max(1, Number(num) || 1)).padStart(4, '0')}`;
  }

  function compressImageForZoom(file, maxSide = 1600, quality = 0.76) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Erro ao ler imagem'));
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => reject(new Error('Imagem inválida'));
        img.onload = () => {
          let { width, height } = img;
          if (width > maxSide || height > maxSide) {
            if (width > height) {
              height = Math.round((height * maxSide) / width);
              width = maxSide;
            } else {
              width = Math.round((width * maxSide) / height);
              height = maxSide;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function dataUrlToFile(dataUrl, filename = 'peca.jpg') {
    const arr = dataUrl.split(',');
    const mime = (arr[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
    const bstr = atob(arr[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) u8arr[n] = bstr.charCodeAt(n);
    return new File([u8arr], filename, { type: mime });
  }

  async function markChanged() {
    state.settings.changesSinceBackup = (Number(state.settings.changesSinceBackup) || 0) + 1;
    await dbPut('settings', state.settings);
    updateBackupBanner();
  }

  function updateBackupBanner() {
    const banner = document.getElementById('backupBanner');
    if (state.bannerDismissed) {
      banner.classList.add('hidden');
      return;
    }
    const total = state.items.length + state.transactions.length;
    const changes = Number(state.settings.changesSinceBackup) || 0;
    const days = Math.max(1, Number(state.settings.backupReminderDays) || 7);
    const daysSince = state.settings.lastBackupAt
      ? Math.floor((Date.now() - state.settings.lastBackupAt) / (24 * 60 * 60 * 1000))
      : null;

    let msg = '';
    if (daysSince !== null && daysSince >= days && changes > 0) {
      msg = `Faz ${daysSince} dias desde o último backup (${changes} alterações).`;
    } else if (changes >= 15) {
      msg = `${changes} alterações desde o último backup. Salve uma cópia segura!`;
    } else if (!state.settings.lastBackupAt && total >= 10) {
      msg = `Você já cadastrou ${total} registros. Faça seu primeiro backup!`;
    }

    if (msg) {
      document.getElementById('backupBannerText').textContent = msg;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  // =========================================================================
  // 3. NAVEGAÇÃO & MODAIS
  // =========================================================================
  function openModal(html) {
    document.getElementById('modalContent').innerHTML = html;
    document.getElementById('modalBackdrop').classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.add('hidden');
    document.getElementById('modalContent').innerHTML = '';
  }

  function switchView(view) {
    state.currentView = view;
    document.getElementById('viewLaunch').classList.toggle('hidden', view !== 'launch');
    document.getElementById('viewStock').classList.toggle('hidden', view !== 'stock');
    document.getElementById('viewClients').classList.toggle('hidden', view !== 'clients');
    document.getElementById('viewFinance').classList.toggle('hidden', view !== 'finance');

    document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === view);
    });

    const titleEl = document.getElementById('topTitle');
    const topBtn = document.getElementById('btnTopAction');

    if (view === 'launch') {
      titleEl.textContent = 'Lançamento';
      topBtn.classList.add('hidden');
      renderLaunchView();
    } else if (view === 'stock') {
      titleEl.textContent = 'Estoque';
      topBtn.textContent = '+ Item';
      topBtn.classList.remove('hidden');
      renderStockView();
    } else if (view === 'clients') {
      titleEl.textContent = 'Clientes';
      topBtn.textContent = '+ Cliente';
      topBtn.classList.remove('hidden');
      renderClientsView();
    } else if (view === 'finance') {
      titleEl.textContent = state.finTab === 'settings' ? 'Ajustes & Backup' : 'Caixa & Vendas';
      topBtn.textContent = '+ Lançar';
      topBtn.classList.toggle('hidden', state.finTab === 'settings');
      renderFinanceView();
    }

    updateBackupBanner();
    window.scrollTo(0, 0);
  }

  function openZoomModal(item) {
    const photos = item.photos && item.photos.length > 0 ? item.photos : [];
    if (photos.length === 0) return;
    let idx = 0;
    let zoomed = false;

    const renderZoom = () => {
      openModal(`
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
          <div>
            <strong>${escapeHtml(item.code)} · ${escapeHtml(item.name)}</strong>
            <div class="list-sub">${formatBRL(item.price)} · Tam: ${escapeHtml(item.size)} · Foto ${idx + 1}/${photos.length}</div>
          </div>
          <button id="btnCloseZoom" class="btn btn-secondary btn-xs">✕</button>
        </div>

        <div class="zoom-stage">
          <img id="zoomTargetImg" src="${photos[idx]}" alt="${escapeHtml(item.name)}" class="zoom-img ${zoomed ? 'zoomed' : ''}" />
        </div>

        <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin-top:12px;">
          ${photos.length > 1 ? `<button id="btnPrevPhoto" class="btn btn-secondary btn-sm">‹ Anterior</button>` : ''}
          <button id="btnToggleZoom" class="btn btn-primary btn-sm">${zoomed ? '🔍 Tamanho Normal' : '🔎 Ampliar Zoom'}</button>
          ${photos.length > 1 ? `<button id="btnNextPhoto" class="btn btn-secondary btn-sm">Próxima ›</button>` : ''}
        </div>
      `);

      document.getElementById('btnCloseZoom').onclick = closeModal;
      document.getElementById('btnToggleZoom').onclick = () => {
        zoomed = !zoomed;
        renderZoom();
      };
      if (photos.length > 1) {
        document.getElementById('btnPrevPhoto').onclick = () => {
          idx = (idx - 1 + photos.length) % photos.length;
          renderZoom();
        };
        document.getElementById('btnNextPhoto').onclick = () => {
          idx = (idx + 1) % photos.length;
          renderZoom();
        };
      }
    };

    renderZoom();
  }

  // =========================================================================
  // 4. ABA LANÇAMENTO: LEGENDA, COMPARTILHAMENTO E CADASTRO NO ESTOQUE
  // =========================================================================
  function buildCaptionFromForm() {
    const code = document.getElementById('launchNextCode').textContent || '#0001';
    const name = document.getElementById('launchName').value.trim() || 'Peça do brechó';
    const price = Number(document.getElementById('launchPrice').value) || 0;
    const size = document.getElementById('launchSize').value;
    const category = document.getElementById('launchCategory').value;
    const audience = document.getElementById('launchAudience').value;
    const condition = document.getElementById('launchCondition').value;
    const details = document.getElementById('launchDetails').value.trim();

    const lines = [
      `${getCategoryEmoji(category)} *${name}* (${code})`,
      `💰 *Valor:* ${formatBRL(price)}`,
      `📏 *Tamanho:* ${size} · ${audience} · ${condition}`
    ];
    if (details) lines.push(`📝 ${details}`);
    if (state.settings.pixKey) lines.push(`🔑 *Pix:* ${state.settings.pixKey}`);
    if (state.settings.captionFooter) lines.push(state.settings.captionFooter);

    return lines.join('\n').trim();
  }

  function refreshLaunchCaption() {
    const ta = document.getElementById('launchCaptionPreview');
    if (ta) ta.value = buildCaptionFromForm();
  }

  function renderLaunchPhotosStrip() {
    const strip = document.getElementById('launchPhotosStrip');
    if (!strip) return;
    if (launchPhotos.length === 0) {
      strip.innerHTML = '';
      return;
    }
    strip.innerHTML = launchPhotos.map((src, i) => `
      <div class="launch-photo-thumb">
        <img src="${src}" alt="Foto ${i + 1}" />
        <button type="button" class="launch-photo-remove" data-rm-launch-photo="${i}" title="Remover foto">✕</button>
      </div>
    `).join('');

    strip.querySelectorAll('[data-rm-launch-photo]').forEach((btn) => {
      btn.onclick = () => {
        const i = Number(btn.dataset.rmLaunchPhoto);
        launchPhotos.splice(i, 1);
        renderLaunchPhotosStrip();
      };
    });
  }

  async function handleLaunchPhotoFiles(files) {
    if (!files || files.length === 0) return;
    showToast('Preparando foto...');
    for (const file of Array.from(files)) {
      try {
        const compressed = await compressImageForZoom(file, 1600, 0.76);
        launchPhotos.push(compressed);
      } catch {
        showToast('Erro ao processar uma das fotos.');
      }
    }
    renderLaunchPhotosStrip();
  }

  function clearLaunchForm(keepClassifications = true) {
    launchPhotos = [];
    renderLaunchPhotosStrip();
    document.getElementById('launchPrice').value = '';
    document.getElementById('launchName').value = '';
    document.getElementById('launchDetails').value = '';
    document.getElementById('launchCost').value = '';
    document.getElementById('launchQty').value = '1';
    if (!keepClassifications) {
      document.getElementById('launchCategory').value = 'Roupas';
      document.getElementById('launchAudience').value = 'Feminino';
      document.getElementById('launchSize').value = 'M';
      document.getElementById('launchCondition').value = 'Seminovo';
    }
    document.getElementById('launchNextCode').textContent = formatCode(state.settings.nextCodeNumber);
    refreshLaunchCaption();
  }

  async function saveLaunchedItemToStock(captionText) {
    const name = document.getElementById('launchName').value.trim();
    const price = Number(document.getElementById('launchPrice').value);
    if (!name) {
      showToast('Informe o nome do produto.');
      return null;
    }
    if (isNaN(price) || price < 0 || document.getElementById('launchPrice').value.trim() === '') {
      showToast('Informe o valor de venda.');
      return null;
    }

    const qty = Math.max(1, Math.floor(Number(document.getElementById('launchQty').value) || 1));
    const cost = Math.max(0, Number(document.getElementById('launchCost').value) || 0);
    const codeNum = Number(state.settings.nextCodeNumber) || 1;
    const code = formatCode(codeNum);

    const newItem = {
      id: uid(),
      code,
      name,
      price: Number(price.toFixed(2)),
      cost: Number(cost.toFixed(2)),
      qty,
      category: document.getElementById('launchCategory').value,
      audience: document.getElementById('launchAudience').value,
      size: document.getElementById('launchSize').value,
      condition: document.getElementById('launchCondition').value,
      details: document.getElementById('launchDetails').value.trim(),
      caption: captionText,
      status: 'Disponível',
      reservedFor: '',
      photos: [...launchPhotos],
      createdAt: Date.now(),
      createdDate: todayISO(),
      updatedAt: Date.now()
    };

    await dbPut('items', newItem);
    state.items.unshift(newItem);

    state.settings.nextCodeNumber = codeNum + 1;
    await dbPut('settings', state.settings);
    await markChanged();

    return newItem;
  }

  async function shareItemToNetworks(item, captionText) {
    const textToShare = captionText || item.caption || '';
    if (navigator.share) {
      try {
        const shareData = { text: textToShare };
        if (item.photos && item.photos.length > 0 && navigator.canShare) {
          const file = dataUrlToFile(item.photos[0], `${item.code.replace('#', 'item_')}.jpg`);
          if (navigator.canShare({ files: [file] })) {
            shareData.files = [file];
          }
        }
        await navigator.share(shareData);
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return false;
      }
    }

    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToShare);
      }
    } catch {}
    window.open(`https://wa.me/?text=${encodeURIComponent(textToShare)}`, '_blank');
    showToast('Legenda copiada e WhatsApp aberto!');
    return true;
  }

  function renderLaunchView() {
    document.getElementById('launchNextCode').textContent = formatCode(state.settings.nextCodeNumber);
    refreshLaunchCaption();

    const today = todayISO();
    const todayItems = state.items
      .filter((it) => (it.createdDate || '').slice(0, 10) === today)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    document.getElementById('launchTodayCount').textContent = `${todayItems.length} ${todayItems.length === 1 ? 'item' : 'itens'}`;
    const listEl = document.getElementById('launchTodayList');

    if (todayItems.length === 0) {
      listEl.innerHTML = '<div class="list-sub">Nenhum item lançado hoje ainda.</div>';
      return;
    }

    listEl.innerHTML = todayItems.slice(0, 8).map((it) => `
      <div class="list-row">
        <div class="list-info">
          <div class="list-title">
            <span class="item-code">${escapeHtml(it.code)}</span> ${escapeHtml(it.name)}
            <span class="status-pill ${statusSlug(it.status)}">${escapeHtml(it.status)}</span>
          </div>
          <div class="list-sub">${escapeHtml(it.category)} · Tam: ${escapeHtml(it.size)} · ${formatBRL(it.price)}</div>
        </div>
        <div class="list-right">
          <button type="button" class="btn btn-secondary btn-xs" data-reshare-item="${escapeHtml(it.id)}">📤 Enviar</button>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-reshare-item]').forEach((btn) => {
      btn.onclick = async () => {
        const found = state.items.find((x) => x.id === btn.dataset.reshareItem);
        if (found) await shareItemToNetworks(found, found.caption);
      };
    });
  }

  // =========================================================================
  // 5. ABA ESTOQUE, RESERVA E VENDA RÁPIDA
  // =========================================================================
  function renderStockView() {
    const available = state.items.filter((i) => i.status === 'Disponível');
    const reserved = state.items.filter((i) => i.status === 'Reservado');
    const availUnits = available.reduce((s, i) => s + (Number(i.qty) || 1), 0);
    const availValue = available.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 1), 0);

    document.getElementById('stockKpis').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-val">${availUnits}</div>
        <div class="kpi-lbl">Peças disponíveis</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-val" style="color:var(--amber);">${reserved.length}</div>
        <div class="kpi-lbl">Reservadas</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-val sage">${formatBRL(availValue)}</div>
        <div class="kpi-lbl">Estoque em R$</div>
      </div>
    `;

    const catList = ['Todas', ...CATEGORIES];
    document.getElementById('stockCategoryChips').innerHTML = catList.map((c) => `
      <button type="button" class="chip ${state.stockCategory === c ? 'active' : ''}" data-scat="${escapeHtml(c)}">${escapeHtml(c)}</button>
    `).join('');

    const stList = ['Disponível', 'Reservado', 'Vendido', 'Todos'];
    document.getElementById('stockStatusChips').innerHTML = stList.map((s) => `
      <button type="button" class="chip ${state.stockStatus === s ? 'active' : ''}" data-sstatus="${escapeHtml(s)}">${escapeHtml(s)}</button>
    `).join('');

    const q = state.stockSearch.trim().toLowerCase();
    const filtered = state.items
      .filter((it) => state.stockCategory === 'Todas' || it.category === state.stockCategory)
      .filter((it) => state.stockStatus === 'Todos' || it.status === state.stockStatus)
      .filter((it) => {
        if (!q) return true;
        return (
          (it.code || '').toLowerCase().includes(q) ||
          (it.name || '').toLowerCase().includes(q) ||
          (it.size || '').toLowerCase().includes(q) ||
          (it.details || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

    const listEl = document.getElementById('stockList');
    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state card">
          <div style="font-size:2.2rem;">🛍️</div>
          <h3>Nenhum item neste filtro</h3>
          <p>Use a aba <strong>Lançar</strong> para fotografar e adicionar novas peças ao estoque.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map((it) => {
      const thumb = it.photos && it.photos.length > 0 ? it.photos[0] : null;
      const qtyLabel = (Number(it.qty) || 1) > 1 ? ` · ×${it.qty}` : '';
      return `
        <div class="item-card">
          <div class="item-card-top">
            <div class="item-thumb" data-zoom-item="${escapeHtml(it.id)}" title="Toque para ampliar">
              ${thumb ? `<img src="${thumb}" alt="${escapeHtml(it.name)}" />` : getCategoryEmoji(it.category)}
            </div>
            <div class="item-body">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
                <div>
                  <span class="item-code">${escapeHtml(it.code)}</span>
                  <h3 class="item-name" style="display:inline; margin-left:4px;">${escapeHtml(it.name)}</h3>
                </div>
                <div class="item-price">${formatBRL(it.price)}</div>
              </div>
              <div class="item-meta">
                <span class="status-pill ${statusSlug(it.status)}">${escapeHtml(it.status)}${escapeHtml(qtyLabel)}</span>
                <span class="status-pill cat">${escapeHtml(it.category)}</span>
                <span class="status-pill">Tam: ${escapeHtml(it.size)}</span>
                <span class="status-pill aud">${escapeHtml(it.audience)}</span>
                <span class="status-pill">${escapeHtml(it.condition)}</span>
              </div>
              ${it.reservedFor ? `<div class="item-note" style="color:var(--amber);font-weight:600;">🔒 Reservado: ${escapeHtml(it.reservedFor)}</div>` : ''}
              ${it.details ? `<div class="item-note">${escapeHtml(it.details)}</div>` : ''}
            </div>
          </div>
          <div class="item-actions">
            ${it.status !== 'Vendido' ? `<button type="button" class="btn btn-sage btn-xs" data-sell-item="${escapeHtml(it.id)}">💰 Vender</button>` : ''}
            ${it.status === 'Disponível' ? `<button type="button" class="btn btn-secondary btn-xs" data-reserve-item="${escapeHtml(it.id)}">🔒 Reservar</button>` : ''}
            ${it.status === 'Reservado' ? `<button type="button" class="btn btn-secondary btn-xs" data-unreserve-item="${escapeHtml(it.id)}">↩ Liberar</button>` : ''}
            <button type="button" class="btn btn-secondary btn-xs" data-share-stock="${escapeHtml(it.id)}">📤 Compartilhar</button>
            <button type="button" class="btn btn-secondary btn-xs" data-edit-item="${escapeHtml(it.id)}">✏️ Editar</button>
            <button type="button" class="btn btn-danger btn-xs" data-del-item="${escapeHtml(it.id)}">✕</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-zoom-item]').forEach((el) => {
      el.onclick = () => {
        const it = state.items.find((x) => x.id === el.dataset.zoomItem);
        if (it) openZoomModal(it);
      };
    });

    listEl.querySelectorAll('[data-sell-item]').forEach((btn) => {
      btn.onclick = () => {
        const it = state.items.find((x) => x.id === btn.dataset.sellItem);
        if (it) openSellItemModal(it);
      };
    });

    listEl.querySelectorAll('[data-reserve-item]').forEach((btn) => {
      btn.onclick = async () => {
        const it = state.items.find((x) => x.id === btn.dataset.reserveItem);
        if (!it) return;
        const who = prompt('Reservar para qual cliente?', it.reservedFor || '');
        if (who === null) return;
        it.status = 'Reservado';
        it.reservedFor = who.trim() || 'Cliente WhatsApp';
        it.updatedAt = Date.now();
        await dbPut('items', it);
        await markChanged();
        renderStockView();
        showToast(`${it.code} reservado!`);
      };
    });

    listEl.querySelectorAll('[data-unreserve-item]').forEach((btn) => {
      btn.onclick = async () => {
        const it = state.items.find((x) => x.id === btn.dataset.unreserveItem);
        if (!it) return;
        it.status = 'Disponível';
        it.reservedFor = '';
        it.updatedAt = Date.now();
        await dbPut('items', it);
        await markChanged();
        renderStockView();
        showToast(`${it.code} voltou para Disponível.`);
      };
    });

    listEl.querySelectorAll('[data-share-stock]').forEach((btn) => {
      btn.onclick = async () => {
        const it = state.items.find((x) => x.id === btn.dataset.shareStock);
        if (it) await shareItemToNetworks(it, it.caption);
      };
    });

    listEl.querySelectorAll('[data-edit-item]').forEach((btn) => {
      btn.onclick = () => {
        const it = state.items.find((x) => x.id === btn.dataset.editItem);
        if (it) openEditItemModal(it);
      };
    });

    listEl.querySelectorAll('[data-del-item]').forEach((btn) => {
      btn.onclick = async () => {
        const it = state.items.find((x) => x.id === btn.dataset.delItem);
        if (!it) return;
        if (!confirm(`Excluir "${it.code} · ${it.name}" do estoque?`)) return;
        await dbDelete('items', it.id);
        state.items = state.items.filter((x) => x.id !== it.id);
        await markChanged();
        renderStockView();
        showToast('Item excluído.');
      };
    });
  }

  function openSellItemModal(item) {
    const clientOpts = `<option value="">— Cliente avulsa / Não informar —</option>` +
      state.clients
        .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'))
        .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
        .join('');

    openModal(`
      <h3 style="margin:0 0 6px;">💰 Registrar Venda</h3>
      <p class="list-sub" style="margin:0 0 12px;">
        <strong>${escapeHtml(item.code)} · ${escapeHtml(item.name)}</strong> (Tam: ${escapeHtml(item.size)})
      </p>

      <div class="form-grid">
        <div class="form-group">
          <label for="sellAmount">Valor final da venda (R$) *</label>
          <input id="sellAmount" type="number" step="0.50" min="0" value="${Number(item.price || 0).toFixed(2)}" />
        </div>
        <div class="form-group">
          <label for="sellPayment">Forma de pagamento</label>
          <select id="sellPayment">
            ${PAYMENT_METHODS.map((m) => `<option value="${m}">${m}</option>`).join('')}
          </select>
        </div>
        <div class="form-group full">
          <label for="sellClientId">Cliente (opcional — registra no histórico e fiado)</label>
          <select id="sellClientId">${clientOpts}</select>
        </div>
      </div>

      <div style="display:flex; gap:8px; margin-top:10px;">
        <button id="btnCancelSell" class="btn btn-secondary" style="flex:1;">Cancelar</button>
        <button id="btnConfirmSell" class="btn btn-sage" style="flex:1;">Confirmar Venda</button>
      </div>
    `);

    document.getElementById('btnCancelSell').onclick = closeModal;
    document.getElementById('btnConfirmSell').onclick = async () => {
      const amount = Number(document.getElementById('sellAmount').value);
      if (isNaN(amount) || amount < 0 || document.getElementById('sellAmount').value.trim() === '') {
        return showToast('Informe o valor da venda.');
      }
      const paymentMethod = document.getElementById('sellPayment').value;
      const clientId = document.getElementById('sellClientId').value;
      const client = clientId ? state.clients.find((c) => c.id === clientId) : null;

      item.status = 'Vendido';
      item.reservedFor = '';
      item.soldAt = Date.now();
      item.updatedAt = Date.now();
      await dbPut('items', item);

      const tx = {
        id: uid(),
        type: 'venda',
        date: todayISO(),
        createdAt: Date.now(),
        amount: Number(amount.toFixed(2)),
        cost: Number(item.cost) || 0,
        paymentMethod,
        clientId: client ? client.id : '',
        clientName: client ? client.name : '',
        itemId: item.id,
        itemCode: item.code,
        description: `${item.code} · ${item.name} (${item.size})`
      };
      await dbPut('transactions', tx);
      state.transactions.unshift(tx);

      if (client && paymentMethod === 'Fiado') {
        client.debt = Number(((Number(client.debt) || 0) + amount).toFixed(2));
        await dbPut('clients', client);
      }

      await markChanged();
      closeModal();
      if (state.currentView === 'stock') renderStockView();
      if (state.currentView === 'finance') renderFinanceView();
      showToast(`Venda de ${formatBRL(amount)} registrada!`);
    };
  }

  function openEditItemModal(item) {
    openModal(`
      <h3 style="margin:0 0 12px;">Editar Item ${escapeHtml(item.code)}</h3>
      <div class="form-grid">
        <div class="form-group full">
          <label for="edName">Nome do produto *</label>
          <input id="edName" type="text" value="${escapeHtml(item.name)}" />
        </div>
        <div class="form-group">
          <label for="edPrice">Valor (R$) *</label>
          <input id="edPrice" type="number" step="0.50" min="0" value="${Number(item.price || 0).toFixed(2)}" />
        </div>
        <div class="form-group">
          <label for="edSize">Tamanho</label>
          <select id="edSize">
            ${SIZES.map((s) => `<option value="${s}" ${item.size === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="edCategory">Classificação</label>
          <select id="edCategory">
            ${CATEGORIES.map((c) => `<option value="${c}" ${item.category === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="edAudience">Público</label>
          <select id="edAudience">
            ${AUDIENCES.map((a) => `<option value="${a}" ${item.audience === a ? 'selected' : ''}>${a}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="edCondition">Estado</label>
          <select id="edCondition">
            ${CONDITIONS.map((c) => `<option value="${c}" ${item.condition === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label for="edStatus">Status</label>
          <select id="edStatus">
            <option value="Disponível" ${item.status === 'Disponível' ? 'selected' : ''}>Disponível</option>
            <option value="Reservado" ${item.status === 'Reservado' ? 'selected' : ''}>Reservado</option>
            <option value="Vendido" ${item.status === 'Vendido' ? 'selected' : ''}>Vendido</option>
            <option value="Arquivado" ${item.status === 'Arquivado' ? 'selected' : ''}>Arquivado</option>
          </select>
        </div>
        <div class="form-group full">
          <label for="edDetails">Detalhes / Observações</label>
          <input id="edDetails" type="text" value="${escapeHtml(item.details || '')}" />
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <button id="btnCancelEdItem" class="btn btn-secondary" style="flex:1;">Cancelar</button>
        <button id="btnSaveEdItem" class="btn btn-primary" style="flex:1;">Salvar</button>
      </div>
    `);

    document.getElementById('btnCancelEdItem').onclick = closeModal;
    document.getElementById('btnSaveEdItem').onclick = async () => {
      const name = document.getElementById('edName').value.trim();
      const price = Number(document.getElementById('edPrice').value);
      if (!name || isNaN(price) || price < 0) return showToast('Preencha nome e valor válidos.');

      item.name = name;
      item.price = Number(price.toFixed(2));
      item.size = document.getElementById('edSize').value;
      item.category = document.getElementById('edCategory').value;
      item.audience = document.getElementById('edAudience').value;
      item.condition = document.getElementById('edCondition').value;
      item.status = document.getElementById('edStatus').value;
      item.details = document.getElementById('edDetails').value.trim();
      item.updatedAt = Date.now();

      await dbPut('items', item);
      await markChanged();
      closeModal();
      renderStockView();
      showToast('Item atualizado!');
    };
  }

  // =========================================================================
  // 6. ABA CLIENTES (COMPRAS & FIADO)
  // =========================================================================
  function getClientBalance(client) {
    const debt = Number(client.debt) || 0;
    const credit = Number(client.credit) || 0;
    return { debt, credit };
  }

  function renderClientsView() {
    const totalDebt = state.clients.reduce((s, c) => s + (Number(c.debt) || 0), 0);
    const totalCredit = state.clients.reduce((s, c) => s + (Number(c.credit) || 0), 0);

    document.getElementById('clientsKpis').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-val">${state.clients.length}</div>
        <div class="kpi-lbl">Clientes</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-val ${totalDebt > 0 ? 'danger' : 'sage'}">${formatBRL(totalDebt)}</div>
        <div class="kpi-lbl">Fiado em aberto</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-val blue">${formatBRL(totalCredit)}</div>
        <div class="kpi-lbl">Créditos</div>
      </div>
    `;

    const q = state.clientSearch.trim().toLowerCase();
    const list = state.clients
      .filter((c) => !q || (c.name || '').toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'));

    const listEl = document.getElementById('clientsList');
    if (list.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state card">
          <div style="font-size:2.2rem;">👥</div>
          <h3>Nenhuma cliente cadastrada</h3>
          <p>Toque em <strong>+ Cliente</strong> no topo para acompanhar compras, fiado e créditos.</p>
        </div>
      `;
      return;
    }

    listEl.innerHTML = list.map((c) => {
      const { debt, credit } = getClientBalance(c);
      const clientSales = state.transactions.filter((t) => t.type === 'venda' && t.clientId === c.id);
      const boughtSum = clientSales.reduce((s, t) => s + (Number(t.amount) || 0), 0);

      return `
        <div class="item-card">
          <div class="item-card-top">
            <div class="client-avatar">${escapeHtml((c.name || '?').slice(0, 2).toUpperCase())}</div>
            <div class="item-body">
              <h3 class="item-name">${escapeHtml(c.name)}</h3>
              <div class="list-sub">${c.phone ? `📱 ${escapeHtml(c.phone)}` : 'Sem telefone'} · ${clientSales.length} compra(s) (${formatBRL(boughtSum)})</div>
              <div class="item-meta">
                ${debt > 0.01 ? `<span class="status-pill out">Deve ${formatBRL(debt)}</span>` : '<span class="status-pill ok">Em dia</span>'}
                ${credit > 0.01 ? `<span class="status-pill blue">Crédito ${formatBRL(credit)}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="item-actions">
            ${debt > 0.01 ? `<button type="button" class="btn btn-sage btn-xs" data-pay-debt="${escapeHtml(c.id)}">💵 Receber Fiado</button>` : ''}
            <button type="button" class="btn btn-secondary btn-xs" data-edit-client="${escapeHtml(c.id)}">✏️ Editar</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-edit-client]').forEach((btn) => {
      btn.onclick = () => {
        const c = state.clients.find((x) => x.id === btn.dataset.editClient);
        if (c) openClientModal(c);
      };
    });

    listEl.querySelectorAll('[data-pay-debt]').forEach((btn) => {
      btn.onclick = () => {
        const c = state.clients.find((x) => x.id === btn.dataset.payDebt);
        if (c) openReceiveDebtModal(c);
      };
    });
  }

  function openClientModal(existing = null) {
    const isEdit = Boolean(existing);
    openModal(`
      <h3 style="margin:0 0 12px;">${isEdit ? 'Editar Cliente' : 'Nova Cliente'}</h3>
      <div class="form-grid">
        <div class="form-group full">
          <label for="cliName">Nome *</label>
          <input id="cliName" type="text" value="${escapeHtml(existing ? existing.name : '')}" placeholder="Ex: Ana Paula" />
        </div>
        <div class="form-group">
          <label for="cliPhone">WhatsApp</label>
          <input id="cliPhone" type="tel" value="${escapeHtml(existing ? existing.phone : '')}" placeholder="51999999999" />
        </div>
        <div class="form-group">
          <label for="cliDebt">Fiado em aberto (R$)</label>
          <input id="cliDebt" type="number" step="0.50" min="0" value="${existing ? Number(existing.debt || 0).toFixed(2) : '0.00'}" />
        </div>
        <div class="form-group full">
          <label for="cliNotes">Observações</label>
          <input id="cliNotes" type="text" value="${escapeHtml(existing ? existing.notes : '')}" placeholder="Ex: Paga todo dia 10, veste M..." />
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <button id="btnCancelCli" class="btn btn-secondary" style="flex:1;">Cancelar</button>
        <button id="btnSaveCli" class="btn btn-primary" style="flex:1;">Salvar</button>
      </div>
    `);

    document.getElementById('btnCancelCli').onclick = closeModal;
    document.getElementById('btnSaveCli').onclick = async () => {
      const name = document.getElementById('cliName').value.trim();
      if (!name) return showToast('Informe o nome da cliente.');
      const phone = document.getElementById('cliPhone').value.trim();
      const debt = Math.max(0, Number(document.getElementById('cliDebt').value) || 0);
      const notes = document.getElementById('cliNotes').value.trim();

      const client = isEdit
        ? { ...existing, name, phone, debt: Number(debt.toFixed(2)), notes, updatedAt: Date.now() }
        : { id: uid(), name, phone, debt: Number(debt.toFixed(2)), credit: 0, notes, createdAt: Date.now(), updatedAt: Date.now() };

      await dbPut('clients', client);
      if (isEdit) {
        const idx = state.clients.findIndex((x) => x.id === client.id);
        if (idx >= 0) state.clients[idx] = client;
      } else {
        state.clients.push(client);
      }
      await markChanged();
      closeModal();
      renderClientsView();
      showToast('Cliente salva!');
    };
  }

  function openReceiveDebtModal(client) {
    const curDebt = Number(client.debt) || 0;
    openModal(`
      <h3 style="margin:0 0 6px;">💵 Receber Fiado — ${escapeHtml(client.name)}</h3>
      <p class="list-sub" style="margin:0 0 12px;">Saldo devedor atual: <strong>${formatBRL(curDebt)}</strong></p>
      <div class="form-grid">
        <div class="form-group">
          <label for="debtPayAmt">Valor recebido (R$) *</label>
          <input id="debtPayAmt" type="number" step="0.50" min="0.01" max="${curDebt.toFixed(2)}" value="${curDebt.toFixed(2)}" />
        </div>
        <div class="form-group">
          <label for="debtPayMethod">Forma de pagamento</label>
          <select id="debtPayMethod">
            <option value="Pix">Pix</option>
            <option value="Dinheiro">Dinheiro</option>
            <option value="Cartão">Cartão</option>
          </select>
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <button id="btnCancelDebt" class="btn btn-secondary" style="flex:1;">Cancelar</button>
        <button id="btnConfirmDebt" class="btn btn-sage" style="flex:1;">Registrar Recebimento</button>
      </div>
    `);

    document.getElementById('btnCancelDebt').onclick = closeModal;
    document.getElementById('btnConfirmDebt').onclick = async () => {
      const paid = Number(document.getElementById('debtPayAmt').value);
      if (!paid || paid <= 0) return showToast('Informe um valor maior que zero.');
      const method = document.getElementById('debtPayMethod').value;

      client.debt = Math.max(0, Number((curDebt - paid).toFixed(2)));
      client.updatedAt = Date.now();
      await dbPut('clients', client);

      const tx = {
        id: uid(),
        type: 'recebimento_fiado',
        date: todayISO(),
        createdAt: Date.now(),
        amount: Number(paid.toFixed(2)),
        paymentMethod: method,
        clientId: client.id,
        clientName: client.name,
        description: `Recebimento de fiado — ${client.name}`
      };
      await dbPut('transactions', tx);
      state.transactions.unshift(tx);
      await markChanged();
      closeModal();
      renderClientsView();
      showToast(`Recebido ${formatBRL(paid)} de ${client.name}!`);
    };
  }

  // =========================================================================
  // 7. ABA CAIXA (FECHAMENTO DO DIA, EXTRATO & AJUSTES/BACKUP)
  // =========================================================================
  function buildDayReportText(dateIso, daySales, dayAllTxs) {
    const receivedTxs = dayAllTxs.filter((t) => t.type === 'venda' || t.type === 'recebimento_fiado');
    const fiadoSales = daySales.filter((t) => t.paymentMethod === 'Fiado');
    const cashReceived = receivedTxs
      .filter((t) => t.paymentMethod !== 'Fiado')
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const fiadoTotal = fiadoSales.reduce((s, t) => s + (Number(t.amount) || 0), 0);
    const expenses = dayAllTxs
      .filter((t) => t.type === 'despesa')
      .reduce((s, t) => s + (Number(t.amount) || 0), 0);

    const byPay = {};
    receivedTxs.forEach((t) => {
      const m = t.paymentMethod || 'Pix';
      byPay[m] = (byPay[m] || 0) + (Number(t.amount) || 0);
    });

    const payLines = Object.entries(byPay).map(([m, v]) => `• ${m}: ${formatBRL(v)}`);

    return [
      `📊 *Fechamento — ${state.settings.storeName || 'Brechó'}* (${formatDateBR(dateIso)})`,
      `🛍️ *Peças vendidas:* ${daySales.length}`,
      `💵 *Entradas em caixa:* ${formatBRL(cashReceived)}`,
      ...(payLines.length ? payLines : []),
      ...(fiadoTotal > 0 ? [`📝 *Vendido no fiado:* ${formatBRL(fiadoTotal)}`] : []),
      ...(expenses > 0 ? [`➖ *Saídas/Despesas:* ${formatBRL(expenses)}`] : [])
    ].join('\n');
  }

  function renderFinanceView() {
    document.querySelectorAll('#financeSubTabs .subtab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.fintab === state.finTab);
    });
    document.getElementById('subviewFinDay').classList.toggle('hidden', state.finTab !== 'day');
    document.getElementById('subviewFinLedger').classList.toggle('hidden', state.finTab !== 'ledger');
    document.getElementById('subviewFinSettings').classList.toggle('hidden', state.finTab !== 'settings');

    const topBtn = document.getElementById('btnTopAction');
    document.getElementById('topTitle').textContent = state.finTab === 'settings' ? 'Ajustes & Backup' : 'Caixa & Vendas';
    topBtn.textContent = '+ Lançar';
    topBtn.classList.toggle('hidden', state.finTab === 'settings');

    if (state.finTab === 'day') {
      const dateInput = document.getElementById('finDayDate');
      dateInput.value = state.finDate;

      const dayAll = state.transactions.filter((t) => t.date === state.finDate);
      const daySales = dayAll.filter((t) => t.type === 'venda');
      const receivedTxs = dayAll.filter((t) => t.type === 'venda' || t.type === 'recebimento_fiado');
      const cashIn = receivedTxs.filter((t) => t.paymentMethod !== 'Fiado').reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const fiadoIn = daySales.filter((t) => t.paymentMethod === 'Fiado').reduce((s, t) => s + (Number(t.amount) || 0), 0);
      const expenses = dayAll.filter((t) => t.type === 'despesa').reduce((s, t) => s + (Number(t.amount) || 0), 0);

      document.getElementById('finDaySummaryText').textContent =
        `Data: ${formatDateBR(state.finDate)} · ${daySales.length} venda(s) registrada(s)`;

      document.getElementById('finDayKpis').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-val sage">${formatBRL(cashIn)}</div>
          <div class="kpi-lbl">Caixa recebido</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val" style="color:var(--amber);">${formatBRL(fiadoIn)}</div>
          <div class="kpi-lbl">No fiado</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-val danger">${formatBRL(expenses)}</div>
          <div class="kpi-lbl">Saídas</div>
        </div>
      `;

      const byPay = {};
      receivedTxs.forEach((t) => {
        const m = t.paymentMethod || 'Pix';
        byPay[m] = (byPay[m] || 0) + (Number(t.amount) || 0);
      });
      const payEntries = Object.entries(byPay);
      document.getElementById('finPaymentBreakdown').innerHTML = payEntries.length === 0
        ? '<div class="list-sub">Sem movimentações nesta data.</div>'
        : payEntries.map(([m, v]) => `
            <div class="list-row">
              <div class="list-title">${escapeHtml(m)}</div>
              <strong>${formatBRL(v)}</strong>
            </div>
          `).join('');

      const salesEl = document.getElementById('finDaySalesList');
      salesEl.innerHTML = dayAll.length === 0
        ? '<div class="list-sub">Nenhum lançamento nesta data.</div>'
        : dayAll
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
            .map((t) => {
              const isOut = t.type === 'despesa';
              return `
                <div class="list-row">
                  <div class="list-info">
                    <div class="list-title">${escapeHtml(t.description)}</div>
                    <div class="list-sub">${escapeHtml(t.paymentMethod || 'Pix')}${t.clientName ? ` · ${escapeHtml(t.clientName)}` : ''}</div>
                  </div>
                  <div class="list-right">
                    <strong style="color:${isOut ? 'var(--danger)' : 'var(--sage)'};">${isOut ? '−' : '+'}${formatBRL(t.amount)}</strong>
                  </div>
                </div>
              `;
            }).join('');
    } else if (state.finTab === 'ledger') {
      const sorted = [...state.transactions].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      document.getElementById('finLedgerCount').textContent = `${sorted.length} registro(s)`;
      const ledgerEl = document.getElementById('finLedgerList');
      ledgerEl.innerHTML = sorted.length === 0
        ? '<div class="list-sub">Nenhuma movimentação registrada ainda.</div>'
        : sorted.map((t) => {
            const isOut = t.type === 'despesa';
            return `
              <div class="list-row">
                <div class="list-info">
                  <div class="list-title">${escapeHtml(t.description)}</div>
                  <div class="list-sub">${formatDateBR(t.date)} · ${escapeHtml(t.paymentMethod || 'Pix')}${t.clientName ? ` · ${escapeHtml(t.clientName)}` : ''}</div>
                </div>
                <div class="list-right">
                  <strong style="color:${isOut ? 'var(--danger)' : 'var(--sage)'};">${isOut ? '−' : '+'}${formatBRL(t.amount)}</strong>
                  <button type="button" class="btn btn-danger btn-xs" data-del-tx="${escapeHtml(t.id)}" title="Excluir">✕</button>
                </div>
              </div>
            `;
          }).join('');

      ledgerEl.querySelectorAll('[data-del-tx]').forEach((btn) => {
        btn.onclick = async () => {
          const tx = state.transactions.find((x) => x.id === btn.dataset.delTx);
          if (!tx) return;
          if (!confirm(`Excluir "${tx.description}" (${formatBRL(tx.amount)})?`)) return;
          await dbDelete('transactions', tx.id);
          state.transactions = state.transactions.filter((x) => x.id !== tx.id);
          await markChanged();
          renderFinanceView();
          showToast('Lançamento removido.');
        };
      });
    } else if (state.finTab === 'settings') {
      document.getElementById('setStoreName').value = state.settings.storeName || '';
      document.getElementById('setPixKey').value = state.settings.pixKey || '';
      document.getElementById('setCaptionFooter').value = state.settings.captionFooter || '';
      document.getElementById('lastBackupInfo').textContent = state.settings.lastBackupAt
        ? `Último backup: ${formatDateTime(state.settings.lastBackupAt)} · Alterações: ${state.settings.changesSinceBackup || 0}`
        : `Nenhum backup realizado ainda · Alterações: ${state.settings.changesSinceBackup || 0}`;
    }
  }

  function openManualTxModal() {
    openModal(`
      <h3 style="margin:0 0 12px;">Novo Lançamento no Caixa</h3>
      <div class="form-grid">
        <div class="form-group">
          <label for="mTxType">Tipo</label>
          <select id="mTxType">
            <option value="venda">Entrada / Venda avulsa</option>
            <option value="despesa">Saída / Despesa</option>
          </select>
        </div>
        <div class="form-group">
          <label for="mTxAmount">Valor (R$) *</label>
          <input id="mTxAmount" type="number" step="0.50" min="0.01" placeholder="0,00" />
        </div>
        <div class="form-group full">
          <label for="mTxDesc">Descrição *</label>
          <input id="mTxDesc" type="text" placeholder="Ex: Sacolas, Frete, Venda extra..." />
        </div>
        <div class="form-group">
          <label for="mTxMethod">Pagamento</label>
          <select id="mTxMethod">
            <option value="Pix">Pix</option>
            <option value="Dinheiro">Dinheiro</option>
            <option value="Cartão">Cartão</option>
          </select>
        </div>
        <div class="form-group">
          <label for="mTxDate">Data</label>
          <input id="mTxDate" type="date" value="${escapeHtml(state.finDate || todayISO())}" />
        </div>
      </div>
      <div style="display:flex; gap:8px; margin-top:10px;">
        <button id="btnCancelMTx" class="btn btn-secondary" style="flex:1;">Cancelar</button>
        <button id="btnSaveMTx" class="btn btn-primary" style="flex:1;">Salvar</button>
      </div>
    `);

    document.getElementById('btnCancelMTx').onclick = closeModal;
    document.getElementById('btnSaveMTx').onclick = async () => {
      const type = document.getElementById('mTxType').value;
      const amount = Number(document.getElementById('mTxAmount').value);
      const description = document.getElementById('mTxDesc').value.trim();
      const paymentMethod = document.getElementById('mTxMethod').value;
      const date = document.getElementById('mTxDate').value || todayISO();

      if (!amount || amount <= 0 || !description) {
        return showToast('Informe valor e descrição.');
      }

      const tx = {
        id: uid(),
        type,
        date,
        createdAt: Date.now(),
        amount: Number(amount.toFixed(2)),
        paymentMethod,
        description
      };
      await dbPut('transactions', tx);
      state.transactions.unshift(tx);
      await markChanged();
      closeModal();
      renderFinanceView();
      showToast('Lançamento salvo!');
    };
  }

  // =========================================================================
  // 8. BACKUP JSON & EXPORTAÇÃO CSV
  // =========================================================================
  function createBackupPayload() {
    return {
      app: 'brecho_gestao_pwa',
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      settings: state.settings,
      items: state.items,
      clients: state.clients,
      transactions: state.transactions
    };
  }

  async function recordBackupDone() {
    state.settings.lastBackupAt = Date.now();
    state.settings.changesSinceBackup = 0;
    await dbPut('settings', state.settings);
    state.bannerDismissed = false;
    updateBackupBanner();
    if (state.currentView === 'finance' && state.finTab === 'settings') {
      renderFinanceView();
    }
  }

  function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function exportBackupJson() {
    const json = JSON.stringify(createBackupPayload(), null, 2);
    downloadFile(json, `backup-brecho-${todayISO()}.json`, 'application/json');
    await recordBackupDone();
    showToast('Backup (.json) baixado!');
  }

  async function shareBackupJson() {
    const json = JSON.stringify(createBackupPayload(), null, 2);
    const filename = `backup-brecho-${todayISO()}.json`;
    const file = new File([json], filename, { type: 'application/json' });

    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ title: filename, files: [file] });
        await recordBackupDone();
        showToast('Backup compartilhado!');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    await exportBackupJson();
  }

  async function importBackupJson(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!data || !Array.isArray(data.items) || !Array.isArray(data.transactions)) {
        return showToast('Arquivo de backup inválido.');
      }
      if (!confirm(`Restaurar backup com ${data.items.length} item(ns) e ${data.transactions.length} lançamento(s)? Isso substituirá os dados atuais deste aparelho.`)) {
        return;
      }

      await dbClear('items');
      await dbClear('clients');
      await dbClear('transactions');
      await dbClear('settings');

      for (const it of data.items) await dbPut('items', it);
      for (const c of (data.clients || [])) await dbPut('clients', c);
      for (const t of data.transactions) await dbPut('transactions', t);

      const mergedSettings = {
        ...DEFAULT_SETTINGS,
        ...(data.settings || {}),
        key: 'brecho_defaults',
        lastBackupAt: Date.now(),
        changesSinceBackup: 0
      };
      await dbPut('settings', mergedSettings);

      state.items = data.items;
      state.clients = data.clients || [];
      state.transactions = data.transactions;
      state.settings = mergedSettings;
      applyTheme(state.settings.darkMode);

      switchView(state.currentView);
      showToast('Backup restaurado com sucesso!');
    } catch {
      showToast('Falha ao ler o arquivo de backup.');
    }
  }

  function exportSalesCsv() {
    const header = ['Data', 'Tipo', 'Codigo', 'Descricao', 'Pagamento', 'Cliente', 'Valor'];
    const rows = state.transactions.map((t) => [
      t.date || '',
      t.type || '',
      t.itemCode || '',
      String(t.description || '').replace(/;/g, ','),
      t.paymentMethod || '',
      String(t.clientName || '').replace(/;/g, ','),
      String((Number(t.amount) || 0).toFixed(2)).replace('.', ',')
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.join(';')).join('\n');
    downloadFile(csv, `vendas-brecho-${todayISO()}.csv`, 'text/csv;charset=utf-8;');
    showToast('Planilha de vendas (.csv) exportada!');
  }

  // =========================================================================
  // 9. TEMA & EVENTOS
  // =========================================================================
  function applyTheme(isDark) {
    const dark = Boolean(isDark);
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
    else document.documentElement.removeAttribute('data-theme');
    try { localStorage.setItem('brecho_dark_mode', dark ? '1' : '0'); } catch {}
    const btn = document.getElementById('btnThemeToggle');
    if (btn) btn.textContent = dark ? '☀️' : '🌙';
  }

  function bindEvents() {
    document.querySelectorAll('#bottomNav .nav-btn').forEach((btn) => {
      btn.onclick = () => switchView(btn.dataset.nav);
    });

    document.getElementById('btnThemeToggle').onclick = async () => {
      state.settings.darkMode = !state.settings.darkMode;
      applyTheme(state.settings.darkMode);
      await dbPut('settings', state.settings);
    };

    document.getElementById('btnTopAction').onclick = () => {
      if (state.currentView === 'stock') switchView('launch');
      else if (state.currentView === 'clients') openClientModal(null);
      else if (state.currentView === 'finance') openManualTxModal();
    };

    document.getElementById('btnBannerBackup').onclick = () => {
      state.finTab = 'settings';
      switchView('finance');
    };
    document.getElementById('btnBannerDismiss').onclick = () => {
      state.bannerDismissed = true;
      updateBackupBanner();
    };

    // Lançamento
    ['launchName', 'launchPrice', 'launchSize', 'launchCategory', 'launchAudience', 'launchCondition', 'launchDetails'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('input', refreshLaunchCaption);
      if (el) el.addEventListener('change', refreshLaunchCaption);
    });

    document.getElementById('launchCameraInput').onchange = async (e) => {
      await handleLaunchPhotoFiles(e.target.files);
      e.target.value = '';
    };
    document.getElementById('launchGalleryInput').onchange = async (e) => {
      await handleLaunchPhotoFiles(e.target.files);
      e.target.value = '';
    };

    document.getElementById('btnLaunchShareAndStock').onclick = async () => {
      const caption = document.getElementById('launchCaptionPreview').value.trim();
      const saved = await saveLaunchedItemToStock(caption);
      if (!saved) return;
      clearLaunchForm(true);
      renderLaunchView();
      await shareItemToNetworks(saved, caption);
    };

    document.getElementById('btnLaunchOnlyStock').onclick = async () => {
      const caption = document.getElementById('launchCaptionPreview').value.trim();
      const saved = await saveLaunchedItemToStock(caption);
      if (!saved) return;
      clearLaunchForm(true);
      renderLaunchView();
      showToast(`${saved.code} salvo no estoque!`);
    };

    document.getElementById('btnLaunchClear').onclick = () => {
      clearLaunchForm(false);
      showToast('Campos limpos.');
    };

    // Estoque
    document.getElementById('stockSearchInput').oninput = (e) => {
      state.stockSearch = e.target.value;
      renderStockView();
    };
    document.getElementById('stockCategoryChips').onclick = (e) => {
      const chip = e.target.closest('[data-scat]');
      if (!chip) return;
      state.stockCategory = chip.dataset.scat;
      renderStockView();
    };
    document.getElementById('stockStatusChips').onclick = (e) => {
      const chip = e.target.closest('[data-sstatus]');
      if (!chip) return;
      state.stockStatus = chip.dataset.sstatus;
      renderStockView();
    };

    // Clientes
    document.getElementById('clientSearchInput').oninput = (e) => {
      state.clientSearch = e.target.value;
      renderClientsView();
    };

    // Caixa & Ajustes
    document.querySelectorAll('#financeSubTabs .subtab').forEach((btn) => {
      btn.onclick = () => {
        state.finTab = btn.dataset.fintab;
        switchView('finance');
      };
    });

    document.getElementById('finDayDate').onchange = (e) => {
      if (e.target.value) {
        state.finDate = e.target.value;
        renderFinanceView();
      }
    };

    document.getElementById('btnFinToday').onclick = () => {
      state.finDate = todayISO();
      renderFinanceView();
    };

    document.getElementById('btnCopyDayReport').onclick = async () => {
      const dayAll = state.transactions.filter((t) => t.date === state.finDate);
      const daySales = dayAll.filter((t) => t.type === 'venda');
      const txt = buildDayReportText(state.finDate, daySales, dayAll);
      try {
        await navigator.clipboard.writeText(txt);
        showToast('Resumo do dia copiado!');
      } catch {
        openModal(`<h3 style="margin:0 0 10px;">Resumo do Dia</h3><textarea style="width:100%;min-height:160px;">${escapeHtml(txt)}</textarea><button id="btnCloseRep" class="btn btn-primary btn-block" style="margin-top:10px;">Fechar</button>`);
        document.getElementById('btnCloseRep').onclick = closeModal;
      }
    };

    document.getElementById('btnSaveSettings').onclick = async () => {
      state.settings.storeName = document.getElementById('setStoreName').value.trim() || 'Brechó';
      state.settings.pixKey = document.getElementById('setPixKey').value.trim();
      state.settings.captionFooter = document.getElementById('setCaptionFooter').value.trim();
      await dbPut('settings', state.settings);
      refreshLaunchCaption();
      showToast('Configurações salvas!');
    };

    document.getElementById('btnShareBackup').onclick = shareBackupJson;
    document.getElementById('btnExportBackup').onclick = exportBackupJson;
    document.getElementById('importBackupInput').onchange = async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (f) await importBackupJson(f);
    };
    document.getElementById('btnExportCsvSales').onclick = exportSalesCsv;

    document.getElementById('btnForceUpdateApp').onclick = async () => {
      if (!confirm('Atualizar arquivos do app sem apagar seus dados salvos?')) return;
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      const base = window.location.href.split('?')[0].split('#')[0];
      window.location.replace(`${base}?v=${APP_VERSION}_${Date.now()}`);
    };

    document.getElementById('modalBackdrop').onclick = (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    };
  }

  // =========================================================================
  // 10. INICIALIZAÇÃO
  // =========================================================================
  async function init() {
    await openDB();
    const [items, clients, transactions, settingsList] = await Promise.all([
      dbGetAll('items'),
      dbGetAll('clients'),
      dbGetAll('transactions'),
      dbGetAll('settings')
    ]);

    state.items = items;
    state.clients = clients;
    state.transactions = transactions;
    const savedSettings = settingsList.find((s) => s.key === 'brecho_defaults');
    if (savedSettings) {
      state.settings = { ...DEFAULT_SETTINGS, ...savedSettings };
    }

    applyTheme(state.settings.darkMode);
    bindEvents();
    switchView('launch');
  }

  init().catch((err) => {
    console.error(err);
    showToast('Erro ao iniciar o aplicativo.');
  });
})();