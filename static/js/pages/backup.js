// Backup, Restore SQLite, Impor MySQL .sql & Reset Transaksi (Admin Only)

import { apiFetch, closeModal, confirmDialog, escapeHtml, icons, openModal, showToast } from "../api.js";

export async function renderBackup(root) {
  let backups = [];
  let importResult = null;

  const loadBackups = async (auto = false) => {
    try {
      const res = await apiFetch(`/api/backup/list${auto ? "?auto=1" : ""}`);
      backups = res.data || [];
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat daftar backup.", "error");
    }
  };

  const openResetModal = () => {
    openModal({
      title: "Konfirmasi Pengosongan Data",
      bodyHtml: `
        <form id="reset-form" class="stack">
          <p style="margin:0;color:var(--text-muted);font-size:13px">
            Tindakan ini menghapus seluruh riwayat <strong>absensi</strong> dan <strong>log pembayaran gaji</strong>. Data <strong>users</strong> &amp; <strong>karyawan</strong> tetap dipertahankan, dan cadangan otomatis <code>pre_reset</code> dibuat terlebih dahulu.
          </p>
          <label class="row" style="font-size:13px;cursor:pointer">
            <input type="checkbox" id="reset-tarif" />
            <span>Ikut kosongkan master tarif bulanan</span>
          </label>
          <div class="field">
            <label class="field-label">Ketik RESET untuk melanjutkan</label>
            <input type="text" class="input" id="reset-confirm" placeholder="RESET" required />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="reset-cancel">Batal</button>
        <button type="submit" form="reset-form" class="btn btn-danger">Kosongkan Data</button>
      `,
      onMount: () => {
        document.getElementById("reset-confirm")?.focus();
        document.getElementById("reset-cancel")?.addEventListener("click", closeModal);
        document.getElementById("reset-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const confirm = document.getElementById("reset-confirm").value.trim();
          const include_tarif = document.getElementById("reset-tarif").checked;
          try {
            const res = await apiFetch("/api/backup/reset", {
              method: "POST",
              body: JSON.stringify({ confirm, include_tarif }),
            });
            closeModal();
            showToast(res.message, "success");
            loadBackups(false);
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const draw = () => {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.database} Backup, Restore &amp; Migrasi SQL</h1>
          <p class="page-subtitle">Cadangan SQLite instan memakai Online Backup API + pengaman otomatis sebelum restore/reset.</p>
        </div>
        <button type="button" class="btn btn-ghost" id="btn-refresh-bkp">Muat Ulang</button>
      </div>

      <div class="grid-1-2">
        <div class="stack">
          <div class="card card-pad stack">
            <h3 class="card-title">${icons.download} Backup SQLite (.db)</h3>
            <p style="margin:0;font-size:12.5px;color:var(--text-muted)">
              Membuat snapshot konsisten 1 file database <code>.db</code> (maksimal 10 arsip terbaru disimpan di server).
            </p>
            <button type="button" class="btn btn-primary" id="btn-run-bkp">Jalankan Backup Sekarang</button>
          </div>

          <div class="card card-pad stack">
            <h3 class="card-title">${icons.upload} Restore File SQLite (.db)</h3>
            <p style="margin:0;font-size:12.5px;color:var(--text-muted)">
              Unggah berkas cadangan <code>.db</code> dari komputer/HP untuk memulihkan seluruh data.
            </p>
            <input type="file" id="inp-restore-db" accept=".db" style="display:none" />
            <button type="button" class="btn btn-dark" id="btn-upload-db">Unggah &amp; Restore .db</button>
          </div>

          <div class="card card-pad stack">
            <h3 class="card-title">${icons.upload} Impor Data MySQL (.sql)</h3>
            <p style="margin:0;font-size:12.5px;color:var(--text-muted)">
              Migrasi data dari file dump Laragon/phpMyAdmin lama (<code>app-absen.sql</code> atau folder <code>backup_files/</code>).
            </p>
            <div class="field">
              <label class="field-label">Mode Impor</label>
              <select class="select" id="sql-import-mode">
                <option value="merge">Gabungkan (Merge) dengan data sekarang</option>
                <option value="replace">Ganti penuh (Replace) data lama</option>
              </select>
            </div>
            <input type="file" id="inp-import-sql" accept=".sql,.txt" style="display:none" />
            <button type="button" class="btn btn-emerald" id="btn-import-sql">Pilih File .sql &amp; Impor</button>
            ${importResult ? `
              <div class="card card-pad" style="padding:12px;background:var(--surface-2);font-size:12px">
                <strong>Hasil Impor Terakhir:</strong>
                <div>Karyawan: ${importResult.imported.karyawan} | Absensi: ${importResult.imported.absensi} | Tarif: ${importResult.imported.tarif} | Pembayaran: ${importResult.imported.pembayaran} | User: ${importResult.imported.users}</div>
                ${importResult.note ? `<div style="margin-top:4px;color:var(--amber)">${escapeHtml(importResult.note)}</div>` : ""}
                ${importResult.warnings?.length ? `<div style="margin-top:4px;color:var(--text-muted)">Peringatan: ${importResult.warnings.length} baris dilewati (ID karyawan tidak ada di master).</div>` : ""}
              </div>
            ` : ""}
          </div>

          <div class="card card-pad stack" style="border-color:rgba(220,38,38,.3)">
            <h3 class="card-title" style="color:var(--rose)">${icons.trash} Pengosongan Data Berkala</h3>
            <p style="margin:0;font-size:12.5px;color:var(--text-muted)">
              Menghapus log absensi dan pembayaran gaji. Master karyawan &amp; akun user tetap aman.
            </p>
            <button type="button" class="btn btn-danger" id="btn-open-reset">Reset Riwayat Absensi</button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Arsip Backup Server (${backups.length})</h3>
          </div>
          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Nama Berkas</th>
                  <th>Tanggal</th>
                  <th>Ukuran</th>
                  <th style="text-align:right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${backups.length ? backups.map((b) => `
                  <tr>
                    <td style="font-family:monospace;font-size:12px">${escapeHtml(b.filename)}</td>
                    <td style="font-size:12px;color:var(--text-muted)">${escapeHtml(b.date)}</td>
                    <td class="num" style="font-size:12px">${b.size_kb} KB</td>
                    <td style="text-align:right">
                      <div class="row" style="justify-content:flex-end;gap:6px">
                        <a href="/api/backup/download/${encodeURIComponent(b.filename)}" class="btn btn-ghost btn-sm">Unduh</a>
                        <button type="button" class="btn btn-primary btn-sm" data-bkp-restore="${escapeHtml(b.filename)}">Restore</button>
                        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-bkp-del="${escapeHtml(b.filename)}">${icons.trash}</button>
                      </div>
                    </td>
                  </tr>
                `).join("") : `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:26px">Belum ada arsip backup.</td></tr>`}
              </tbody>
            </table>
          </div>

          <div class="card-pad mobile-cards">
            ${backups.length ? backups.map((b) => `
              <div class="mobile-card-item">
                <div style="font-family:monospace;font-size:12px;word-break:break-all"><strong>${escapeHtml(b.filename)}</strong></div>
                <div class="row" style="justify-content:space-between;font-size:12px;color:var(--text-muted)">
                  <span>${escapeHtml(b.date)}</span>
                  <span>${b.size_kb} KB</span>
                </div>
                <div class="row" style="justify-content:flex-end">
                  <a href="/api/backup/download/${encodeURIComponent(b.filename)}" class="btn btn-ghost btn-sm">Unduh</a>
                  <button type="button" class="btn btn-primary btn-sm" data-bkp-restore="${escapeHtml(b.filename)}">Restore</button>
                  <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-bkp-del="${escapeHtml(b.filename)}">${icons.trash}</button>
                </div>
              </div>
            `).join("") : `<p style="text-align:center;color:var(--text-muted)">Belum ada arsip backup.</p>`}
          </div>
        </div>
      </div>
    `;

    document.getElementById("btn-refresh-bkp")?.addEventListener("click", () => loadBackups(false));
    document.getElementById("btn-open-reset")?.addEventListener("click", openResetModal);

    document.getElementById("btn-run-bkp")?.addEventListener("click", async () => {
      try {
        const res = await apiFetch("/api/backup/create", { method: "POST", body: JSON.stringify({ type: "manual" }) });
        showToast(`${res.message} (${res.file.filename})`, "success");
        loadBackups(false);
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    const dbInp = document.getElementById("inp-restore-db");
    document.getElementById("btn-upload-db")?.addEventListener("click", () => dbInp?.click());
    dbInp?.addEventListener("change", async () => {
      const file = dbInp.files[0];
      if (!file) return;
      const ok = await confirmDialog({
        title: "Restore dari Berkas .db?",
        message: `Database aktif akan digantikan oleh "${file.name}". Sistem otomatis membuat cadangan pre_restore sebelum menimpa data.`,
        confirmText: "Ya, Restore",
      });
      if (!ok) {
        dbInp.value = "";
        return;
      }
      try {
        const buf = await file.arrayBuffer();
        const res = await apiFetch("/api/backup/upload-restore", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-Filename": file.name,
          },
          body: buf,
        });
        showToast(res.message, "success");
        loadBackups(false);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        dbInp.value = "";
      }
    });

    const sqlInp = document.getElementById("inp-import-sql");
    document.getElementById("btn-import-sql")?.addEventListener("click", () => sqlInp?.click());
    sqlInp?.addEventListener("change", async () => {
      const file = sqlInp.files[0];
      if (!file) return;
      const mode = document.getElementById("sql-import-mode").value;
      const ok = await confirmDialog({
        title: `Impor MySQL .sql (${mode === "replace" ? "Replace" : "Merge"})?`,
        message: `Berkas "${file.name}" akan diimpor ke database SQLite. Cadangan pengaman pre_import dibuat otomatis.`,
        confirmText: "Mulai Impor",
      });
      if (!ok) {
        sqlInp.value = "";
        return;
      }
      try {
        const sql_text = await file.text();
        const res = await apiFetch("/api/backup/import-sql", {
          method: "POST",
          body: JSON.stringify({ sql_text, mode }),
        });
        importResult = res;
        showToast("Impor SQL berhasil diselesaikan.", "success");
        loadBackups(false);
      } catch (err) {
        showToast(err.message, "error");
      } finally {
        sqlInp.value = "";
      }
    });

    root.querySelectorAll("[data-bkp-restore]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const fname = btn.getAttribute("data-bkp-restore");
        const ok = await confirmDialog({
          title: "Restore dari Arsip Server?",
          message: `Data saat ini akan dipulihkan dari "${fname}". Cadangan pre_restore dibuat otomatis sebelum proses berjalan.`,
          confirmText: "Ya, Restore",
        });
        if (!ok) return;
        try {
          const res = await apiFetch(`/api/backup/restore/${encodeURIComponent(fname)}`, { method: "POST" });
          showToast(res.message, "success");
          loadBackups(false);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    root.querySelectorAll("[data-bkp-del]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const fname = btn.getAttribute("data-bkp-del");
        const ok = await confirmDialog({
          title: "Hapus Arsip Backup?",
          message: `Berkas "${fname}" akan dihapus dari server.`,
          confirmText: "Hapus",
          danger: true,
        });
        if (!ok) return;
        try {
          const res = await apiFetch(`/api/backup/file/${encodeURIComponent(fname)}`, { method: "DELETE" });
          showToast(res.message, "success");
          loadBackups(false);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  };

  await loadBackups(true);
}
