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
let currentLaporan = null;
let currentClaimAction = { mode: 'create', existingClaim: null };
let claimFormController = null;
let adminDecisionController = null;
let deleteLaporanController = null;
let deleteLaporanMode = 'admin';

const detailContainer = document.getElementById('detail-container');
const userClaimSection = document.getElementById('user-claim-section');
const adminClaimsSection = document.getElementById('admin-claims-section');
const detailClaimBtn = document.getElementById('detail-claim-btn');
const detailDeleteBtn = document.getElementById('detail-delete-btn');
const logoutBtn = document.getElementById('logout-btn');
const sidebarLogoutBtn = document.getElementById('sidebar-logout-btn');

const claimModal = document.getElementById('claim-modal');
const adminDecisionModal = document.getElementById('admin-decision-modal');
const deleteLaporanModal = document.getElementById('delete-laporan-modal');

async function init() {
  const auth = await requireAuth();
  if (!auth) return;
  currentProfile = auth.profile;

  logoutBtn.addEventListener('click', logoutUser);
  if (sidebarLogoutBtn) sidebarLogoutBtn.addEventListener('click', logoutUser);

  const params = new URLSearchParams(window.location.search);
  const laporanId = params.get('id');

  if (!laporanId) {
    detailContainer.innerHTML = '<div class="state-box">ID laporan tidak ditemukan di URL.</div>';
    return;
  }

  claimFormController = createClaimFormController({
    modalEl: claimModal,
    getProfile: () => currentProfile,
    onSuccess: async () => {
      await loadDetail(laporanId);
    }
  });

  adminDecisionController = createAdminDecisionController({
    modalEl: adminDecisionModal,
    onSuccess: async () => {
      await loadDetail(laporanId);
    }
  });

  deleteLaporanController = createDeleteLaporanController({
    modalEl: deleteLaporanModal,
    onSuccess: async () => {
      window.location.replace('beranda.html');
    }
  });

  detailClaimBtn.addEventListener('click', () => {
    if (!currentLaporan) return;
    claimFormController.open({
      laporan: currentLaporan,
      mode: currentClaimAction.mode,
      existingClaim: currentClaimAction.existingClaim
    });
  });

  if (detailDeleteBtn) {
    detailDeleteBtn.addEventListener('click', () => {
      if (!currentLaporan) return;
      deleteLaporanController.open({
        laporanId: currentLaporan.id,
        itemName: currentLaporan.barang?.nama_barang || 'Tanpa Nama',
        mode: deleteLaporanMode
      });
    });
  }

  await loadDetail(laporanId);
}

async function loadDetail(laporanId) {
  const { data, error } = await supabase
    .from('laporan')
    .select(`
      id,
      jenis_laporan,
      status,
      id_pelapor,
      created_at,
      deleted_at,
      barang:id_barang ( id, nama_barang, jenis, lokasi, deskripsi, foto ),
      pelapor:id_pelapor ( nim, nama, username )
    `)
    .eq('id', laporanId)
    .single();

  if (error || !data || data.deleted_at) {
    if (detailClaimBtn) detailClaimBtn.style.display = 'none';
    if (detailDeleteBtn) detailDeleteBtn.style.display = 'none';
    if (userClaimSection) userClaimSection.style.display = 'none';
    if (adminClaimsSection) adminClaimsSection.style.display = 'none';
    detailContainer.innerHTML = '<div class="state-box">Data laporan tidak ditemukan atau telah dihapus.</div>';
    return;
  }

  currentLaporan = data;
  if (detailDeleteBtn) {
    const canAdminDelete = currentProfile.tipe_user === 'admin';
    const canOwnerDelete = data.id_pelapor === currentProfile.nim && data.status === 'belum_diclaim';
    deleteLaporanMode = canAdminDelete ? 'admin' : 'own';
    detailDeleteBtn.style.display = canAdminDelete || canOwnerDelete ? 'inline-flex' : 'none';
  }
  await evaluateClaimButton();
  renderDetail(data);
  if (currentProfile.tipe_user === 'admin') {
    await loadAdminClaims(laporanId);
  }
}

async function loadAdminClaims(laporanId) {
  if (!adminClaimsSection) return;
  adminClaimsSection.style.display = 'block';
  adminClaimsSection.innerHTML = '<div class="state-box">Memuat daftar pengajuan claim...</div>';

  const { data: claims, error } = await supabase
    .from('claim')
    .select(`
      ${CLAIM_FIELDS},
      claimer:id_claim ( nim, nama, username )
    `)
    .eq('id_laporan', laporanId)
    .order('created_at', { ascending: false });

  if (error) {
    adminClaimsSection.innerHTML = `<div class="state-box">Gagal memuat pengajuan claim: ${escapeHTML(error.message)}</div>`;
    return;
  }

  const list = claims || [];
  if (list.length === 0) {
    adminClaimsSection.innerHTML = `
      <h2 class="form-title" style="margin-bottom: 12px;">Pengajuan Claim</h2>
      <div class="state-box">
        Belum ada pengguna lain yang mengajukan claim untuk laporan ini.
        Tombol verifikasi akan muncul setelah ada user reguler yang mengajukan klaim.
      </div>
    `;
    return;
  }

  adminClaimsSection.innerHTML = `
    <h2 class="form-title" style="margin-bottom: 14px;">Pengajuan Claim (${list.length})</h2>
    <div class="report-list">
      ${list
        .map((c) => {
          const namaClaimer = c.claimer?.nama || c.id_claim;
          const usernameClaimer = c.claimer?.username ? `@${c.claimer.username}` : '';
          const canVerify = c.status === 'menunggu_acc' || c.status === 'perlu_bukti';
          return `
            <article class="report-card report-card-expanded">
              <div class="report-card-main">
                <div class="report-card-left">
                  <div class="report-info">
                    <div class="report-name">${escapeHTML(namaClaimer)} (${escapeHTML(c.id_claim)})</div>
                    <div class="report-meta">
                      ${usernameClaimer ? `${escapeHTML(usernameClaimer)} &bull; ` : ''}Jenis Claim: ${escapeHTML(c.jenis_claim)} &bull; Diajukan: ${escapeHTML(formatDateTime(c.created_at))}
                    </div>
                    <div class="badge-row">
                      <span class="badge badge-${escapeHTML(c.status)}">${formatStatusClaim(c.status)}</span>
                    </div>
                  </div>
                </div>
                <div class="report-actions">
                  ${
                    canVerify
                      ? `
                        <button type="button" class="btn btn-primary btn-sm btn-detail-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="acc_terima">Setuju</button>
                        <button type="button" class="btn btn-accent btn-sm btn-detail-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="perlu_bukti">Minta Bukti</button>
                        <button type="button" class="btn btn-secondary btn-sm btn-detail-admin-acc" data-id="${escapeHTML(c.id)}" data-decision="acc_reject">Tidak Setuju</button>
                      `
                      : ''
                  }
                </div>
              </div>
              ${renderClaimAnswersHtml(c)}
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  adminClaimsSection.querySelectorAll('.btn-detail-admin-acc').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = list.find((item) => item.id === btn.dataset.id);
      if (!claim) return;
      adminDecisionController.open({
        claimId: claim.id,
        decision: btn.dataset.decision,
        claimerName: `${claim.claimer?.nama || claim.id_claim} (${claim.id_claim})`,
        itemName: currentLaporan?.barang?.nama_barang || 'barang ini'
      });
    });
  });
}

async function evaluateClaimButton() {
  const isAdmin = currentProfile.tipe_user === 'admin';
  const isOwnReport = currentLaporan.id_pelapor === currentProfile.nim;
  const isBelumDiclaim = currentLaporan.status === 'belum_diclaim';

  if (isAdmin || isOwnReport) {
    detailClaimBtn.style.display = 'none';
    if (userClaimSection) userClaimSection.style.display = 'none';
    return;
  }

  const { data: myClaims } = await supabase
    .from('claim')
    .select(CLAIM_FIELDS)
    .eq('id_laporan', currentLaporan.id)
    .eq('id_claim', currentProfile.nim)
    .order('created_at', { ascending: false });

  const claimsList = myClaims || [];
  const latestClaim = claimsList[0] || null;

  renderUserClaimSection(claimsList);

  if (!isBelumDiclaim && latestClaim?.status !== 'acc_terima') {
    detailClaimBtn.style.display = 'none';
    return;
  }

  if (!latestClaim) {
    currentClaimAction = { mode: 'create', existingClaim: null };
    detailClaimBtn.style.display = 'inline-flex';
    detailClaimBtn.className = 'btn btn-primary';
    detailClaimBtn.textContent = 'Buat Claim';
    detailClaimBtn.disabled = false;
  } else if (latestClaim.status === 'menunggu_acc') {
    detailClaimBtn.style.display = 'inline-flex';
    detailClaimBtn.className = 'btn btn-outline';
    detailClaimBtn.textContent = 'Menunggu ACC';
    detailClaimBtn.disabled = true;
  } else if (latestClaim.status === 'perlu_bukti') {
    currentClaimAction = { mode: 'update_bukti', existingClaim: latestClaim };
    detailClaimBtn.style.display = 'inline-flex';
    detailClaimBtn.className = 'btn btn-accent';
    detailClaimBtn.textContent = 'Lengkapi Bukti';
    detailClaimBtn.disabled = false;
  } else if (latestClaim.status === 'acc_reject' && isBelumDiclaim) {
    currentClaimAction = { mode: 'resubmit', existingClaim: latestClaim };
    detailClaimBtn.style.display = 'inline-flex';
    detailClaimBtn.className = 'btn btn-primary';
    detailClaimBtn.textContent = 'Ajukan Kembali';
    detailClaimBtn.disabled = false;
  } else {
    detailClaimBtn.style.display = 'none';
  }
}

function renderUserClaimSection(claimsList) {
  if (!userClaimSection) return;
  if (!claimsList || claimsList.length === 0) {
    userClaimSection.style.display = 'none';
    userClaimSection.innerHTML = '';
    return;
  }

  userClaimSection.style.display = 'block';
  userClaimSection.innerHTML = `
    <h2 class="form-title" style="margin-bottom: 14px;">Riwayat Pengajuan Klaim Anda (${claimsList.length})</h2>
    <div class="report-list">
      ${claimsList
        .map((c, index) => {
          const isLatest = index === 0;
          const canCancel = c.status === 'menunggu_acc' || c.status === 'perlu_bukti';
          const canUpdateBukti = isLatest && c.status === 'perlu_bukti' && currentLaporan.status === 'belum_diclaim';
          const canResubmit = isLatest && c.status === 'acc_reject' && currentLaporan.status === 'belum_diclaim';
          return `
            <article class="report-card report-card-expanded">
              <div class="report-card-main">
                <div class="report-card-left">
                  <div class="report-info">
                    <div class="report-meta">Diajukan: ${escapeHTML(formatDateTime(c.created_at))}</div>
                    <div class="badge-row">
                      <span class="badge badge-${escapeHTML(c.status)}">${formatStatusClaim(c.status)}</span>
                    </div>
                  </div>
                </div>
                <div class="report-actions">
                  ${
                    canUpdateBukti
                      ? `<button type="button" class="btn btn-accent btn-sm btn-detail-update-bukti" data-id="${escapeHTML(c.id)}">Lengkapi Bukti</button>`
                      : ''
                  }
                  ${
                    canResubmit
                      ? `<button type="button" class="btn btn-primary btn-sm btn-detail-resubmit" data-id="${escapeHTML(c.id)}">Ajukan Kembali</button>`
                      : ''
                  }
                  ${
                    canCancel
                      ? `<button type="button" class="btn btn-outline btn-sm btn-detail-cancel-claim" data-id="${escapeHTML(c.id)}">Batal</button>`
                      : ''
                  }
                </div>
              </div>
              ${renderClaimAnswersHtml(c)}
            </article>
          `;
        })
        .join('')}
    </div>
  `;

  userClaimSection.querySelectorAll('.btn-detail-update-bukti').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = claimsList.find((item) => item.id === btn.dataset.id);
      if (claim) {
        claimFormController.open({
          laporan: currentLaporan,
          mode: 'update_bukti',
          existingClaim: claim
        });
      }
    });
  });

  userClaimSection.querySelectorAll('.btn-detail-resubmit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const claim = claimsList.find((item) => item.id === btn.dataset.id);
      if (claim) {
        claimFormController.open({
          laporan: currentLaporan,
          mode: 'resubmit',
          existingClaim: claim
        });
      }
    });
  });

  userClaimSection.querySelectorAll('.btn-detail-cancel-claim').forEach((btn) => {
    btn.addEventListener('click', async () => {
      setButtonLoading(btn, true, 'Membatalkan...');
      try {
        const { error } = await supabase.from('claim').delete().eq('id', btn.dataset.id);
        if (error) throw error;
        showToast('Claim berhasil dibatalkan.', 'success');
        await loadDetail(currentLaporan.id);
      } catch (err) {
        showToast(err.message || 'Gagal membatalkan claim.', 'error');
        setButtonLoading(btn, false);
      }
    });
  });
}

function renderDetail(item) {
  const barang = item.barang || {};
  const pelapor = item.pelapor || {};
  const statusClass = item.status === 'diclaim' ? 'badge-diclaim' : 'badge-belum';

  detailContainer.innerHTML = `
    <div class="detail-grid">
      <div class="detail-photo-box">
        ${renderImageOrPlaceholder(barang.foto, barang.nama_barang || 'Foto barang', true)}
      </div>

      <div class="detail-meta-list">
        <div class="detail-row">
          <span class="detail-label">Nama Barang</span>
          <span class="detail-value">${escapeHTML(barang.nama_barang || '-')}</span>
        </div>

        <div class="detail-row">
          <span class="detail-label">Nama Pelapor</span>
          <span class="detail-value">${escapeHTML(pelapor.nama || item.id_pelapor)} (${escapeHTML(item.id_pelapor)})</span>
        </div>

        <div class="detail-row">
          <span class="detail-label">Lokasi</span>
          <span class="detail-value">${escapeHTML(barang.lokasi || '-')}</span>
        </div>

        <div class="detail-row">
          <span class="detail-label">Jenis Barang</span>
          <span class="detail-value">${escapeHTML(barang.jenis || '-')}</span>
        </div>

        <div class="detail-row">
          <span class="detail-label">Jenis Laporan</span>
          <span class="detail-value">
            <span class="badge badge-${escapeHTML(item.jenis_laporan)}">${formatJenisLaporan(item.jenis_laporan)}</span>
            <span class="badge ${statusClass}">${formatStatusLaporan(item.status)}</span>
          </span>
        </div>

        <div class="detail-row">
          <span class="detail-label">Deskripsi</span>
          <span class="detail-value">${escapeHTML(barang.deskripsi || '-')}</span>
        </div>
      </div>
    </div>
  `;
}

init();
