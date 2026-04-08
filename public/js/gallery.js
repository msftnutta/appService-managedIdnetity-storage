(() => {
  'use strict';

  let allItems = [];
  let filteredItems = [];
  let currentIndex = 0;
  let currentFilter = 'all';
  let currentView = 'grid';

  const gallery = document.getElementById('gallery');
  const loadingState = document.getElementById('loadingState');
  const errorState = document.getElementById('errorState');
  const emptyState = document.getElementById('emptyState');
  const errorMessage = document.getElementById('errorMessage');
  const containerBadge = document.getElementById('containerBadge');
  const countBadge = document.getElementById('countBadge');
  const lightbox = document.getElementById('lightbox');
  const lightboxContent = document.getElementById('lightboxContent');
  const lightboxName = document.getElementById('lightboxName');
  const lightboxMeta = document.getElementById('lightboxMeta');
  const lightboxClose = document.getElementById('lightboxClose');
  const lightboxPrev = document.getElementById('lightboxPrev');
  const lightboxNext = document.getElementById('lightboxNext');

  // ── State helpers ──────────────────────────────────────────
  function showState(name) {
    loadingState.classList.toggle('hidden', name !== 'loading');
    errorState.classList.toggle('hidden', name !== 'error');
    emptyState.classList.toggle('hidden', name !== 'empty');
    gallery.classList.toggle('hidden', name !== 'gallery');
  }

  // ── Format helpers ─────────────────────────────────────────
  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatDate(isoString) {
    if (!isoString) return '';
    return new Date(isoString).toLocaleDateString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric'
    });
  }

  // ── Load media from API ────────────────────────────────────
  async function loadMedia() {
    showState('loading');
    try {
      const response = await fetch('/api/media');
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${response.status}`);
      }
      const data = await response.json();
      allItems = data.items || [];

      // Update header badges
      containerBadge.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
        </svg>
        ${escapeHtml(data.container)}
      `;

      applyFilter(currentFilter);
    } catch (err) {
      console.error('loadMedia error:', err);
      errorMessage.textContent = err.message || 'An unexpected error occurred.';
      showState('error');
    }
  }

  // ── Filter ─────────────────────────────────────────────────
  function applyFilter(filter) {
    currentFilter = filter;

    if (filter === 'image') {
      filteredItems = allItems.filter(i => !i.isVideo);
    } else if (filter === 'video') {
      filteredItems = allItems.filter(i => i.isVideo);
    } else {
      filteredItems = [...allItems];
    }

    countBadge.innerHTML = `
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <rect x="3" y="3" width="18" height="18" rx="2"/>
        <path d="M9 9h6M9 12h6M9 15h4"/>
      </svg>
      ${filteredItems.length} item${filteredItems.length !== 1 ? 's' : ''}
    `;

    if (filteredItems.length === 0) {
      showState('empty');
      return;
    }

    renderGallery();
    showState('gallery');
  }

  // ── Render gallery ─────────────────────────────────────────
  function renderSkeletons(count = 8) {
    gallery.innerHTML = Array.from({ length: count }).map(() => `
      <div class="skeleton-card">
        <div class="skeleton skeleton-img"></div>
        <div class="skeleton skeleton-foot"></div>
      </div>
    `).join('');
    showState('gallery');
  }

  function renderGallery() {
    gallery.innerHTML = '';

    filteredItems.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.animationDelay = `${Math.min(index * 40, 400)}ms`;
      card.dataset.index = index;

      if (item.isVideo) {
        card.innerHTML = `
          <div class="card-media">
            <video src="${escapeHtml(item.url)}" muted preload="metadata" playsinline></video>
          </div>
          <div class="card-overlay">
            <div class="card-overlay-content">
              <div class="play-btn">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="white"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              </div>
            </div>
          </div>
          <div class="card-footer">
            <span class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(getShortName(item.name))}</span>
            <span class="card-type video">Video</span>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="card-media">
            <img
              src="${escapeHtml(item.url)}"
              alt="${escapeHtml(item.name)}"
              loading="lazy"
              decoding="async"
            />
          </div>
          <div class="card-overlay"></div>
          <div class="card-footer">
            <span class="card-name" title="${escapeHtml(item.name)}">${escapeHtml(getShortName(item.name))}</span>
            <span class="card-type image">Image</span>
          </div>
        `;
      }

      card.addEventListener('click', () => openLightbox(index));
      gallery.appendChild(card);
    });
  }

  function getShortName(name) {
    const parts = name.split('/');
    return parts[parts.length - 1];
  }

  // ── Lightbox ───────────────────────────────────────────────
  function openLightbox(index) {
    currentIndex = index;
    renderLightboxItem();
    lightbox.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    // Stop any playing video
    const video = lightboxContent.querySelector('video');
    if (video) { video.pause(); video.src = ''; }
    lightbox.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderLightboxItem() {
    const item = filteredItems[currentIndex];
    if (!item) return;

    // Stop previous video if any
    const prevVideo = lightboxContent.querySelector('video');
    if (prevVideo) prevVideo.src = '';

    if (item.isVideo) {
      lightboxContent.innerHTML = `
        <video src="${escapeHtml(item.url)}" controls autoplay playsinline style="max-width:100%;max-height:calc(100vh - 200px);border-radius:8px;"></video>
      `;
    } else {
      lightboxContent.innerHTML = `
        <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.name)}" />
      `;
    }

    lightboxName.textContent = getShortName(item.name);
    lightboxMeta.textContent = [
      item.isVideo ? 'Video' : 'Image',
      formatBytes(item.size),
      formatDate(item.lastModified)
    ].filter(Boolean).join(' · ');

    lightboxPrev.disabled = currentIndex === 0;
    lightboxNext.disabled = currentIndex === filteredItems.length - 1;
  }

  // ── XSS-safe HTML escape ───────────────────────────────────
  function escapeHtml(str) {
    if (typeof str !== 'string') return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // ── Event listeners ────────────────────────────────────────

  // Filter buttons
  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      applyFilter(btn.dataset.filter);
    });
  });

  // View toggle
  document.querySelectorAll('.view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentView = btn.dataset.view;
      gallery.className = `gallery ${currentView}-view`;
      if (filteredItems.length > 0) renderGallery();
    });
  });

  // Lightbox controls
  lightboxClose.addEventListener('click', closeLightbox);

  lightboxPrev.addEventListener('click', () => {
    if (currentIndex > 0) { currentIndex--; renderLightboxItem(); }
  });

  lightboxNext.addEventListener('click', () => {
    if (currentIndex < filteredItems.length - 1) { currentIndex++; renderLightboxItem(); }
  });

  // Close lightbox on backdrop click
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (lightbox.classList.contains('hidden')) return;
    if (e.key === 'Escape') closeLightbox();
    if (e.key === 'ArrowLeft' && currentIndex > 0) { currentIndex--; renderLightboxItem(); }
    if (e.key === 'ArrowRight' && currentIndex < filteredItems.length - 1) { currentIndex++; renderLightboxItem(); }
  });

  // ── Init ───────────────────────────────────────────────────
  renderSkeletons();
  loadMedia();
})();
