-- ============================================================================
-- Migrasi 007: Fitur Hapus Laporan oleh Admin (Soft Delete)
-- Menjaga riwayat klaim tetap tersimpan di tabel public.claim.
-- Jalankan file ini di Supabase Dashboard -> SQL Editor setelah migrasi 001-006.
-- ============================================================================

-- 1. Tambah kolom penanda hapus pada tabel public.laporan
ALTER TABLE public.laporan
    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS deleted_by VARCHAR(30) REFERENCES public.users(nim) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_laporan_deleted_at ON public.laporan(deleted_at);

-- 2. Batasi policy DELETE pada tabel laporan agar hanya Admin yang dapat menghapus
DROP POLICY IF EXISTS "Laporan delete own or admin" ON public.laporan;
DROP POLICY IF EXISTS "Laporan delete admin only" ON public.laporan;
CREATE POLICY "Laporan delete admin only"
ON public.laporan FOR DELETE
TO authenticated
USING (public.is_admin());

-- 3. RPC Admin untuk menghapus laporan yang sudah berstatus diclaim (ACC)
--    Menggunakan soft delete agar riwayat klaim pada tabel claim tetap tersimpan.
CREATE OR REPLACE FUNCTION public.hapus_laporan_admin(
    p_laporan_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_status VARCHAR(20);
    v_deleted_at TIMESTAMPTZ;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin yang dapat menghapus laporan.';
    END IF;

    SELECT status, deleted_at
    INTO v_status, v_deleted_at
    FROM public.laporan
    WHERE id = p_laporan_id
    FOR UPDATE;

    IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Laporan tidak ditemukan atau sudah dihapus.';
    END IF;

    IF v_status <> 'diclaim' THEN
        RAISE EXCEPTION 'Hanya laporan yang klaimnya sudah disetujui (ACC) yang dapat dihapus.';
    END IF;

    UPDATE public.laporan
    SET deleted_at = NOW(),
        deleted_by = public.current_user_nim()
    WHERE id = p_laporan_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.hapus_laporan_admin(UUID) TO authenticated;
