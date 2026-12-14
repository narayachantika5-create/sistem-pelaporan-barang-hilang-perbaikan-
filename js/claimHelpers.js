// ============================================================================
// Modul Helper Pengajuan Klaim & Verifikasi Admin
// ============================================================================

import { supabase } from './supabaseClient.js';
import { STORAGE_BUCKET } from './config.js';
import { escapeHTML, showToast, setButtonLoading } from './utils.js';

const MAX_EVIDENCE_SIZE = 2 * 1024 * 1024; // 2 MB
const ALLOWED_EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const CLAIM_FIELDS = `
  id,
  id_laporan,
  id_claim,
  jenis_claim,
  status,
  merek_tipe,
  warna,
  ciri_khusus,
  kronologi,
  bukti_pendukung,
  foto_bukti,
  catatan_admin,
  created_at,
  updated_at
`;

export function validateEvidenceFile(file) {
  if (!file) return true;
  if (!ALLOWED_EVIDENCE_TYPES.includes(file.type)) {
    showToast('Format foto bukti harus JPG, PNG, atau WebP.', 'error');
    return false;
  }
  if (file.size > MAX_EVIDENCE_SIZE) {
    showToast('Ukuran foto bukti maksimal 2 MB.', 'error');
    return false;
  }
  return true;
}

export async function uploadClaimEvidence(file, nim) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = `${nim}/claim_${Date.now()}_${safeName}`;

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(filePath, file, {
      cacheControl: '3600',
      upsert: false
    });

  if (uploadError) {
    throw new Error(`Gagal mengunggah foto bukti: ${uploadError.message}`);
  }

  const { data: urlData } = supabase.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(filePath);

  return urlData.publicUrl;
}

export function isSafeHttpUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function renderClaimAnswersHtml(claim, { showAdminNote = true } = {}) {
  const hasAnyAnswer =
    claim.merek_tipe ||
    claim.warna ||
    claim.ciri_khusus ||
    claim.kronologi ||
    claim.bukti_pendukung ||
    claim.foto_bukti;

  const fotoHtml = isSafeHttpUrl(claim.foto_bukti)
    ? `
      <div class="claim-evidence-photo">
        <a href="${escapeHTML(claim.foto_bukti)}" target="_blank" rel="noopener noreferrer" class="claim-evidence-link">
          <img src="${escapeHTML(claim.foto_bukti)}" alt="Foto bukti kepemilikan" loading="lazy" />
          <span>Lihat Foto Bukti</span>
        </a>
      </div>
    `
    : '';

  const answersHtml = hasAnyAnswer
    ? `
      <div class="claim-answers-box">
        <div class="claim-answer-grid">
          <div class="claim-answer-item">
            <span class="claim-answer-label">Merek &amp; Tipe</span>
            <span class="claim-answer-value">${escapeHTML(claim.merek_tipe || '-')}</span>
          </div>
          <div class="claim-answer-item">
            <span class="claim-answer-label">Warna</span>
            <span class="claim-answer-value">${escapeHTML(claim.warna || '-')}</span>
          </div>
        </div>
        <div class="claim-answer-item">
          <span class="claim-answer-label">Ciri Khusus</span>
          <span class="claim-answer-value">${escapeHTML(claim.ciri_khusus || '-')}</span>
        </div>
        <div class="claim-answer-item">
          <span class="claim-answer-label">Kronologi Kehilangan</span>
          <span class="claim-answer-value">${escapeHTML(claim.kronologi || '-')}</span>
        </div>
        <div class="claim-answer-item">
          <span class="claim-answer-label">Bukti Pendukung</span>
          <span class="claim-answer-value">${escapeHTML(claim.bukti_pendukung || 'Tidak ada keterangan tambahan')}</span>
          ${fotoHtml}
        </div>
      </div>
    `
    : `
      <div class="claim-answers-box">
        <div class="claim-answer-value" style="color: var(--text-muted);">
          Pengajuan klaim lama (sebelum pembaruan formulir verifikasi).
        </div>
      </div>
    `;

  const adminNoteHtml =
    showAdminNote && claim.catatan_admin
      ? `
        <div class="claim-admin-note claim-admin-note-${escapeHTML(claim.status)}">
          <strong>Catatan Admin:</strong> ${escapeHTML(claim.catatan_admin)}
        </div>
      `
      : '';

  return `${answersHtml}${adminNoteHtml}`;
}

export function createClaimFormController({ modalEl, getProfile, onSuccess }) {
  const titleEl = modalEl.querySelector('#claim-modal-title');
  const descEl = modalEl.querySelector('#claim-modal-desc');
  const feedbackEl = modalEl.querySelector('#claim-admin-feedback');
  const formEl = modalEl.querySelector('#claim-form');
  const merekInput = modalEl.querySelector('#claim-merek-tipe');
  const warnaInput = modalEl.querySelector('#claim-warna');
  const ciriInput = modalEl.querySelector('#claim-ciri-khusus');
  const kronologiInput = modalEl.querySelector('#claim-kronologi');
  const buktiInput = modalEl.querySelector('#claim-bukti-pendukung');
  const fotoInput = modalEl.querySelector('#claim-foto-bukti');
  const fotoPreview = modalEl.querySelector('#claim-foto-preview');
  const fotoHint = modalEl.querySelector('#claim-foto-hint');
  const cancelBtn = modalEl.querySelector('#modal-cancel-btn');
  const confirmBtn = modalEl.querySelector('#modal-confirm-btn');

  let state = null; // { laporan, mode: 'create' | 'update_bukti' | 'resubmit', existingClaim }

  function close() {
    state = null;
    formEl.reset();
    fotoPreview.style.display = 'none';
    fotoPreview.src = '';
    feedbackEl.style.display = 'none';
    feedbackEl.textContent = '';
    modalEl.classList.remove('open');
  }

  function open({ laporan, mode = 'create', existingClaim = null }) {
    if (!laporan) return;
    state = { laporan, mode, existingClaim };
    formEl.reset();

    const namaBarang = laporan.barang?.nama_barang || 'barang ini';

    if (mode === 'update_bukti') {
      titleEl.textContent = 'Lengkapi Bukti Klaim';
      descEl.textContent = `Perbarui jawaban atau unggah bukti tambahan untuk "${namaBarang}".`;
      confirmBtn.textContent = 'Kirim Bukti Tambahan';
    } else if (mode === 'resubmit') {
      titleEl.textContent = 'Ajukan Kembali Klaim';
      descEl.textContent = `Ajukan ulang klaim kepemilikan untuk "${namaBarang}".`;
      confirmBtn.textContent = 'Kirim Pengajuan Ulang';
    } else {
      titleEl.textContent = 'Formulir Pengajuan Klaim';
      descEl.textContent = `Lengkapi data verifikasi kepemilikan untuk "${namaBarang}".`;
      confirmBtn.textContent = 'Kirim Klaim';
    }

    if (existingClaim && (mode === 'update_bukti' || mode === 'resubmit')) {
      merekInput.value = existingClaim.merek_tipe || '';
      warnaInput.value = existingClaim.warna || '';
      ciriInput.value = existingClaim.ciri_khusus || '';
      kronologiInput.value = existingClaim.kronologi || '';
      buktiInput.value = existingClaim.bukti_pendukung || '';

      if (existingClaim.foto_bukti && isSafeHttpUrl(existingClaim.foto_bukti)) {
        fotoPreview.src = existingClaim.foto_bukti;
        fotoPreview.style.display = 'block';
        fotoHint.textContent = 'Foto bukti sebelumnya akan tetap digunakan jika Anda tidak memilih file baru.';
      } else {
        fotoPreview.style.display = 'none';
        fotoPreview.src = '';
        fotoHint.textContent = 'Opsional. Format JPG, PNG, atau WebP (maksimal 2 MB).';
      }

      if (existingClaim.catatan_admin) {
        feedbackEl.textContent = `Catatan Admin: ${existingClaim.catatan_admin}`;
        feedbackEl.style.display = 'block';
      } else {
        feedbackEl.style.display = 'none';
      }
    } else {
      fotoPreview.style.display = 'none';
      fotoPreview.src = '';
      fotoHint.textContent = 'Opsional. Format JPG, PNG, atau WebP (maksimal 2 MB).';
      feedbackEl.style.display = 'none';
    }

    modalEl.classList.add('open');
  }

  fotoInput.addEventListener('change', () => {
    const file = fotoInput.files?.[0];
    if (!file) {
      if (state?.existingClaim?.foto_bukti && isSafeHttpUrl(state.existingClaim.foto_bukti)) {
        fotoPreview.src = state.existingClaim.foto_bukti;
        fotoPreview.style.display = 'block';
      } else {
        fotoPreview.style.display = 'none';
        fotoPreview.src = '';
      }
      return;
    }

    if (!validateEvidenceFile(file)) {
      fotoInput.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      fotoPreview.src = e.target.result;
      fotoPreview.style.display = 'block';
    };
    reader.readAsDataURL(file);
  });

  cancelBtn.addEventListener('click', close);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) close();
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state) return;

    const profile = getProfile();
    if (!profile) return;

    const merekTipe = merekInput.value.trim();
    const warna = warnaInput.value.trim();
    const ciriKhusus = ciriInput.value.trim();
    const kronologi = kronologiInput.value.trim();
    const buktiPendukung = buktiInput.value.trim();
    const fotoFile = fotoInput.files?.[0] || null;

    if (!merekTipe || !warna || !ciriKhusus || !kronologi) {
      showToast('Mohon lengkapi merek/tipe, warna, ciri khusus, dan kronologi kehilangan.', 'error');
      return;
    }

    if (fotoFile && !validateEvidenceFile(fotoFile)) {
      return;
    }

    const { laporan, mode, existingClaim } = state;
    const jenisClaim = laporan.jenis_laporan === 'menemukan' ? 'kehilangan' : 'menemukan';

    setButtonLoading(confirmBtn, true, 'Mengirim...');
    try {
      let fotoUrl = existingClaim?.foto_bukti || null;
      if (fotoFile) {
        fotoUrl = await uploadClaimEvidence(fotoFile, profile.nim);
      }

      if (mode === 'update_bukti' && existingClaim?.id) {
        const { error } = await supabase
          .from('claim')
          .update({
            merek_tipe: merekTipe,
            warna,
            ciri_khusus: ciriKhusus,
            kronologi,
            bukti_pendukung: buktiPendukung || null,
            foto_bukti: fotoUrl,
            status: 'menunggu_acc'
          })
          .eq('id', existingClaim.id);

        if (error) throw error;
        showToast('Bukti tambahan berhasil dikirim dan menunggu verifikasi admin.', 'success');
      } else {
        const { error } = await supabase.from('claim').insert({
          id_laporan: laporan.id,
          id_claim: profile.nim,
          jenis_claim: jenisClaim,
          status: 'menunggu_acc',
          merek_tipe: merekTipe,
          warna,
          ciri_khusus: ciriKhusus,
          kronologi,
          bukti_pendukung: buktiPendukung || null,
          foto_bukti: fotoUrl
        });

        if (error) throw error;
        showToast(
          mode === 'resubmit'
            ? 'Pengajuan klaim ulang berhasil dikirim dan menunggu verifikasi admin.'
            : 'Pengajuan klaim berhasil dikirim dan menunggu persetujuan admin.',
          'success'
        );
      }

      close();
      await onSuccess();
    } catch (err) {
      showToast(err.message || 'Gagal mengirim pengajuan klaim.', 'error');
    } finally {
      setButtonLoading(confirmBtn, false);
    }
  });

  return { open, close };
}

export function createAdminDecisionController({ modalEl, onSuccess }) {
  const titleEl = modalEl.querySelector('#admin-decision-title');
  const descEl = modalEl.querySelector('#admin-decision-desc');
  const formEl = modalEl.querySelector('#admin-decision-form');
  const noteLabelEl = modalEl.querySelector('#admin-decision-note-label');
  const noteInputEl = modalEl.querySelector('#admin-decision-note');
  const cancelBtn = modalEl.querySelector('#admin-decision-cancel');
  const submitBtn = modalEl.querySelector('#admin-decision-submit');

  let state = null; // { claimId, decision }

  function close() {
    state = null;
    formEl.reset();
    modalEl.classList.remove('open');
  }

  function open({ claimId, decision, claimerName, itemName }) {
    state = { claimId, decision };
    formEl.reset();

    if (decision === 'acc_terima') {
      titleEl.textContent = 'Setujui Pengajuan Klaim';
      descEl.textContent = `Setujui klaim dari ${claimerName} untuk "${itemName}"? Status laporan akan menjadi Sudah Diclaim dan klaim lain otomatis ditolak.`;
      noteLabelEl.textContent = 'Catatan Admin (Opsional)';
      noteInputEl.placeholder = 'Contoh: Silakan ambil barang di ruang kemahasiswaan dengan membawa KTM.';
      noteInputEl.required = false;
      submitBtn.textContent = 'Setuju (ACC)';
    } else if (decision === 'perlu_bukti') {
      titleEl.textContent = 'Minta Bukti Tambahan';
      descEl.textContent = `Minta ${claimerName} melengkapi bukti kepemilikan untuk "${itemName}".`;
      noteLabelEl.textContent = 'Bukti Tambahan yang Diminta (Wajib)';
      noteInputEl.placeholder = 'Contoh: Mohon unggah foto bukti pembelian atau jelaskan isi di dalam barang.';
      noteInputEl.required = true;
      submitBtn.textContent = 'Kirim Permintaan Bukti';
    } else {
      titleEl.textContent = 'Tolak Pengajuan Klaim';
      descEl.textContent = `Tolak klaim dari ${claimerName} untuk "${itemName}"? Mahasiswa dapat mengajukan kembali jika laporan belum diclaim.`;
      noteLabelEl.textContent = 'Alasan Penolakan (Disarankan)';
      noteInputEl.placeholder = 'Contoh: Ciri-ciri dan warna barang tidak sesuai dengan laporan.';
      noteInputEl.required = false;
      submitBtn.textContent = 'Tolak Klaim';
    }

    modalEl.classList.add('open');
    noteInputEl.focus();
  }

  cancelBtn.addEventListener('click', close);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) close();
  });

  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state) return;

    const note = noteInputEl.value.trim();
    if (state.decision === 'perlu_bukti' && !note) {
      showToast('Mohon tuliskan bukti tambahan yang diminta dari mahasiswa.', 'error');
      return;
    }

    setButtonLoading(submitBtn, true, 'Memproses...');
    try {
      const { error } = await supabase.rpc('proses_claim_admin', {
        p_claim_id: state.claimId,
        p_keputusan: state.decision,
        p_catatan: note || null
      });

      if (error) throw error;

      const msgMap = {
        acc_terima: 'Claim disetujui. Status laporan berubah menjadi diclaim.',
        perlu_bukti: 'Permintaan bukti tambahan berhasil dikirim ke mahasiswa.',
        acc_reject: 'Claim telah ditolak.'
      };
      showToast(msgMap[state.decision] || 'Keputusan berhasil disimpan.', 'success');
      close();
      await onSuccess();
    } catch (err) {
      showToast(err.message || 'Gagal memproses keputusan admin.', 'error');
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });

  return { open, close };
}

export function createDeleteLaporanController({ modalEl, onSuccess }) {
  const descEl = modalEl.querySelector('#delete-laporan-desc');
  const cancelBtn = modalEl.querySelector('#delete-laporan-cancel');
  const confirmBtn = modalEl.querySelector('#delete-laporan-confirm');

  let targetLaporanId = null;
  let deleteMode = 'admin';

  function close() {
    targetLaporanId = null;
    deleteMode = 'admin';
    modalEl.classList.remove('open');
  }

  function open({ laporanId, itemName, mode = 'admin' }) {
    if (!laporanId) return;
    targetLaporanId = laporanId;
    deleteMode = mode;
    descEl.textContent =
      mode === 'own'
        ? `Laporan "${itemName || 'barang ini'}" milik Anda akan dihapus dari daftar laporan.`
        : `Laporan "${itemName || 'barang ini'}" akan dihapus dari daftar laporan Admin dan Mahasiswa. Riwayat klaim tetap tersimpan.`;
    modalEl.classList.add('open');
  }

  cancelBtn.addEventListener('click', close);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) close();
  });

  confirmBtn.addEventListener('click', async () => {
    if (!targetLaporanId) return;

    const rpcName = deleteMode === 'own' ? 'hapus_laporan_sendiri' : 'hapus_laporan_admin';
    setButtonLoading(confirmBtn, true, 'Menghapus...');
    try {
      const { error } = await supabase.rpc(rpcName, {
        p_laporan_id: targetLaporanId
      });

      if (error) throw error;

      showToast(
        deleteMode === 'own'
          ? 'Laporan Anda berhasil dihapus.'
          : 'Laporan berhasil dihapus. Riwayat klaim tetap tersimpan.',
        'success'
      );
      close();
      await onSuccess();
    } catch (err) {
      showToast(err.message || 'Gagal menghapus laporan.', 'error');
    } finally {
      setButtonLoading(confirmBtn, false);
    }
  });

  return { open, close };
}
