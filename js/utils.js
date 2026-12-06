// ============================================================================
// Utility Functions (Keamanan XSS, Format Status, Toast Notification)
// ============================================================================

export function escapeHTML(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatJenisLaporan(jenis) {
  if (jenis === 'menemukan') return 'Menemukan Barang';
  if (jenis === 'kehilangan') return 'Kehilangan Barang';
  return escapeHTML(jenis);
}

export function formatStatusLaporan(status) {
  if (status === 'belum_diclaim') return 'Belum Diclaim';
  if (status === 'diclaim') return 'Sudah Diclaim';
  return escapeHTML(status);
}

export function formatStatusClaim(status) {
  if (status === 'menunggu_acc') return 'Menunggu ACC';
  if (status === 'perlu_bukti') return 'Perlu Bukti Tambahan';
  if (status === 'acc_terima') return 'Diterima (ACC)';
  if (status === 'acc_reject') return 'Ditolak';
  return escapeHTML(status);
}

export function formatDateTime(isoString) {
  if (!isoString) return '-';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function getPlaceholderSvg(large = false) {
  const size = large ? 88 : 34;
  const stroke = large ? '#d97706' : '#94a3b8';
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none"
         stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"
         aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
      <circle cx="8.5" cy="8.5" r="1.5"></circle>
      <polyline points="21 15 16 10 5 21"></polyline>
    </svg>
  `;
}

export function renderImageOrPlaceholder(fotoUrl, altText, large = false) {
  if (fotoUrl) {
    return `<img src="${escapeHTML(fotoUrl)}" alt="${escapeHTML(altText)}" loading="lazy" />`;
  }
  return getPlaceholderSvg(large);
}

export function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.remove();
  }, 3500);
}

export function setButtonLoading(button, isLoading, loadingText = 'Memproses...') {
  if (!button) return;
  if (isLoading) {
    button.dataset.originalText = button.textContent;
    button.textContent = loadingText;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
    button.disabled = false;
  }
}
