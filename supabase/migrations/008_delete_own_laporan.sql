-- ============================================================================
-- Migrasi 008: Fitur Hapus Laporan Milik Sendiri oleh Pelapor (Soft Delete)
-- Jalankan file ini di Supabase Dashboard -> SQL Editor setelah migrasi 001-007.
-- ============================================================================

-- RPC untuk pelapor menghapus laporannya sendiri selama status masih 'belum_diclaim'.
-- Menggunakan soft delete agar riwayat klaim (jika ada) tetap tersimpan.
CREATE OR REPLACE FUNCTION public.hapus_laporan_sendiri(
    p_laporan_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_nim VARCHAR(30);
    v_id_pelapor VARCHAR(30);
    v_status VARCHAR(20);
    v_deleted_at TIMESTAMPTZ;
BEGIN
    v_nim := public.current_user_nim();
    IF v_nim IS NULL THEN
        RAISE EXCEPTION 'Akses ditolak: pengguna tidak terautentikasi.';
    END IF;

    SELECT id_pelapor, status, deleted_at
    INTO v_id_pelapor, v_status, v_deleted_at
    FROM public.laporan
    WHERE id = p_laporan_id
    FOR UPDATE;

    IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Laporan tidak ditemukan atau sudah dihapus.';
    END IF;

    IF v_id_pelapor <> v_nim THEN
        RAISE EXCEPTION 'Akses ditolak: Anda hanya dapat menghapus laporan milik Anda sendiri.';
    END IF;

    IF v_status <> 'belum_diclaim' THEN
        RAISE EXCEPTION 'Laporan yang sudah diclaim (ACC) hanya dapat dihapus oleh Admin.';
    END IF;

    UPDATE public.laporan
    SET deleted_at = NOW(),
        deleted_by = v_nim
    WHERE id = p_laporan_id;

    UPDATE public.claim
    SET status = 'acc_reject',
        catatan_admin = COALESCE(catatan_admin, 'Laporan telah dihapus oleh pelapor.'),
        updated_at = NOW()
    WHERE id_laporan = p_laporan_id
      AND status IN ('menunggu_acc', 'perlu_bukti');
END;
$$;

GRANT EXECUTE ON FUNCTION public.hapus_laporan_sendiri(UUID) TO authenticated;
