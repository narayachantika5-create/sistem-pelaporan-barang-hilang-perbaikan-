-- ============================================================================
-- Migrasi 009: Izinkan Admin Menghapus Semua Laporan (Semua Status)
-- Menggunakan soft delete agar riwayat klaim tetap tersimpan di public.claim.
-- Jalankan file ini di Supabase Dashboard -> SQL Editor setelah migrasi 001-008.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.hapus_laporan_admin(
    p_laporan_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_deleted_at TIMESTAMPTZ;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin yang dapat menghapus laporan.';
    END IF;

    SELECT deleted_at
    INTO v_deleted_at
    FROM public.laporan
    WHERE id = p_laporan_id
    FOR UPDATE;

    IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Laporan tidak ditemukan atau sudah dihapus.';
    END IF;

    UPDATE public.laporan
    SET deleted_at = NOW(),
        deleted_by = public.current_user_nim()
    WHERE id = p_laporan_id;

    UPDATE public.claim
    SET status = 'acc_reject',
        catatan_admin = COALESCE(catatan_admin, 'Laporan telah dihapus oleh admin.'),
        updated_at = NOW()
    WHERE id_laporan = p_laporan_id
      AND status IN ('menunggu_acc', 'perlu_bukti');
END;
$$;

GRANT EXECUTE ON FUNCTION public.hapus_laporan_admin(UUID) TO authenticated;
