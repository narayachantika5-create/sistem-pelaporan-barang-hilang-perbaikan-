import { supabase } from './supabaseClient.js';
import { requireAuth, logoutUser } from './auth.js';
import {
  escapeHTML,
  formatJenisLaporan,
  formatStatusLaporan,
  formatStatusClaim,
  formatDateTime,
  renderImageOrPlaceholder,
  showToast,
  setButtonLoading
} from './utils.js';
import {
  CLAIM_FIELDS,
  renderClaimAnswersHtml,
  createClaimFormController,
  createAdminDecisionController,
  createDeleteLaporanController
} from './claimHelpers.js';

let currentProfile = null;
let activeTab = 'daftar';
let activeFilter = 'all';
let searchQuery = '';
let cachedLaporan = [];
let userLatestClaimsMap = new Map();
let pendingClaimCounts = new Map();
let claimFormController = null;
let adminDecisionController = null;
let deleteLaporanController = null;

const navUserAvatar = document.getElementById('nav-user-avatar');
const navUserName = document.getElementById('nav-user-name');
const navUserRole = document.getElementById('nav-user-role');
const pageHeading = document.getElementById('page-heading');
const statsGrid = document.getElementById('stats-grid');
const statTotal = document.getElementById('stat-total');
const statMenemukan = document.getElementById('stat-menemukan');
const statKehilangan = document.getElementById('stat-kehilangan');
const statBelum = document.getElementById('stat-belum');
const logoutBtn = document.getElementById('logout-btn');
const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');
const tabButtons = document.querySelectorAll('.tab-btn');
const daftarToolbar = document.getElementById('daftar-toolbar');
const filterChips = document.querySelectorAll('.filter-chip');
const searchInput = document.getElementById('search-input');
const contentArea = document.getElementById('content-area');

const claimModal = document.getElementById('claim-modal');
const adminDecisionModal = document.getElementById('admin-decision-modal');
const deleteLaporanModal = document.getElementById('delete-laporan-modal');

async function init() {
  const auth = await requireAuth();
  if (!auth) return;

  currentProfile = auth.profile;
  navUserName.textContent = currentProfile.nama;
  navUserRole.textContent = currentProfile.tipe_user;
  if (navUserAvatar) {
    navUserAvatar.textContent = (currentProfile.nama || 'U').trim().charAt(0).toUpperCase();
  }

  claimFormController = createClaimFormController({
    modalEl: claimModal,
    getProfile: () => currentProfile,
    onSuccess: async () => {
      await loadActiveTab();
    }
  });

  adminDecisionController = createAdminDecisionController({
    modalEl: adminDecisionModal,
    onSuccess: async () => {
      await fetchRiwayatClaim();
    }
  });

  deleteLaporanController = createDeleteLaporanController({
    modalEl: deleteLaporanModal,
    onSuccess: async () => {
      await fetchDaftarLaporan();
    }
  });

  const params = new URLSearchParams(window.location.search);
  if (params.get('tab') === 'riwayat') {
    activeTab = 'riwayat';
    syncTabUI();
  }

  bindEvents();
  await loadActiveTab();
}

function bindEvents() {
  logoutBtn.addEventListener('click', logoutUser);
  if (sidebarLogoutBtn) sidebarLogoutBtn.addEventListener('click', logoutUser);

  tabButtons.forEach((btn) => {
    btn.addEventListener('click', async () => {
      activeTab = btn.dataset.tab;
      syncTabUI();
      await loadActiveTab();
    });
  });

  filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      activeFilter = chip.dataset.filter;
      filterChips.forEach((c) => c.classList.toggle('active', c === chip));
      renderDaftarLaporan();
    });
  });

  searchInput.addEventListener('input', (e) => {
    searchQuery = e.target.value.trim().toLowerCase();
    renderDaftarLaporan();
  });
}

function syncTabUI() {
  tabButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === activeTab);
  });
  daftarToolbar.style.display = activeTab === 'daftar' ? 'flex' : 'none';
  if (statsGrid) statsGrid.style.display = activeTab === 'daftar' ? 'grid' : 'none';
  if (pageHeading) {
    pageHeading.textContent = activeTab === 'daftar' ? 'Overview' : 'Riwayat Claim';
  }
  const nextUrl = activeTab === 'riwayat' ? 'beranda.html?tab=riwayat' : 'beranda.html';
  if (window.location.pathname.endsWith('beranda.html')) {
    window.history.replaceState(null, '', nextUrl);
  }
}

async function loadActiveTab() {
  contentArea.innerHTML = '<div class="state-box">Memuat data...</div>';
  if (activeTab === 'daftar') {
    await fetchDaftarLaporan();
  } else {
    await fetchRiwayatClaim();
  }
}

async function fetchDaftarLaporan() {
  const { data, error } = await supabase
    .from('laporan')
    .select(`
      id,
      jenis_laporan,
      status,
      id_pelapor,
      created_at,
      barang:id_barang ( id, nama_barang, jenis, lokasi, deskripsi, foto ),
      pelapor:id_pelapor ( nim, nama, username )
    `)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) {
    contentArea.innerHTML = `<div class="state-box">Gagal memuat daftar laporan: ${escapeHTML(error.message)}</div>`;
    return;
  }

  cachedLaporan = data || [];
  updateStats(cachedLaporan);

  if (currentProfile.tipe_user === 'reguler') {
    const { data: myClaims } = await supabase
      .from('claim')
      .select(CLAIM_FIELDS)
      .eq('id_claim', currentProfile.nim)
      .order('created_at', { ascending: false });

    userLatestClaimsMap = new Map();
    (myClaims || []).forEach((c) => {
      if (!userLatestClaimsMap.has(c.id_laporan)) {
        userLatestClaimsMap.set(c.id_laporan, c);
      }
    });
  } else {
    const { data: pendingClaims } = await supabase
      .from('claim')
      .select('id_laporan')
      .eq('status', 'menunggu_acc');

    pendingClaimCounts = new Map();
    (pendingClaims || []).forEach((c) => {
      pendingClaimCounts.set(c.id_laporan, (pendingClaimCounts.get(c.id_laporan) || 0) + 1);
    });
    updateAdminRiwayatTabLabel((pendingClaims || []).length);
  }

  renderDaftarLaporan();
}

function updateAdminRiwayatTabLabel(pendingTotal) {
  const topRiwayatBtn = document.querySelector('.topbar .tab-btn[data-tab="riwayat"]');
  if (topRiwayatBtn) {
    topRiwayatBtn.textContent =
      pendingTotal > 0 ? `Riwayat Claim (${pendingTotal})` : 'Riwayat Claim';
  }
}

function updateStats(list) {
  if (!statTotal) return;
  statTotal.textContent = String(list.length);
  statMenemukan.textContent = String(list.filter((i) => i.jenis_laporan === 'menemukan').length);
  statKehilangan.textContent = String(list.filter((i) => i.jenis_laporan === 'kehilangan').length);
  statBelum.textContent = String(list.filter((i) => i.status === 'belum_diclaim').length);
}

function buildStudentClaimButton(item, isOwnReport, latestClaim) {
  if (isOwnReport) {
    const deleteOwnBtn =
      item.status === 'belum_diclaim'
        ? `<button type="button" class="btn btn-secondary btn-sm btn-delete-own-laporan" data-id="${escapeHTML(item.id)}">Hapus</button>`
        : '';
    return `<button type="button" class="btn btn-outline btn-sm" disabled>Laporan Anda</button>${deleteOwnBtn}`;
  }
  if (item.status === 'diclaim') {
    return `<button type="button" class="btn btn-outline btn-sm" disabled>Sudah Diclaim</button>`;
  }
  if (!latestClaim) {
    return `<button type="button" class="btn btn-primary btn-sm btn-open-claim" data-id="${escapeHTML(item.id)}">Claim</button>`;
  }
  if (latestClaim.status === 'menunggu_acc') {
    return `<button type="button" class="btn btn-outline btn-sm" disabled>Menunggu ACC</button>`;
  }
  if (latestClaim.status === 'perlu_bukti') {
    return `<button type="button" class="btn btn-accent btn-sm btn-update-bukti" data-id="${escapeHTML(item.id)}">Lengkapi Bukti</button>`;
  }
  if (latestClaim.status === 'acc_reject') {
    return `<button type="button" class="btn btn-primary btn-sm btn-resubmit-claim" data-id="${escapeHTML(item.id)}">Ajukan Kembali</button>`;
  }
  return `<button type="button" class="btn btn-outline btn-sm" disabled>Sudah Diclaim</button>`;
}

function renderDaftarLaporan() {
  const filtered = cachedLaporan.filter((item) => {
    if (activeFilter === 'menemukan' && item.jenis_laporan !== 'menemukan') return false;
    if (activeFilter === 'kehilangan' && item.jenis_laporan !== 'kehilangan') return false;
    if (activeFilter === 'belum_diclaim' && item.status !== 'belum_diclaim') return false;

    if (searchQuery) {
      const namaBarang = (item.barang?.nama_barang || '').toLowerCase();
      const lokasi = (item.barang?.lokasi || '').toLowerCase();
      const pelapor = (item.pelapor?.nama || '').toLowerCase();
      if (
        !namaBarang.includes(searchQuery) &&
        !lokasi.includes(searchQuery) &&
        !pelapor.includes(searchQuery)
      ) {
        return false;
      }
    }
    return true;
  });

  if (filtered.length === 0) {
    contentArea.innerHTML = '<div class="state-box">Belum ada laporan barang yang sesuai.</div>';
    return;
  }

  const isAdmin = currentProfile.tipe_user === 'admin';

  contentArea.innerHTML = filtered
    .map((item) => {
      const namaBarang = item.barang?.nama_barang || 'Tanpa Nama';
      const namaPelapor = item.pelapor?.nama || item.id_pelapor;
      const isOwnReport = item.id_pelapor === currentProfile.nim;
      const latestClaim = userLatestClaimsMap.get(item.id);
      const statusBadgeClass = item.status === 'diclaim' ? 'badge-diclaim' : 'badge-belum';
      const pendingCount = isAdmin ? pendingClaimCounts.get(item.id) || 0 : 0;

      let claimBtnHtml = '';
      if (!isAdmin) {
        claimBtnHtml = buildStudentClaimButton(item, isOwnReport, latestClaim);
      } else {
        if (pendingCount > 0) {
          claimBtnHtml += `<button type="button" class="btn btn-accent btn-sm btn-goto-riwayat">Tinjau Claim (${pendingCount})</button>`;
        }
        claimBtnHtml += `<button type="button" class="btn btn-secondary btn-sm btn-delete-laporan" data-id="${escapeHTML(item.id)}">Hapus</button>`;
      }

      return `
        <article class="report-card">
          <div class="report-card-left">
            <div class="thumb-box">
              ${renderImageOrPlaceholder(item.barang?.foto, namaBarang, false)}
            </div>
            <div class="report-info">
              <div class="report-name">${escapeHTML(namaBarang)}</div>
              <div class="report-meta">Pelapor: ${escapeHTML(namaPelapor)} &bull; Lokasi: ${escapeHTML(item.barang?.lokasi || '-')}</div>
              <div class="badge-row">
                <span class="badge badge-${escapeHTML(item.jenis_laporan)}">${formatJenisLaporan(item.jenis_laporan)}</span>
                <span class="badge ${statusBadgeClass}">${formatStatusLaporan(item.status)}</span>
                ${
                  !isAdmin && latestClaim && latestClaim.status === 'perlu_bukti'
                    ? `<span class="badge badge-perlu_bukti">Perlu Bukti Tambahan</span>`
                    : ''
                }
                ${
                  !isAdmin && latestClaim && latestClaim.status === 'acc_reject' && item.status === 'belum_diclaim'
                    ? `<span class="badge badge-acc_reject">Klaim Sebelumnya Ditolak</span>`
                    : ''
                }
                ${
                  pendingCount > 0
                    ? `<span class="badge badge-menunggu_acc">${pendingCount} Menunggu ACC</span>`
                    : ''
                }
              </div>
            </div>
          </div>
          <div class="report-actions">
            <a href="detail-laporan.html?id=${encodeURIComponent(item.id)}" class="btn btn-primary btn-sm">Detail</a>
            ${claimBtnHtml}
          </div>
        </article>
      `;
    })
    .join('');

  contentArea.querySelectorAll('.btn-open-claim').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = cachedLaporan.find((l) => l.id === btn.dataset.id);
      if (target) claimFormController.open({ laporan: target, mode: 'create' });
    });
  });

  contentArea.querySelectorAll('.btn-update-bukti').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = cachedLaporan.find((l) => l.id === btn.dataset.id);
      const existingClaim = userLatestClaimsMap.get(btn.dataset.id);
      if (target && existingClaim) {
        claimFormController.open({ laporan: target, mode: 'update_bukti', existingClaim });
      }
    });
  });

  contentArea.querySelectorAll('.btn-resubmit-claim').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = cachedLaporan.find((l) => l.id === btn.dataset.id);
      const existingClaim = userLatestClaimsMap.get(btn.dataset.id);
      if (target) {
        claimFormController.open({ laporan: target, mode: 'resubmit', existingClaim });
      }
    });
  });

  contentArea.querySelectorAll('.btn-goto-riwayat').forEach((btn) => {
    btn.addEventListener('click', async () => {
      activeTab = 'riwayat';
      syncTabUI();
      await loadActiveTab();
    });
  });

  contentArea.querySelectorAll('.btn-delete-laporan').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = cachedLaporan.find((l) => l.id === btn.dataset.id);
      if (target) {
        deleteLaporanController.open({
          laporanId: target.id,
          itemName: target.barang?.nama_barang || 'Tanpa Nama',
          mode: 'admin'
        });
      }
    });
  });

  contentArea.querySelectorAll('.btn-delete-own-laporan').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = cachedLaporan.find((l) => l.id === btn.dataset.id);
      if (target) {
        deleteLaporanController.open({
          laporanId: target.id,
          itemName: target.barang?.nama_barang || 'Tanpa Nama',
          mode: 'own'
        });
      }
    });
  });
}

async function fetchRiwayatClaim() {
  const isAdmin = currentProfile.tipe_user === 'admin';

  let query = supabase
    .from('claim')
    .select(`
      ${CLAIM_FIELDS},
      claimer:id_claim ( nim, nama, username ),
      laporan:id_laporan (
        id,
        jenis_laporan,
        status,
        barang:id_barang ( id, nama_barang, foto, lokasi )
      )
    `)
    .order('created_at', { ascending: false });

  if (!isAdmin) {
    query = query.eq('id_claim', currentProfile.nim);
  }

  const { data, error } = await query;

  if (error) {
    contentArea.innerHTML = `<div class="state-box">Gagal memuat riwayat claim: ${escapeHTML(error.message)}</div>`;
    return;
  }

  const claims = data || [];
  if (isAdmin) {
    const pendingTotal = claims.filter((c) => c.status === 'menunggu_acc').length;
    updateAdminRiwayatTabLabel(pendingTotal);
  }
  if (claims.length === 0) {
    contentArea.innerHTML = '<div class="state-box">Belum ada data riwayat claim.</div>';
    return;
  }

  if (isAdmin) {
    renderAdminRiwayat(claims);
  } else {
    renderUserRiwayat(claims);
  }
}

function renderUserRiwayat(claims) {
  const latestByLaporan = new Map();
  claims.forEach((c) => {
    if (!latestByLaporan.has(c.id_laporan)) {
      latestByLaporan.set(c.id_laporan, c);
    }
  });

  contentArea.innerHTML = claims
    .map((c) => {
      const barang = c.laporan?.barang;
      const namaBarang = barang?.nama_barang || 'Tanpa Nama';
      const isPending = c.status === 'menunggu_acc';
      const isNeedEvidence = c.status === 'perlu_bukti';
      const isLatestForReport = latestByLaporan.get(c.id_laporan)?.id === c.id;
      const canResubmit =
        isLatestForReport &&
        c.status === 'acc_reject' &&
        c.laporan?.status === 'belum_diclaim';

      return `
        <article class="report-card report-card-expanded">
          <div class="report-card-main">
            <div class="report-card-left">
              <div class="thumb-box">
                ${renderImageOrPlaceholder(barang?.foto, namaBarang, false)}
              </div>
              <div class="report-info">
                <div class="report-name">${escapeHTML(namaBarang)}</div>
                <div class="report-meta">
                  Jenis Claim: ${escapeHTML(c.jenis_claim)} &bull; Diajukan: ${escapeHTML(formatDateTime(c.created_at))}
                </div>
                <div class="badge-row">
                  <span class="badge badge-${escapeHTML(c.status)}">${formatStatusClaim(c.status)}</span>
                </div>
              </div>
            </div>
            <div class="report-actions">
              <a href="detail-laporan.html?id=${encodeURIComponent(c.id_laporan)}" class="btn btn-primary btn-sm">Detail</a>
              ${
                isNeedEvidence
                  ? `<button type="button" class="btn btn-accent btn-sm btn-riwayat-update-bukti" data-id="${escapeHTML(c.id)}">Lengkapi Bukti</button>`
                  : ''
              }
              ${
                canResubmit
                  ? `<button type="button" class="btn btn-accent btn-sm btn-riwayat-resubmit" data-id="${escapeHTML(c.id)}">Ajukan Kembali</button>`
                  : ''
              }
              ${
                isPending || isNeedEvidence
                  ? `<button type="button" class="btn btn-outline btn-sm btn-cancel-claim" data-id="${escapeHTML(c.id)}">Batal</button>`
                  : ''
              }
            </div>
          </div>
          ${renderClaimAnswersHtml(c)}
        </article>
      `;
    })
    .join('');

  contentArea.querySelectorAll('.btn-cancel-claim').forEach((btn) => {
    btn.addEventListener('click', () => handleCancelClaim(btn.dataset.id, btn));
  });

  contentArea.querySelectorAll('.btn-riwayat-update-bukti').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = claims.find((item) => item.id === btn.dataset.id);
      if (claim?.laporan) {
        claimFormController.open({
          laporan: claim.laporan,
          mode: 'update_bukti',
          existingClaim: claim
        });
      }
    });
  });

  contentArea.querySelectorAll('.btn-riwayat-resubmit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = claims.find((item) => item.id === btn.dataset.id);
      if (claim?.laporan) {
        claimFormController.open({
          laporan: claim.laporan,
          mode: 'resubmit',
          existingClaim: claim
        });
      }
    });
  });
}

function renderAdminRiwayat(claims) {
  contentArea.innerHTML = claims
    .map((c) => {
      const barang = c.laporan?.barang;
      const namaBarang = barang?.nama_barang || 'Tanpa Nama';
      const namaClaimer = c.claimer?.nama || c.id_claim;
      const usernameClaimer = c.claimer?.username ? `@${c.claimer.username}` : '';
      const canVerify = c.status === 'menunggu_acc' || c.status === 'perlu_bukti';

      return `
        <article class="report-card report-card-expanded">
          <div class="report-card-main">
            <div class="report-card-left">
              <div class="thumb-box">
                ${renderImageOrPlaceholder(barang?.foto, namaBarang, false)}
              </div>
              <div class="report-info">
                <div class="report-name">${escapeHTML(namaBarang)}</div>
                <div class="report-meta">
                  Pengklaim: <strong>${escapeHTML(namaClaimer)}</strong> (${escapeHTML(c.id_claim)})${usernameClaimer ? ` &bull; ${escapeHTML(usernameClaimer)}` : ''} &bull; ${escapeHTML(formatDateTime(c.created_at))}
                </div>
                <div class="badge-row">
                  <span class="badge badge-${escapeHTML(c.status)}">${formatStatusClaim(c.status)}</span>
                  <a href="detail-laporan.html?id=${encodeURIComponent(c.id_laporan)}" class="form-hint" style="margin-top:0;">Lihat Detail Laporan</a>
                </div>
              </div>
            </div>
            <div class="report-actions">
              ${
                canVerify
                  ? `
                    <button type="button" class="btn btn-primary btn-sm btn-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="acc_terima">Setuju</button>
                    <button type="button" class="btn btn-accent btn-sm btn-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="perlu_bukti">Minta Bukti</button>
                    <button type="button" class="btn btn-secondary btn-sm btn-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="acc_reject">Tidak Setuju</button>
                  `
                  : `<a href="detail-laporan.html?id=${encodeURIComponent(c.id_laporan)}" class="btn btn-outline btn-sm">Detail</a>`
              }
            </div>
          </div>
          ${renderClaimAnswersHtml(c)}
        </article>
      `;
    })
    .join('');

  contentArea.querySelectorAll('.btn-admin-acc').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = claims.find((item) => item.id === btn.dataset.id);
      if (!claim) return;
      adminDecisionController.open({
        claimId: claim.id,
        decision: btn.dataset.decision,
        claimerName: `${claim.claimer?.nama || claim.id_claim} (${claim.id_claim})`,
        itemName: claim.laporan?.barang?.nama_barang || 'barang ini'
      });
    });
  });
}

async function handleCancelClaim(claimId, button) {
  setButtonLoading(button, true, 'Membatalkan...');
  try {
    const { error } = await supabase.from('claim').delete().eq('id', claimId);
    if (error) throw error;

    showToast('Claim berhasil dibatalkan.', 'success');
    await fetchRiwayatClaim();
  } catch (err) {
    showToast(err.message || 'Gagal membatalkan claim.', 'error');
    setButtonLoading(button, false);
  }
}

init();
