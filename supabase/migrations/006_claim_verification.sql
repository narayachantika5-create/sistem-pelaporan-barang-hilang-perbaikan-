-- ============================================================================
-- Migrasi 006: Formulir Klaim, Verifikasi Admin, Minta Bukti Tambahan & Klaim Ulang
-- Jalankan file ini di Supabase Dashboard -> SQL Editor setelah migrasi 001-005.
-- Catatan: Aman dijalankan pada database yang sudah memiliki data lama.
-- ============================================================================

-- 1. Tambah kolom jawaban pengajuan klaim & catatan verifikasi admin pada tabel claim
ALTER TABLE public.claim
    ADD COLUMN IF NOT EXISTS merek_tipe TEXT,
    ADD COLUMN IF NOT EXISTS warna VARCHAR(100),
    ADD COLUMN IF NOT EXISTS ciri_khusus TEXT,
    ADD COLUMN IF NOT EXISTS kronologi TEXT,
    ADD COLUMN IF NOT EXISTS bukti_pendukung TEXT,
    ADD COLUMN IF NOT EXISTS foto_bukti TEXT,
    ADD COLUMN IF NOT EXISTS catatan_admin TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2. Perbarui CHECK constraint status agar mendukung 'perlu_bukti'
DO $$
DECLARE
    v_constraint_name TEXT;
BEGIN
    FOR v_constraint_name IN
        SELECT c.conname
        FROM pg_constraint c
        JOIN pg_class t ON c.conrelid = t.oid
        JOIN pg_namespace n ON t.relnamespace = n.oid
        WHERE n.nspname = 'public'
          AND t.relname = 'claim'
          AND c.contype = 'c'
          AND pg_get_constraintdef(c.oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE public.claim DROP CONSTRAINT %I', v_constraint_name);
    END LOOP;
END $$;

ALTER TABLE public.claim
    ADD CONSTRAINT claim_status_check
    CHECK (status IN ('menunggu_acc', 'perlu_bukti', 'acc_terima', 'acc_reject'));

-- 3. Izinkan pengajuan ulang jika klaim sebelumnya ditolak ('acc_reject')
--    Hapus UNIQUE constraint lama dan ganti dengan partial unique index
--    untuk klaim yang masih aktif / sudah disetujui.
ALTER TABLE public.claim
    DROP CONSTRAINT IF EXISTS uq_claim_aktif;

DROP INDEX IF EXISTS public.uq_claim_aktif_pending;
CREATE UNIQUE INDEX uq_claim_aktif_pending
    ON public.claim (id_laporan, id_claim)
    WHERE status IN ('menunggu_acc', 'perlu_bukti', 'acc_terima');

-- 4. Trigger menjaga updated_at & mencegah mahasiswa mengubah kolom sistem saat melengkapi bukti
CREATE OR REPLACE FUNCTION public.handle_claim_before_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := NOW();

    IF NOT public.is_admin() THEN
        NEW.id_laporan := OLD.id_laporan;
        NEW.id_claim := OLD.id_claim;
        NEW.jenis_claim := OLD.jenis_claim;
        NEW.catatan_admin := OLD.catatan_admin;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_claim_before_update ON public.claim;
CREATE TRIGGER trg_claim_before_update
    BEFORE UPDATE ON public.claim
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_claim_before_update();

-- 5. Perbarui RLS Policies pada tabel claim
DROP POLICY IF EXISTS "Claim insert reguler" ON public.claim;
CREATE POLICY "Claim insert reguler"
ON public.claim FOR INSERT
TO authenticated
WITH CHECK (
    id_claim = public.current_user_nim()
    AND NOT public.is_admin()
    AND status = 'menunggu_acc'
    AND EXISTS (
        SELECT 1
        FROM public.laporan l
        WHERE l.id = id_laporan
          AND l.status = 'belum_diclaim'
          AND l.id_pelapor <> public.current_user_nim()
    )
);

DROP POLICY IF EXISTS "Claim update own perlu_bukti" ON public.claim;
CREATE POLICY "Claim update own perlu_bukti"
ON public.claim FOR UPDATE
TO authenticated
USING (
    id_claim = public.current_user_nim()
    AND NOT public.is_admin()
    AND status = 'perlu_bukti'
)
WITH CHECK (
    id_claim = public.current_user_nim()
    AND NOT public.is_admin()
    AND status = 'menunggu_acc'
    AND EXISTS (
        SELECT 1
        FROM public.laporan l
        WHERE l.id = id_laporan
          AND l.status = 'belum_diclaim'
          AND l.id_pelapor <> public.current_user_nim()
    )
);

DROP POLICY IF EXISTS "Claim delete own pending" ON public.claim;
CREATE POLICY "Claim delete own pending"
ON public.claim FOR DELETE
TO authenticated
USING (
    id_claim = public.current_user_nim()
    AND status IN ('menunggu_acc', 'perlu_bukti')
);

GRANT UPDATE ON public.claim TO authenticated;

-- 6. Perbarui RPC Admin untuk mendukung: Setuju ('acc_terima'), Tolak ('acc_reject'),
--    dan Minta Bukti Tambahan ('perlu_bukti') beserta catatan admin.
DROP FUNCTION IF EXISTS public.proses_claim_admin(UUID, VARCHAR);

CREATE OR REPLACE FUNCTION public.proses_claim_admin(
    p_claim_id UUID,
    p_keputusan VARCHAR,
    p_catatan TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_laporan_id UUID;
    v_laporan_status VARCHAR(20);
    v_catatan_clean TEXT;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya admin yang dapat memverifikasi claim.';
    END IF;

    IF p_keputusan NOT IN ('acc_terima', 'acc_reject', 'perlu_bukti') THEN
        RAISE EXCEPTION 'Keputusan tidak valid. Gunakan acc_terima, acc_reject, atau perlu_bukti.';
    END IF;

    v_catatan_clean := NULLIF(TRIM(p_catatan), '');

    SELECT id_laporan
    INTO v_laporan_id
    FROM public.claim
    WHERE id = p_claim_id
      AND status IN ('menunggu_acc', 'perlu_bukti')
    FOR UPDATE;

    IF v_laporan_id IS NULL THEN
        RAISE EXCEPTION 'Claim tidak ditemukan atau sudah selesai diproses sebelumnya.';
    END IF;

    IF p_keputusan = 'acc_terima' THEN
        SELECT status
        INTO v_laporan_status
        FROM public.laporan
        WHERE id = v_laporan_id
        FOR UPDATE;

        IF v_laporan_status <> 'belum_diclaim' THEN
            RAISE EXCEPTION 'Laporan ini sudah berstatus diclaim.';
        END IF;

        -- Tandai claim terpilih diterima
        UPDATE public.claim
        SET status = 'acc_terima',
            catatan_admin = COALESCE(v_catatan_clean, catatan_admin),
            updated_at = NOW()
        WHERE id = p_claim_id;

        -- Ubah status laporan menjadi diclaim
        UPDATE public.laporan
        SET status = 'diclaim'
        WHERE id = v_laporan_id;

        -- Tolak otomatis claim lain yang masih menunggu atau menunggu bukti tambahan
        UPDATE public.claim
        SET status = 'acc_reject',
            catatan_admin = COALESCE(catatan_admin, 'Laporan telah disetujui untuk pengklaim lain.'),
            updated_at = NOW()
        WHERE id_laporan = v_laporan_id
          AND id <> p_claim_id
          AND status IN ('menunggu_acc', 'perlu_bukti');

    ELSIF p_keputusan = 'perlu_bukti' THEN
        UPDATE public.claim
        SET status = 'perlu_bukti',
            catatan_admin = COALESCE(v_catatan_clean, 'Admin meminta bukti kepemilikan tambahan.'),
            updated_at = NOW()
        WHERE id = p_claim_id;

    ELSE
        -- Tandai claim terpilih ditolak
        UPDATE public.claim
        SET status = 'acc_reject',
            catatan_admin = COALESCE(v_catatan_clean, 'Pengajuan klaim ditolak oleh admin.'),
            updated_at = NOW()
        WHERE id = p_claim_id;
    END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION public.proses_claim_admin(UUID, VARCHAR, TEXT) TO authenticated;
