// Rekapitulasi Per Bulan & Per Periode — Gaji Kotor, Potongan (termasuk Potongan Lainnya), Hak Bersih, Dibayar/Dicicil, Sisa Saldo

import {
  apiFetch,
  closeModal,
  confirmDialog,
  escapeHtml,
  formatDateIndo,
  formatRupiah,
  icons,
  NAMA_BULAN,
  openModal,
  parseRupiah,
  showToast,
} from "../api.js";

function renderStatusBadge(status, jumlahCicilan = 0) {
  switch (status) {
    case "lunas":
      return `<span class="badge badge-emerald">Lunas</span>`;
    case "lebih_bayar":
      return `<span class="badge badge-blue">Lebih Bayar</span>`;
    case "dicicil":
      return `<span class="badge badge-amber">Dicicil (${jumlahCicilan}x)</span>`;
    case "belum_dibayar":
      return `<span class="badge badge-rose">Belum Dibayar</span>`;
    default:
      return `<span class="badge badge-muted">Kosong</span>`;
  }
}

function matchesStatusFilter(statusBayar, filterKey) {
  if (filterKey === "all") return true;
  if (filterKey === "sisa") return statusBayar === "belum_dibayar" || statusBayar === "dicicil";
  if (filterKey === "dicicil") return statusBayar === "dicicil";
  if (filterKey === "lunas") return statusBayar === "lunas" || statusBayar === "lebih_bayar";
  return true;
}

export async function renderRekap(root) {
  const now = new Date();
  let activeTab = "bulan"; // "bulan" | "periode"

  // State: Tab 1 (Rekap Per Bulan)
  let bulan = now.getMonth() + 1;
  let tahun = now.getFullYear();
  let search = "";
  let statusFilter = "all"; // "all" | "sisa" | "dicicil" | "lunas"
  let expanded = {};
  let payload = null;

  // State: Tab 2 (Rekap Per Periode)
  let bulanAwal = 1;
  let tahunAwal = now.getFullYear();
  let bulanAkhir = 12;
  let tahunAkhir = now.getFullYear();
  let filterKaryawanId = "0";
  let periodeStatusFilter = "all";
  let onlyWithActivity = true;
  let periodeView = "per_bulan"; // "per_bulan" | "per_karyawan"
  let expandedMonthKey = {};
  let expandedPeriodeEmp = {};
  let karyawanList = [];
  let periodePayload = null;

  const loadKaryawanList = async () => {
    try {
      const res = await apiFetch("/api/karyawan");
      karyawanList = res.data || [];
    } catch {
      karyawanList = [];
    }
  };

  const loadRekap = async () => {
    try {
      payload = await apiFetch(`/api/rekap?bulan=${bulan}&tahun=${tahun}`);
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat rekapitulasi.", "error");
    }
  };

  const loadRekapPeriode = async () => {
    try {
      const qs = new URLSearchParams({
        bulan_awal: String(bulanAwal),
        tahun_awal: String(tahunAwal),
        bulan_akhir: String(bulanAkhir),
        tahun_akhir: String(tahunAkhir),
        karyawan_id: String(filterKaryawanId || 0),
      });
      periodePayload = await apiFetch(`/api/rekap/periode?${qs.toString()}`);
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat rekap periode.", "error");
    }
  };

  const refreshActiveTab = async () => {
    if (activeTab === "bulan") {
      await loadRekap();
    } else {
      await loadRekapPeriode();
    }
  };

  const openQuickBayarModal = ({ karyawanId, nama, targetBulan, targetTahun, kotor, potongan, hak, terbayar, sisa }) => {
    const defaultNominal = sisa > 0 ? sisa : 0;
    openModal({
      title: `Bayar / Cicil — ${nama} (${NAMA_BULAN[targetBulan - 1]} ${targetTahun})`,
      bodyHtml: `
        <form id="rekap-bayar-form" class="stack">
          <div class="card card-pad" style="padding:12px;background:var(--surface-2);gap:6px">
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Gaji Kotor (Absen)</span>
              <strong class="num">Rp ${formatRupiah(kotor)}</strong>
            </div>
            ${potongan > 0 ? `
              <div class="row" style="justify-content:space-between;font-size:12.5px">
                <span style="color:var(--text-muted)">Total Potongan</span>
                <strong class="num" style="color:var(--rose)">- Rp ${formatRupiah(potongan)}</strong>
              </div>
            ` : ""}
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Hak Gaji Bersih</span>
              <strong class="num">Rp ${formatRupiah(hak)}</strong>
            </div>
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Sudah Dibayar / Dicicil</span>
              <strong class="num" style="color:var(--emerald)">Rp ${formatRupiah(terbayar)}</strong>
            </div>
            <div class="row" style="justify-content:space-between;font-size:13px;border-top:1px solid var(--border);padding-top:6px">
              <strong>Sisa Saldo</strong>
              <strong class="num" style="color:var(--primary)">Rp ${formatRupiah(Math.max(0, sisa))}</strong>
            </div>
          </div>
          <div class="field">
            <label class="field-label">Nominal Pembayaran (Rp)</label>
            <input type="text" class="input" id="rk-bayar-nominal" value="${defaultNominal ? formatRupiah(defaultNominal) : ""}" placeholder="Contoh: 150.000" inputmode="numeric" required />
          </div>
          <div class="field">
            <label class="field-label">Keterangan / Catatan</label>
            <input type="text" class="input" id="rk-bayar-ket" placeholder="Contoh: Cicilan 1, Kasbon, Pelunasan" />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="rk-bayar-cancel">Batal</button>
        <button type="submit" form="rekap-bayar-form" class="btn btn-emerald">Simpan Pembayaran</button>
      `,
      onMount: () => {
        const nomInp = document.getElementById("rk-bayar-nominal");
        const ketInp = document.getElementById("rk-bayar-ket");
        nomInp?.focus();
        nomInp?.select();
        nomInp?.addEventListener("input", () => {
          const val = parseRupiah(nomInp.value);
          nomInp.value = val ? formatRupiah(val) : "";
        });
        nomInp?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            ketInp?.focus();
          }
        });
        document.getElementById("rk-bayar-cancel")?.addEventListener("click", closeModal);
        document.getElementById("rekap-bayar-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const nominal = parseRupiah(nomInp.value);
          if (nominal <= 0) {
            showToast("Nominal pembayaran harus lebih dari 0.", "warning");
            return;
          }
          try {
            const res = await apiFetch("/api/bayar", {
              method: "POST",
              body: JSON.stringify({
                karyawan_id: Number(karyawanId),
                bulan: Number(targetBulan),
                tahun: Number(targetTahun),
                nominal_bayar: nominal,
                keterangan: ketInp.value.trim(),
              }),
            });
            closeModal();
            showToast(res.message, "success");
            await refreshActiveTab();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const openPotonganModal = ({ karyawanId, nama, targetBulan, targetTahun }) => {
    openModal({
      title: `Tambah Potongan — ${nama} (${NAMA_BULAN[targetBulan - 1]} ${targetTahun})`,
      bodyHtml: `
        <form id="rk-pot-form" class="stack">
          <div class="field">
            <label class="field-label">Kategori Potongan</label>
            <select class="select" id="rk-pot-kat">
              <option value="Potongan Lainnya" selected>Potongan Lainnya</option>
              <option value="BPJS / Asuransi">BPJS / Asuransi</option>
              <option value="Keterlambatan / Denda">Keterlambatan / Denda</option>
              <option value="Kerusakan / Kehilangan">Kerusakan / Kehilangan</option>
              <option value="Seragam / Perlengkapan">Seragam / Perlengkapan</option>
              <option value="Iuran / Koperasi">Iuran / Koperasi</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">Nominal Potongan (Rp)</label>
            <input type="text" class="input" id="rk-pot-nom" placeholder="Contoh: 50.000" inputmode="numeric" required />
          </div>
          <div class="field">
            <label class="field-label">Keterangan / Rincian Potongan</label>
            <input type="text" class="input" id="rk-pot-ket" placeholder="Contoh: Potongan seragam, denda, potongan lainnya..." />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="rk-pot-cancel">Batal</button>
        <button type="submit" form="rk-pot-form" class="btn btn-danger">Simpan Potongan</button>
      `,
      onMount: () => {
        const nomInp = document.getElementById("rk-pot-nom");
        const ketInp = document.getElementById("rk-pot-ket");
        const katSel = document.getElementById("rk-pot-kat");
        nomInp?.focus();
        nomInp?.addEventListener("input", () => {
          const val = parseRupiah(nomInp.value);
          nomInp.value = val ? formatRupiah(val) : "";
        });
        nomInp?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            ketInp?.focus();
          }
        });
        document.getElementById("rk-pot-cancel")?.addEventListener("click", closeModal);
        document.getElementById("rk-pot-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const nominal = parseRupiah(nomInp.value);
          if (nominal <= 0) {
            showToast("Nominal potongan harus lebih dari 0.", "warning");
            return;
          }
          try {
            const res = await apiFetch("/api/potongan", {
              method: "POST",
              body: JSON.stringify({
                karyawan_id: Number(karyawanId),
                bulan: Number(targetBulan),
                tahun: Number(targetTahun),
                kategori: katSel.value,
                nominal,
                keterangan: ketInp.value.trim(),
              }),
            });
            closeModal();
            showToast(res.message, "success");
            await refreshActiveTab();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const buildGlobalHtml = (items, logs, mBulan = bulan, mTahun = tahun) => `
    <div class="a4-sheet">
      <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:16px">
        <div>
          <h2 style="margin:0;font-size:17px;text-transform:uppercase">Laporan Rekapitulasi &amp; Gaji Karyawan</h2>
          <p style="margin:3px 0 0;color:#4b5563">Periode: <strong>${NAMA_BULAN[mBulan - 1]} ${mTahun}</strong></p>
        </div>
        <span style="border:1px solid #111;padding:3px 8px;font-size:10px;font-weight:700;text-transform:uppercase">Laporan Global</span>
      </div>

      <table style="margin-bottom:18px">
        <thead>
          <tr>
            <th>Nama Karyawan</th>
            <th style="text-align:center">V/J/T</th>
            <th style="text-align:right">Gaji Kotor</th>
            <th style="text-align:right">Potongan</th>
            <th style="text-align:right">Hak Bersih</th>
            <th style="text-align:right">Dibayar / Dicicil</th>
            <th style="text-align:right">Sisa Saldo</th>
          </tr>
        </thead>
        <tbody>
          ${items.map((k) => `
            <tr>
              <td><strong>${escapeHtml(k.nama)}</strong></td>
              <td style="text-align:center">${k.V}/${k.J}/${k.T}</td>
              <td style="text-align:right">Rp ${formatRupiah(k.total_kotor ?? k.total_hak)}</td>
              <td style="text-align:right;color:#dc2626">${k.total_potongan > 0 ? `- Rp ${formatRupiah(k.total_potongan)}` : "-"}</td>
              <td style="text-align:right;font-weight:700">Rp ${formatRupiah(k.total_hak)}</td>
              <td style="text-align:right;color:#047857">Rp ${formatRupiah(k.total_terbayar)} (${k.jumlah_cicilan || 0}x)</td>
              <td style="text-align:right;font-weight:700">Rp ${formatRupiah(k.sisa)}</td>
            </tr>
          `).join("")}
        </tbody>
        <tfoot>
          <tr style="background:#111827;color:#fff;font-weight:700">
            <td>TOTAL</td>
            <td style="text-align:center">${items.reduce((s, k) => s + k.V + k.J + k.T, 0)} Hadir</td>
            <td style="text-align:right">Rp ${formatRupiah(items.reduce((s, k) => s + (k.total_kotor ?? k.total_hak), 0))}</td>
            <td style="text-align:right">- Rp ${formatRupiah(items.reduce((s, k) => s + (k.total_potongan || 0), 0))}</td>
            <td style="text-align:right">Rp ${formatRupiah(items.reduce((s, k) => s + k.total_hak, 0))}</td>
            <td style="text-align:right">Rp ${formatRupiah(items.reduce((s, k) => s + k.total_terbayar, 0))}</td>
            <td style="text-align:right">Rp ${formatRupiah(items.reduce((s, k) => s + k.sisa, 0))}</td>
          </tr>
        </tfoot>
      </table>

      <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">Log Pembayaran / Cicilan Periode Ini</h4>
      <table>
        <thead>
          <tr>
            <th>Tanggal</th>
            <th>Nama Karyawan</th>
            <th>Keterangan</th>
            <th style="text-align:right">Nominal</th>
          </tr>
        </thead>
        <tbody>
          ${logs.length ? logs.map((l) => `
            <tr>
              <td>${formatDateIndo(l.tanggal_bayar)}</td>
              <td><strong>${escapeHtml(l.nama_karyawan)}</strong></td>
              <td>${escapeHtml(l.keterangan)}</td>
              <td style="text-align:right;color:#047857;font-weight:700">Rp ${formatRupiah(l.nominal_bayar)}</td>
            </tr>
          `).join("") : `<tr><td colspan="4" style="text-align:center;color:#6b7280">Tidak ada catatan pengeluaran kas.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;

  const buildSlipHtml = (emp, mBulan = bulan, mTahun = tahun, mTarif = payload?.tarif || { V: 0, J: 0, T: 0, X: 0 }) => {
    const potList = emp.potongan_list || [];
    const kotor = emp.total_kotor ?? emp.total_hak;
    const potTotal = emp.total_potongan || 0;
    return `
      <div class="a4-sheet">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #374151;padding-bottom:10px;margin-bottom:16px">
          <div>
            <h2 style="margin:0;font-size:16px;text-transform:uppercase">Slip Pembayaran &amp; Rincian Gaji</h2>
            <p style="margin:3px 0 0;color:#4b5563">Periode Kerja: <strong>${NAMA_BULAN[mBulan - 1]} ${mTahun}</strong></p>
          </div>
          <div style="text-align:right">
            <span style="border:1px solid #111;padding:2px 7px;font-size:10px;font-weight:700;text-transform:uppercase">Dokumen Resmi</span>
            <div style="margin-top:6px">Nama: <strong style="text-decoration:underline">${escapeHtml(emp.nama)}</strong></div>
          </div>
        </div>

        <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">1. Rincian Kehadiran &amp; Tarif</h4>
        <table style="margin-bottom:16px">
          <thead>
            <tr>
              <th>V (Full · Rp ${formatRupiah(mTarif.V)})</th>
              <th>J (Jumat · Rp ${formatRupiah(mTarif.J)})</th>
              <th>T (Tengah · Rp ${formatRupiah(mTarif.T)})</th>
              <th>X (Alpa)</th>
            </tr>
          </thead>
          <tbody>
            <tr style="text-align:center;font-weight:700;font-size:14px">
              <td>${emp.V}x</td>
              <td>${emp.J}x</td>
              <td>${emp.T}x</td>
              <td style="color:#dc2626">${emp.X}x</td>
            </tr>
          </tbody>
        </table>

        <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">2. Neraca Gaji &amp; Potongan</h4>
        <table style="margin-bottom:16px">
          <tbody>
            <tr><td>Pendapatan Kotor (Absen)</td><td style="text-align:right;font-weight:700">Rp ${formatRupiah(kotor)}</td></tr>
            ${potList.map((pt) => `
              <tr>
                <td style="color:#b91c1c;padding-left:18px">• ${escapeHtml(pt.kategori)}${pt.keterangan ? ` (${escapeHtml(pt.keterangan)})` : ""}</td>
                <td style="text-align:right;color:#b91c1c">- Rp ${formatRupiah(pt.nominal)}</td>
              </tr>
            `).join("")}
            <tr>
              <td>Total Potongan Bulan Ini</td>
              <td style="text-align:right;color:#b91c1c;font-weight:700">- Rp ${formatRupiah(potTotal)}</td>
            </tr>
            <tr style="background:#f9fafb">
              <td><strong>Total Hak Gaji Bersih</strong></td>
              <td style="text-align:right;font-weight:800">Rp ${formatRupiah(emp.total_hak)}</td>
            </tr>
            <tr><td>Total Sudah Dibayar / Dicicil (${emp.jumlah_cicilan || 0}x)</td><td style="text-align:right;color:#047857;font-weight:700">- Rp ${formatRupiah(emp.total_terbayar)}</td></tr>
            <tr style="background:#f3f4f6;font-weight:800;font-size:14px"><td>Sisa Saldo Terhutang</td><td style="text-align:right">Rp ${formatRupiah(emp.sisa)}</td></tr>
          </tbody>
        </table>

        <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">3. Riwayat Cicilan / Kasbon</h4>
        <table style="margin-bottom:32px">
          <thead>
            <tr><th>Tanggal</th><th>Keterangan</th><th style="text-align:right">Nominal</th></tr>
          </thead>
          <tbody>
            ${emp.logs.length ? emp.logs.map((l) => `
              <tr>
                <td>${formatDateIndo(l.tanggal_bayar)}</td>
                <td>${escapeHtml(l.keterangan)}</td>
                <td style="text-align:right;color:#047857;font-weight:700">Rp ${formatRupiah(l.nominal_bayar)}</td>
              </tr>
            `).join("") : `<tr><td colspan="3" style="text-align:center;color:#6b7280">Belum ada catatan pembayaran pada periode ini.</td></tr>`}
          </tbody>
        </table>

        <div style="display:grid;grid-template-columns:1fr 1fr;text-align:center;margin-top:36px">
          <div>
            <p style="margin:0 0 54px;color:#4b5563">Penerima,</p>
            <strong style="text-decoration:underline">${escapeHtml(emp.nama)}</strong>
          </div>
          <div>
            <p style="margin:0 0 54px;color:#4b5563">Admin Keuangan,</p>
            <strong style="text-decoration:underline">Manajemen</strong>
          </div>
        </div>
      </div>
    `;
  };

  const buildPeriodePrintHtml = (pData) => {
    const activeMonths = (pData.per_bulan || []).filter((m) => m.has_activity);
    const employees = pData.per_karyawan || [];
    const selectedEmpName = filterKaryawanId !== "0"
      ? (karyawanList.find((k) => String(k.id) === String(filterKaryawanId))?.nama || "Terpilih")
      : "Semua Karyawan";

    return `
      <div class="a4-sheet">
        <div style="display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:16px">
          <div>
            <h2 style="margin:0;font-size:17px;text-transform:uppercase">Laporan Rekapitulasi Gaji, Potongan &amp; Cicilan</h2>
            <p style="margin:3px 0 0;color:#4b5563">Rentang: <strong>${escapeHtml(pData.filter.label)}</strong> · Karyawan: <strong>${escapeHtml(selectedEmpName)}</strong></p>
          </div>
          <span style="border:1px solid #111;padding:3px 8px;font-size:10px;font-weight:700;text-transform:uppercase">Laporan Periode</span>
        </div>

        <table style="margin-bottom:16px">
          <tbody>
            <tr>
              <td><strong>Gaji Kotor</strong><br/>Rp ${formatRupiah(pData.summary.total_kotor)}</td>
              <td><strong>Total Potongan</strong><br/><span style="color:#dc2626;font-weight:700">- Rp ${formatRupiah(pData.summary.total_potongan)}</span></td>
              <td><strong>Hak Bersih</strong><br/><strong>Rp ${formatRupiah(pData.summary.total_hak)}</strong></td>
              <td><strong>Dibayar / Dicicil (${pData.summary.jumlah_cicilan}x)</strong><br/><span style="color:#047857;font-weight:700">Rp ${formatRupiah(pData.summary.total_terbayar)}</span></td>
              <td><strong>Sisa Saldo</strong><br/><span style="color:#c2410c;font-weight:700">Rp ${formatRupiah(pData.summary.total_sisa)}</span></td>
            </tr>
          </tbody>
        </table>

        <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">1. Rekapitulasi Per Bulan</h4>
        <table style="margin-bottom:18px">
          <thead>
            <tr>
              <th>Periode</th>
              <th style="text-align:right">Gaji Kotor</th>
              <th style="text-align:right">Potongan</th>
              <th style="text-align:right">Hak Bersih</th>
              <th style="text-align:right">Dibayar / Dicicil</th>
              <th style="text-align:right">Sisa Saldo</th>
              <th style="text-align:center">Status</th>
            </tr>
          </thead>
          <tbody>
            ${activeMonths.length ? activeMonths.map((m) => `
              <tr>
                <td><strong>${escapeHtml(m.label)}</strong></td>
                <td style="text-align:right">Rp ${formatRupiah(m.total_kotor)}</td>
                <td style="text-align:right;color:#dc2626">${m.total_potongan > 0 ? `- Rp ${formatRupiah(m.total_potongan)}` : "-"}</td>
                <td style="text-align:right;font-weight:700">Rp ${formatRupiah(m.total_hak)}</td>
                <td style="text-align:right;color:#047857">Rp ${formatRupiah(m.total_terbayar)} (${m.jumlah_cicilan}x)</td>
                <td style="text-align:right;font-weight:700">Rp ${formatRupiah(m.total_sisa)}</td>
                <td style="text-align:center">${escapeHtml(m.status.replace("_", " ").toUpperCase())}</td>
              </tr>
            `).join("") : `<tr><td colspan="7" style="text-align:center;color:#6b7280">Belum ada data pada rentang periode ini.</td></tr>`}
          </tbody>
        </table>

        <h4 style="margin:0 0 8px;font-size:12px;text-transform:uppercase;color:#374151">2. Akumulasi Per Karyawan</h4>
        <table>
          <thead>
            <tr>
              <th>Nama Karyawan</th>
              <th style="text-align:center">V / J / T</th>
              <th style="text-align:right">Gaji Kotor</th>
              <th style="text-align:right">Potongan</th>
              <th style="text-align:right">Hak Bersih</th>
              <th style="text-align:right">Dibayar / Dicicil</th>
              <th style="text-align:right">Sisa Saldo</th>
            </tr>
          </thead>
          <tbody>
            ${employees.length ? employees.map((e) => `
              <tr>
                <td><strong>${escapeHtml(e.nama)}</strong></td>
                <td style="text-align:center">${e.V} / ${e.J} / ${e.T}</td>
                <td style="text-align:right">Rp ${formatRupiah(e.total_kotor)}</td>
                <td style="text-align:right;color:#dc2626">${e.total_potongan > 0 ? `- Rp ${formatRupiah(e.total_potongan)}` : "-"}</td>
                <td style="text-align:right;font-weight:700">Rp ${formatRupiah(e.total_hak)}</td>
                <td style="text-align:right;color:#047857">Rp ${formatRupiah(e.total_terbayar)} (${e.jumlah_cicilan}x)</td>
                <td style="text-align:right;font-weight:700">Rp ${formatRupiah(e.sisa)}</td>
              </tr>
            `).join("") : `<tr><td colspan="7" style="text-align:center;color:#6b7280">Tidak ada data karyawan.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
  };

  const openPrintPreview = (title, htmlContent) => {
    openModal({
      title,
      wide: true,
      bodyHtml: htmlContent,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="prev-close">Tutup</button>
        <button type="button" class="btn btn-emerald" id="prev-print">${icons.print} Cetak / Simpan PDF</button>
      `,
      onMount: () => {
        document.getElementById("prev-close")?.addEventListener("click", closeModal);
        document.getElementById("prev-print")?.addEventListener("click", () => {
          const printArea = document.getElementById("print-area");
          if (printArea) printArea.innerHTML = htmlContent;
          window.print();
        });
      },
    });
  };

  const renderBulanTab = () => {
    if (!payload) return `<div class="boot-screen" style="min-height:200px"><div class="spinner"></div></div>`;
    const allItems = payload.items || [];
    const items = allItems.filter((k) => {
      if (search && !k.nama.toLowerCase().includes(search.toLowerCase())) return false;
      return matchesStatusFilter(k.status_bayar, statusFilter);
    });
    const { summary } = payload;

    return `
      <div class="card card-pad" style="margin-bottom:16px">
        <div class="stack" style="gap:12px">
          <div class="row">
            <div class="field" style="min-width:150px">
              <label class="field-label">Periode Bulan</label>
              <select class="select" id="rekap-bulan">
                ${NAMA_BULAN.map((n, i) => `<option value="${i + 1}" ${bulan === i + 1 ? "selected" : ""}>${n}</option>`).join("")}
              </select>
            </div>
            <div class="field" style="width:110px">
              <label class="field-label">Tahun</label>
              <input type="number" class="input" id="rekap-tahun" value="${tahun}" />
            </div>
            <div class="field" style="flex:1;min-width:210px">
              <label class="field-label">Cari Karyawan</label>
              <input type="search" class="input" id="rekap-search" value="${escapeHtml(search)}" placeholder="Ketik nama karyawan..." />
            </div>
          </div>
          <div class="row" style="justify-content:space-between">
            <div class="sub-pill-group">
              ${[
                ["all", "Semua"],
                ["sisa", "Ada Sisa"],
                ["dicicil", "Sedang Dicicil"],
                ["lunas", "Lunas"],
              ].map(([key, lbl]) => `
                <button type="button" class="btn btn-sm ${statusFilter === key ? "btn-primary" : "btn-ghost"}" data-st-filter="${key}">${lbl}</button>
              `).join("")}
            </div>
            <span style="font-size:12px;color:var(--text-muted)">
              ${summary.jumlah_cicilan || 0} cicilan · ${summary.jumlah_potongan || 0} potongan tercatat
            </span>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Gaji Kotor</div>
          <div class="kpi-val num">Rp ${formatRupiah(summary.total_kotor)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Potongan (${summary.jumlah_potongan || 0})</div>
          <div class="kpi-val num" style="color:var(--rose)">- Rp ${formatRupiah(summary.total_potongan)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Hak Bersih · Dibayar (${summary.jumlah_cicilan || 0}x)</div>
          <div class="kpi-val num" style="color:var(--emerald)">Rp ${formatRupiah(summary.total_terbayar)}</div>
          <div style="font-size:11.5px;color:var(--text-muted)">Dari hak bersih Rp ${formatRupiah(summary.total_hak)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Sisa Saldo</div>
          <div class="kpi-val num" style="color:${summary.total_sisa <= 0 ? "var(--emerald)" : "var(--primary)"}">Rp ${formatRupiah(summary.total_sisa)}</div>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap desktop-table">
          <table class="data-table">
            <thead>
              <tr>
                <th style="width:40px"></th>
                <th>Nama</th>
                <th style="text-align:center">V / J / T</th>
                <th style="text-align:right">Potongan</th>
                <th style="text-align:right">Hak Bersih</th>
                <th style="text-align:right">Dibayar / Dicicil</th>
                <th style="text-align:right">Sisa Saldo</th>
                <th>Status</th>
                <th style="text-align:right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${items.length ? items.map((k) => {
                const isOpen = !!expanded[k.id];
                const pct = k.total_hak > 0 ? Math.min(100, Math.round((k.total_terbayar / k.total_hak) * 100)) : (k.total_terbayar > 0 ? 100 : 0);
                return `
                  <tr>
                    <td>
                      <button type="button" class="icon-btn" style="width:30px;height:30px" data-expand="${k.id}" title="Lihat Rincian Potongan &amp; Cicilan">
                        ${icons.chevronDown}
                      </button>
                    </td>
                    <td>
                      <strong>${escapeHtml(k.nama)}</strong>
                      <div class="progress-track" style="margin-top:5px;max-width:140px"><div class="progress-bar" style="width:${pct}%"></div></div>
                    </td>
                    <td style="text-align:center" class="num">
                      <span style="color:var(--emerald);font-weight:700">${k.V}</span> /
                      <span style="color:var(--blue);font-weight:700">${k.J}</span> /
                      <span style="color:var(--amber);font-weight:700">${k.T}</span>
                    </td>
                    <td style="text-align:right;font-weight:700;color:${k.total_potongan > 0 ? "var(--rose)" : "var(--text-muted)"}" class="num">
                      ${k.total_potongan > 0 ? `- Rp ${formatRupiah(k.total_potongan)}` : "-"}
                    </td>
                    <td style="text-align:right" class="num">
                      <strong>Rp ${formatRupiah(k.total_hak)}</strong>
                      ${k.total_potongan > 0 ? `<div style="font-size:11px;color:var(--text-muted)">Kotor ${formatRupiah(k.total_kotor)}</div>` : ""}
                    </td>
                    <td style="text-align:right;color:var(--emerald);font-weight:700" class="num">
                      Rp ${formatRupiah(k.total_terbayar)}
                      <div style="font-size:11px;color:var(--text-muted);font-weight:600">${k.jumlah_cicilan || 0}x bayar</div>
                    </td>
                    <td style="text-align:right;font-weight:800;color:${k.sisa <= 0 ? "var(--emerald)" : "var(--primary)"}" class="num">Rp ${formatRupiah(k.sisa)}</td>
                    <td>${renderStatusBadge(k.status_bayar, k.jumlah_cicilan)}</td>
                    <td style="text-align:right">
                      <div class="row" style="justify-content:flex-end;gap:6px">
                        <button type="button" class="btn btn-emerald btn-sm" data-quick-pay="${k.id}" data-pay-bulan="${bulan}" data-pay-tahun="${tahun}">Bayar</button>
                        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${k.id}" data-pot-bulan="${bulan}" data-pot-tahun="${tahun}">Pot.</button>
                        <button type="button" class="btn btn-ghost btn-sm" data-slip="${k.id}">${icons.print} Slip</button>
                      </div>
                    </td>
                  </tr>
                  ${isOpen ? `
                    <tr>
                      <td colspan="9" style="background:var(--surface-2);padding:14px 20px">
                        <div class="stack" style="gap:14px">
                          <div>
                            <div class="row" style="justify-content:space-between;margin-bottom:8px">
                              <div class="field-label">Rincian Potongan Bulan Ini — ${escapeHtml(k.nama)}</div>
                              <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${k.id}" data-pot-bulan="${bulan}" data-pot-tahun="${tahun}">${icons.plus} Tambah Potongan</button>
                            </div>
                            ${(k.potongan_list || []).length ? `
                              <div class="row">
                                ${k.potongan_list.map((pt) => `
                                  <div class="card card-pad" style="padding:10px 12px;min-width:230px;flex:1">
                                    <div class="row" style="justify-content:space-between">
                                      <div>
                                        <span class="badge badge-rose">${escapeHtml(pt.kategori)}</span>
                                        <div style="font-size:12.5px;font-weight:600;margin-top:4px">${escapeHtml(pt.keterangan || "-")}</div>
                                      </div>
                                      <div class="row" style="gap:6px">
                                        <strong class="num" style="color:var(--rose)">- Rp ${formatRupiah(pt.nominal)}</strong>
                                        <button type="button" class="icon-btn" style="width:28px;height:28px;color:var(--rose)" data-del-pot="${pt.id}" title="Hapus Potongan">${icons.trash}</button>
                                      </div>
                                    </div>
                                  </div>
                                `).join("")}
                              </div>
                            ` : `<span style="color:var(--text-muted);font-size:12.5px">Tidak ada potongan bulan ini.</span>`}
                          </div>

                          <div>
                            <div class="field-label" style="margin-bottom:8px">Histori Cicilan &amp; Pembayaran — ${escapeHtml(k.nama)}</div>
                            ${k.logs.length ? `
                              <div class="row">
                                ${k.logs.map((l) => `
                                  <div class="card card-pad" style="padding:10px 12px;min-width:230px;flex:1">
                                    <div class="row" style="justify-content:space-between">
                                      <div>
                                        <div style="font-size:11px;color:var(--text-muted)">${formatDateIndo(l.tanggal_bayar)}</div>
                                        <div style="font-size:12.5px;font-weight:600">${escapeHtml(l.keterangan)}</div>
                                      </div>
                                      <div class="row" style="gap:6px">
                                        <strong class="num" style="color:var(--emerald)">+ Rp ${formatRupiah(l.nominal_bayar)}</strong>
                                        <button type="button" class="icon-btn" style="width:28px;height:28px;color:var(--rose)" data-del-log="${l.id}">${icons.trash}</button>
                                      </div>
                                    </div>
                                  </div>
                                `).join("")}
                              </div>
                            ` : `<span style="color:var(--text-muted);font-size:12.5px">Belum ada catatan pembayaran pada periode ini.</span>`}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ` : ""}
                `;
              }).join("") : `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:26px">Tidak ada data rekap yang cocok dengan filter.</td></tr>`}
            </tbody>
          </table>
        </div>

        <div class="card-pad mobile-cards">
          ${items.length ? items.map((k) => {
            const pct = k.total_hak > 0 ? Math.min(100, Math.round((k.total_terbayar / k.total_hak) * 100)) : 0;
            return `
              <div class="mobile-card-item">
                <div class="row" style="justify-content:space-between">
                  <strong>${escapeHtml(k.nama)}</strong>
                  ${renderStatusBadge(k.status_bayar, k.jumlah_cicilan)}
                </div>
                <div class="progress-track"><div class="progress-bar" style="width:${pct}%"></div></div>
                <div class="row" style="gap:6px">
                  <span class="badge badge-emerald">V: ${k.V}</span>
                  <span class="badge badge-blue">J: ${k.J}</span>
                  <span class="badge badge-amber">T: ${k.T}</span>
                  ${k.total_potongan > 0 ? `<span class="badge badge-rose">Pot: -Rp ${formatRupiah(k.total_potongan)}</span>` : ""}
                </div>
                <div class="row" style="justify-content:space-between;font-size:12.5px">
                  <span>Hak: <strong>Rp ${formatRupiah(k.total_hak)}</strong></span>
                  <span>Bayar: <strong style="color:var(--emerald)">Rp ${formatRupiah(k.total_terbayar)}</strong></span>
                  <span>Sisa: <strong style="color:var(--primary)">Rp ${formatRupiah(k.sisa)}</strong></span>
                </div>
                <div class="row" style="justify-content:flex-end;gap:6px">
                  <button type="button" class="btn btn-emerald btn-sm" data-quick-pay="${k.id}" data-pay-bulan="${bulan}" data-pay-tahun="${tahun}">Bayar</button>
                  <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${k.id}" data-pot-bulan="${bulan}" data-pot-tahun="${tahun}">Potongan</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-slip="${k.id}">${icons.print} Slip</button>
                </div>
              </div>
            `;
          }).join("") : `<p style="text-align:center;color:var(--text-muted)">Tidak ada data rekap.</p>`}
        </div>
      </div>
    `;
  };

  const renderPeriodeTab = () => {
    if (!periodePayload) {
      return `<div class="boot-screen" style="min-height:200px"><div class="spinner"></div><p>Memuat rekap periode...</p></div>`;
    }
    const { summary, per_bulan: rawMonths, per_karyawan: rawEmployees, filter } = periodePayload;

    const months = (rawMonths || []).filter((m) => {
      if (onlyWithActivity && !m.has_activity) return false;
      return matchesStatusFilter(m.status, periodeStatusFilter);
    });

    const employees = (rawEmployees || []).filter((e) =>
      matchesStatusFilter(e.status_bayar, periodeStatusFilter)
    );

    return `
      <div class="card card-pad" style="margin-bottom:16px">
        <div class="stack" style="gap:12px">
          <div class="row" style="justify-content:space-between">
            <div class="sub-pill-group">
              <span class="field-label" style="align-self:center;margin-right:4px">Preset:</span>
              <button type="button" class="btn btn-ghost btn-sm" data-preset="year">Tahun Ini (Jan–Des)</button>
              <button type="button" class="btn btn-ghost btn-sm" data-preset="s1">Semester 1 (Jan–Jun)</button>
              <button type="button" class="btn btn-ghost btn-sm" data-preset="s2">Semester 2 (Jul–Des)</button>
              <button type="button" class="btn btn-ghost btn-sm" data-preset="last3">3 Bulan Terakhir</button>
            </div>
            <span class="badge badge-orange">${escapeHtml(filter.label)}</span>
          </div>

          <div class="row">
            <div class="field" style="min-width:135px">
              <label class="field-label">Dari Bulan</label>
              <select class="select" id="per-b1">
                ${NAMA_BULAN.map((n, i) => `<option value="${i + 1}" ${bulanAwal === i + 1 ? "selected" : ""}>${n}</option>`).join("")}
              </select>
            </div>
            <div class="field" style="width:95px">
              <label class="field-label">Tahun</label>
              <input type="number" class="input" id="per-y1" value="${tahunAwal}" />
            </div>
            <div class="field" style="min-width:135px">
              <label class="field-label">Sampai Bulan</label>
              <select class="select" id="per-b2">
                ${NAMA_BULAN.map((n, i) => `<option value="${i + 1}" ${bulanAkhir === i + 1 ? "selected" : ""}>${n}</option>`).join("")}
              </select>
            </div>
            <div class="field" style="width:95px">
              <label class="field-label">Tahun</label>
              <input type="number" class="input" id="per-y2" value="${tahunAkhir}" />
            </div>
            <div class="field" style="flex:1;min-width:180px">
              <label class="field-label">Filter Karyawan</label>
              <select class="select" id="per-emp">
                <option value="0">Semua Karyawan</option>
                ${karyawanList.map((k) => `<option value="${k.id}" ${String(filterKaryawanId) === String(k.id) ? "selected" : ""}>${escapeHtml(k.nama)}</option>`).join("")}
              </select>
            </div>
            <button type="button" class="btn btn-primary" id="btn-apply-periode" style="align-self:flex-end">Terapkan</button>
          </div>

          <div class="row" style="justify-content:space-between">
            <div class="sub-pill-group">
              ${[
                ["all", "Semua Status"],
                ["sisa", "Ada Sisa"],
                ["dicicil", "Sedang Dicicil"],
                ["lunas", "Lunas"],
              ].map(([key, lbl]) => `
                <button type="button" class="btn btn-sm ${periodeStatusFilter === key ? "btn-primary" : "btn-ghost"}" data-per-st="${key}">${lbl}</button>
              `).join("")}
            </div>
            <label class="row" style="font-size:12.5px;color:var(--text-muted);cursor:pointer">
              <input type="checkbox" id="chk-only-active" ${onlyWithActivity ? "checked" : ""} />
              <span>Hanya tampilkan bulan ada data</span>
            </label>
          </div>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Hak Bersih Periode</div>
          <div class="kpi-val num">Rp ${formatRupiah(summary.total_hak)}</div>
          <div style="font-size:11.5px;color:var(--text-muted)">
            Kotor Rp ${formatRupiah(summary.total_kotor)}${summary.total_potongan > 0 ? ` · <span style="color:var(--rose)">Pot. -Rp ${formatRupiah(summary.total_potongan)}</span>` : ""}
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Dibayar / Dicicil (${summary.jumlah_cicilan}x)</div>
          <div class="kpi-val num" style="color:var(--emerald)">Rp ${formatRupiah(summary.total_terbayar)}</div>
          <div class="progress-track"><div class="progress-bar" style="width:${summary.persen_terbayar}%"></div></div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Sisa Saldo</div>
          <div class="kpi-val num" style="color:${summary.total_sisa <= 0 ? "var(--emerald)" : "var(--primary)"}">Rp ${formatRupiah(summary.total_sisa)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Bulan Aktif</div>
          <div class="kpi-val num">${summary.bulan_aktif} <span style="font-size:13px;color:var(--text-muted);font-weight:600">/ ${summary.total_bulan} bln</span></div>
        </div>
      </div>

      <div class="card">
        <div class="card-header" style="flex-wrap:wrap">
          <div class="sub-pill-group">
            <button type="button" class="btn btn-sm ${periodeView === "per_bulan" ? "btn-dark" : "btn-ghost"}" data-per-view="per_bulan">Rincian Per Bulan (${months.length})</button>
            <button type="button" class="btn btn-sm ${periodeView === "per_karyawan" ? "btn-dark" : "btn-ghost"}" data-per-view="per_karyawan">Akumulasi Per Karyawan (${employees.length})</button>
          </div>
          <span style="font-size:12px;color:var(--text-muted)">Klik baris untuk melihat detail potongan, cicilan &amp; sisa per karyawan</span>
        </div>

        ${periodeView === "per_bulan" ? `
          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:40px"></th>
                  <th>Periode</th>
                  <th style="text-align:right">Potongan</th>
                  <th style="text-align:right">Hak Bersih</th>
                  <th style="text-align:right">Dibayar / Dicicil</th>
                  <th style="text-align:right">Sisa Saldo</th>
                  <th>Status</th>
                  <th style="text-align:right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                ${months.length ? months.map((m) => {
                  const key = `${m.tahun}-${m.bulan}`;
                  const isOpen = !!expandedMonthKey[key];
                  const activeItems = (m.items || []).filter((it) => it.total_kotor > 0 || it.total_potongan > 0 || it.total_terbayar > 0 || (it.V + it.J + it.T + it.X) > 0);
                  return `
                    <tr>
                      <td>
                        <button type="button" class="icon-btn" style="width:30px;height:30px" data-expand-month="${key}">${icons.chevronDown}</button>
                      </td>
                      <td><strong>${escapeHtml(m.label)}</strong></td>
                      <td style="text-align:right;font-weight:700;color:${m.total_potongan > 0 ? "var(--rose)" : "var(--text-muted)"}" class="num">
                        ${m.total_potongan > 0 ? `- Rp ${formatRupiah(m.total_potongan)}` : "-"}
                      </td>
                      <td style="text-align:right" class="num"><strong>Rp ${formatRupiah(m.total_hak)}</strong></td>
                      <td style="text-align:right;color:var(--emerald);font-weight:700" class="num">
                        Rp ${formatRupiah(m.total_terbayar)}
                        <div style="font-size:11px;color:var(--text-muted);font-weight:600">${m.jumlah_cicilan}x cicilan</div>
                      </td>
                      <td style="text-align:right;font-weight:800;color:${m.total_sisa <= 0 ? "var(--emerald)" : "var(--primary)"}" class="num">Rp ${formatRupiah(m.total_sisa)}</td>
                      <td>${renderStatusBadge(m.status, m.jumlah_cicilan)}</td>
                      <td style="text-align:right">
                        <button type="button" class="btn btn-ghost btn-sm" data-jump-month="${m.bulan}" data-jump-year="${m.tahun}">Detail Bulan</button>
                      </td>
                    </tr>
                    ${isOpen ? `
                      <tr>
                        <td colspan="8" style="background:var(--surface-2);padding:14px 18px">
                          ${activeItems.length ? `
                            <table class="data-table" style="background:var(--surface);border:1px solid var(--border);border-radius:10px">
                              <thead>
                                <tr>
                                  <th>Karyawan</th>
                                  <th style="text-align:center">V/J/T</th>
                                  <th style="text-align:right">Potongan</th>
                                  <th style="text-align:right">Hak Bersih</th>
                                  <th style="text-align:right">Dibayar / Cicilan</th>
                                  <th style="text-align:right">Sisa</th>
                                  <th>Status</th>
                                  <th style="text-align:right">Aksi</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${activeItems.map((it) => `
                                  <tr>
                                    <td>
                                      <strong>${escapeHtml(it.nama)}</strong>
                                      ${(it.potongan_list || []).length ? `
                                        <div style="margin-top:4px;font-size:11.5px;color:var(--rose)">
                                          ${it.potongan_list.map((pt) => `• Pot. ${escapeHtml(pt.kategori)}: -Rp ${formatRupiah(pt.nominal)}${pt.keterangan ? ` (${escapeHtml(pt.keterangan)})` : ""}`).join("<br/>")}
                                        </div>
                                      ` : ""}
                                      ${it.logs.length ? `
                                        <div style="margin-top:4px;font-size:11.5px;color:var(--text-muted)">
                                          ${it.logs.map((lg) => `• ${formatDateIndo(lg.tanggal_bayar)}: Rp ${formatRupiah(lg.nominal_bayar)} (${escapeHtml(lg.keterangan)})`).join("<br/>")}
                                        </div>
                                      ` : ""}
                                    </td>
                                    <td style="text-align:center" class="num">${it.V}/${it.J}/${it.T}</td>
                                    <td style="text-align:right;color:${it.total_potongan > 0 ? "var(--rose)" : "var(--text-muted)"}" class="num">${it.total_potongan > 0 ? `- Rp ${formatRupiah(it.total_potongan)}` : "-"}</td>
                                    <td style="text-align:right" class="num">Rp ${formatRupiah(it.total_hak)}</td>
                                    <td style="text-align:right;color:var(--emerald);font-weight:700" class="num">Rp ${formatRupiah(it.total_terbayar)} (${it.jumlah_cicilan}x)</td>
                                    <td style="text-align:right;font-weight:800;color:${it.sisa <= 0 ? "var(--emerald)" : "var(--primary)"}" class="num">Rp ${formatRupiah(it.sisa)}</td>
                                    <td>${renderStatusBadge(it.status_bayar, it.jumlah_cicilan)}</td>
                                    <td style="text-align:right">
                                      <div class="row" style="justify-content:flex-end;gap:6px">
                                        <button type="button" class="btn btn-emerald btn-sm" data-quick-pay="${it.id}" data-pay-bulan="${m.bulan}" data-pay-tahun="${m.tahun}">Bayar</button>
                                        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${it.id}" data-pot-bulan="${m.bulan}" data-pot-tahun="${m.tahun}">Pot.</button>
                                        <button type="button" class="btn btn-ghost btn-sm" data-per-slip="${key}:${it.id}">${icons.print} Slip</button>
                                      </div>
                                    </td>
                                  </tr>
                                `).join("")}
                              </tbody>
                            </table>
                          ` : `<span style="color:var(--text-muted);font-size:12.5px">Tidak ada rincian karyawan pada bulan ini.</span>`}
                        </td>
                      </tr>
                    ` : ""}
                  `;
                }).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:26px">Tidak ada data pada rentang periode ini.</td></tr>`}
              </tbody>
            </table>
          </div>

          <div class="card-pad mobile-cards">
            ${months.length ? months.map((m) => {
              const key = `${m.tahun}-${m.bulan}`;
              const isOpen = !!expandedMonthKey[key];
              const activeItems = (m.items || []).filter((it) => it.total_kotor > 0 || it.total_potongan > 0 || it.total_terbayar > 0 || (it.V + it.J + it.T + it.X) > 0);
              return `
                <div class="mobile-card-item">
                  <div class="row" style="justify-content:space-between">
                    <strong>${escapeHtml(m.label)}</strong>
                    ${renderStatusBadge(m.status, m.jumlah_cicilan)}
                  </div>
                  <div class="row" style="justify-content:space-between;font-size:12.5px">
                    <span>Hak: <strong>Rp ${formatRupiah(m.total_hak)}</strong>${m.total_potongan > 0 ? ` <span style="color:var(--rose)">(-${formatRupiah(m.total_potongan)})</span>` : ""}</span>
                    <span>Bayar: <strong style="color:var(--emerald)">Rp ${formatRupiah(m.total_terbayar)}</strong></span>
                    <span>Sisa: <strong style="color:var(--primary)">Rp ${formatRupiah(m.total_sisa)}</strong></span>
                  </div>
                  <div class="row" style="justify-content:space-between">
                    <button type="button" class="btn btn-ghost btn-sm" data-expand-month="${key}">${isOpen ? "Tutup Rincian" : `Lihat Rincian (${activeItems.length})`}</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-jump-month="${m.bulan}" data-jump-year="${m.tahun}">Detail Bulan</button>
                  </div>
                  ${isOpen && activeItems.length ? `
                    <div class="stack" style="gap:8px;padding-top:8px;border-top:1px solid var(--border)">
                      ${activeItems.map((it) => `
                        <div style="padding:8px;border-radius:8px;background:var(--surface-2);font-size:12px">
                          <div class="row" style="justify-content:space-between">
                            <strong>${escapeHtml(it.nama)}</strong>
                            ${renderStatusBadge(it.status_bayar, it.jumlah_cicilan)}
                          </div>
                          <div class="row" style="justify-content:space-between;margin-top:4px">
                            <span>Hak: Rp ${formatRupiah(it.total_hak)}</span>
                            <span>Bayar: Rp ${formatRupiah(it.total_terbayar)}</span>
                            <span>Sisa: <strong>Rp ${formatRupiah(it.sisa)}</strong></span>
                          </div>
                          <div class="row" style="justify-content:flex-end;margin-top:6px;gap:6px">
                            <button type="button" class="btn btn-emerald btn-sm" data-quick-pay="${it.id}" data-pay-bulan="${m.bulan}" data-pay-tahun="${m.tahun}">Bayar</button>
                            <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${it.id}" data-pot-bulan="${m.bulan}" data-pot-tahun="${m.tahun}">Potongan</button>
                          </div>
                        </div>
                      `).join("")}
                    </div>
                  ` : ""}
                </div>
              `;
            }).join("") : `<p style="text-align:center;color:var(--text-muted)">Tidak ada data pada rentang periode ini.</p>`}
          </div>
        ` : `
          <div class="table-wrap desktop-table">
            <table class="data-table">
              <thead>
                <tr>
                  <th style="width:40px"></th>
                  <th>Nama Karyawan</th>
                  <th style="text-align:center">Bulan Aktif</th>
                  <th style="text-align:center">V / J / T</th>
                  <th style="text-align:right">Potongan</th>
                  <th style="text-align:right">Hak Bersih</th>
                  <th style="text-align:right">Dibayar / Dicicil</th>
                  <th style="text-align:right">Sisa Saldo</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                ${employees.length ? employees.map((emp) => {
                  const isOpen = !!expandedPeriodeEmp[emp.id];
                  return `
                    <tr>
                      <td>
                        <button type="button" class="icon-btn" style="width:30px;height:30px" data-expand-emp="${emp.id}">${icons.chevronDown}</button>
                      </td>
                      <td><strong>${escapeHtml(emp.nama)}</strong></td>
                      <td style="text-align:center" class="num">${emp.bulan_aktif} bln</td>
                      <td style="text-align:center" class="num">${emp.V} / ${emp.J} / ${emp.T}</td>
                      <td style="text-align:right;font-weight:700;color:${emp.total_potongan > 0 ? "var(--rose)" : "var(--text-muted)"}" class="num">
                        ${emp.total_potongan > 0 ? `- Rp ${formatRupiah(emp.total_potongan)}` : "-"}
                      </td>
                      <td style="text-align:right" class="num"><strong>Rp ${formatRupiah(emp.total_hak)}</strong></td>
                      <td style="text-align:right;color:var(--emerald);font-weight:700" class="num">Rp ${formatRupiah(emp.total_terbayar)} (${emp.jumlah_cicilan}x)</td>
                      <td style="text-align:right;font-weight:800;color:${emp.sisa <= 0 ? "var(--emerald)" : "var(--primary)"}" class="num">Rp ${formatRupiah(emp.sisa)}</td>
                      <td>${renderStatusBadge(emp.status_bayar, emp.jumlah_cicilan)}</td>
                    </tr>
                    ${isOpen ? `
                      <tr>
                        <td colspan="9" style="background:var(--surface-2);padding:14px 18px">
                          ${emp.rincian_bulan.length ? `
                            <table class="data-table" style="background:var(--surface);border:1px solid var(--border)">
                              <thead>
                                <tr>
                                  <th>Bulan</th>
                                  <th style="text-align:right">Potongan</th>
                                  <th style="text-align:right">Hak Bersih</th>
                                  <th style="text-align:right">Dibayar / Dicicil</th>
                                  <th style="text-align:right">Sisa</th>
                                  <th>Status</th>
                                  <th style="text-align:right">Aksi</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${emp.rincian_bulan.map((rb) => `
                                  <tr>
                                    <td>
                                      <strong>${escapeHtml(rb.label)}</strong>
                                      ${(rb.potongan_list || []).length ? `
                                        <div style="font-size:11.5px;color:var(--rose);margin-top:3px">
                                          ${rb.potongan_list.map((pt) => `• Pot. ${escapeHtml(pt.kategori)}: -Rp ${formatRupiah(pt.nominal)}${pt.keterangan ? ` (${escapeHtml(pt.keterangan)})` : ""}`).join("<br/>")}
                                        </div>
                                      ` : ""}
                                      ${rb.logs.length ? `
                                        <div style="font-size:11.5px;color:var(--text-muted);margin-top:3px">
                                          ${rb.logs.map((lg) => `• ${formatDateIndo(lg.tanggal_bayar)}: Rp ${formatRupiah(lg.nominal_bayar)} (${escapeHtml(lg.keterangan)})`).join("<br/>")}
                                        </div>
                                      ` : ""}
                                    </td>
                                    <td style="text-align:right;color:${rb.total_potongan > 0 ? "var(--rose)" : "var(--text-muted)"}" class="num">${rb.total_potongan > 0 ? `- Rp ${formatRupiah(rb.total_potongan)}` : "-"}</td>
                                    <td style="text-align:right" class="num">Rp ${formatRupiah(rb.total_hak)}</td>
                                    <td style="text-align:right;color:var(--emerald);font-weight:700" class="num">Rp ${formatRupiah(rb.total_terbayar)} (${rb.jumlah_cicilan}x)</td>
                                    <td style="text-align:right;font-weight:800;color:${rb.sisa <= 0 ? "var(--emerald)" : "var(--primary)"}" class="num">Rp ${formatRupiah(rb.sisa)}</td>
                                    <td>${renderStatusBadge(rb.status_bayar, rb.jumlah_cicilan)}</td>
                                    <td style="text-align:right">
                                      <div class="row" style="justify-content:flex-end;gap:6px">
                                        <button type="button" class="btn btn-emerald btn-sm" data-quick-pay="${emp.id}" data-pay-bulan="${rb.bulan}" data-pay-tahun="${rb.tahun}">Bayar</button>
                                        <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-quick-pot="${emp.id}" data-pot-bulan="${rb.bulan}" data-pot-tahun="${rb.tahun}">Pot.</button>
                                      </div>
                                    </td>
                                  </tr>
                                `).join("")}
                              </tbody>
                            </table>
                          ` : `<span style="color:var(--text-muted);font-size:12.5px">Belum ada aktivitas pada rentang ini.</span>`}
                        </td>
                      </tr>
                    ` : ""}
                  `;
                }).join("") : `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:26px">Tidak ada data karyawan yang cocok.</td></tr>`}
              </tbody>
            </table>
          </div>

          <div class="card-pad mobile-cards">
            ${employees.length ? employees.map((emp) => `
              <div class="mobile-card-item">
                <div class="row" style="justify-content:space-between">
                  <strong>${escapeHtml(emp.nama)}</strong>
                  ${renderStatusBadge(emp.status_bayar, emp.jumlah_cicilan)}
                </div>
                <div class="row" style="justify-content:space-between;font-size:12.5px">
                  <span>Hak: <strong>Rp ${formatRupiah(emp.total_hak)}</strong>${emp.total_potongan > 0 ? ` <span style="color:var(--rose)">(-${formatRupiah(emp.total_potongan)})</span>` : ""}</span>
                  <span>Bayar: <strong style="color:var(--emerald)">Rp ${formatRupiah(emp.total_terbayar)}</strong></span>
                  <span>Sisa: <strong style="color:var(--primary)">Rp ${formatRupiah(emp.sisa)}</strong></span>
                </div>
                <div style="font-size:11.5px;color:var(--text-muted)">
                  ${emp.rincian_bulan.map((rb) => `${escapeHtml(rb.label)}: Sisa Rp ${formatRupiah(rb.sisa)}`).join(" · ")}
                </div>
              </div>
            `).join("") : `<p style="text-align:center;color:var(--text-muted)">Tidak ada data karyawan.</p>`}
          </div>
        `}
      </div>
    `;
  };

  const draw = () => {
    const periodeCsvQs = new URLSearchParams({
      bulan_awal: String(bulanAwal),
      tahun_awal: String(tahunAwal),
      bulan_akhir: String(bulanAkhir),
      tahun_akhir: String(tahunAkhir),
      karyawan_id: String(filterKaryawanId || 0),
    }).toString();

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.report} Rekapitulasi &amp; Slip Gaji</h1>
          <p class="page-subtitle">Pantau gaji kotor, potongan per bulan, hak bersih, jumlah dibayar/dicicil, dan sisa tanggungan.</p>
        </div>
        <div class="row">
          ${activeTab === "bulan" ? `
            <a href="/api/rekap/export.csv?bulan=${bulan}&tahun=${tahun}" class="btn btn-ghost">${icons.download} Export CSV</a>
            <button type="button" class="btn btn-dark" id="btn-print-global">${icons.print} Cetak Laporan Bulan</button>
          ` : `
            <a href="/api/rekap/periode/export.csv?${periodeCsvQs}" class="btn btn-ghost">${icons.download} Export CSV Periode</a>
            <button type="button" class="btn btn-dark" id="btn-print-periode">${icons.print} Cetak Laporan Periode</button>
          `}
        </div>
      </div>

      <div style="margin-bottom:16px">
        <div class="tabs-bar" role="tablist">
          <button type="button" role="tab" class="tab-btn ${activeTab === "bulan" ? "active" : ""}" data-tab="bulan">
            ${icons.calendar} Rekap Per Bulan
          </button>
          <button type="button" role="tab" class="tab-btn ${activeTab === "periode" ? "active" : ""}" data-tab="periode">
            ${icons.report} Rekap Per Periode
          </button>
        </div>
      </div>

      ${activeTab === "bulan" ? renderBulanTab() : renderPeriodeTab()}
    `;

    root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextTab = btn.getAttribute("data-tab");
        if (nextTab === activeTab) return;
        activeTab = nextTab;
        if (activeTab === "periode" && !periodePayload) {
          draw();
          await loadRekapPeriode();
        } else {
          draw();
        }
      });
    });

    root.querySelectorAll("[data-quick-pay]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kid = Number(btn.getAttribute("data-quick-pay"));
        const pBulan = Number(btn.getAttribute("data-pay-bulan"));
        const pTahun = Number(btn.getAttribute("data-pay-tahun"));
        let item = null;
        if (activeTab === "bulan" && payload) {
          item = (payload.items || []).find((x) => Number(x.id) === kid);
        } else if (periodePayload) {
          const monthObj = (periodePayload.per_bulan || []).find((m) => m.bulan === pBulan && m.tahun === pTahun);
          item = monthObj?.items?.find((x) => Number(x.id) === kid);
        }
        if (item) {
          openQuickBayarModal({
            karyawanId: kid,
            nama: item.nama,
            targetBulan: pBulan,
            targetTahun: pTahun,
            kotor: item.total_kotor ?? item.total_hak,
            potongan: item.total_potongan || 0,
            hak: item.total_hak,
            terbayar: item.total_terbayar,
            sisa: item.sisa,
          });
        }
      });
    });

    root.querySelectorAll("[data-quick-pot]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kid = Number(btn.getAttribute("data-quick-pot"));
        const pBulan = Number(btn.getAttribute("data-pot-bulan"));
        const pTahun = Number(btn.getAttribute("data-pot-tahun"));
        const empName = karyawanList.find((k) => Number(k.id) === kid)?.nama
          || payload?.items?.find((x) => Number(x.id) === kid)?.nama
          || "Karyawan";
        openPotonganModal({ karyawanId: kid, nama: empName, targetBulan: pBulan, targetTahun: pTahun });
      });
    });

    if (activeTab === "bulan") {
      document.getElementById("rekap-bulan")?.addEventListener("change", (e) => {
        bulan = Number(e.target.value);
        loadRekap();
      });
      document.getElementById("rekap-tahun")?.addEventListener("change", (e) => {
        const y = Number(e.target.value);
        if (y >= 2000 && y <= 2100) {
          tahun = y;
          loadRekap();
        }
      });
      document.getElementById("rekap-search")?.addEventListener("input", (e) => {
        search = e.target.value;
        draw();
        const el = document.getElementById("rekap-search");
        if (el) {
          el.focus();
          el.setSelectionRange(search.length, search.length);
        }
      });
      root.querySelectorAll("[data-st-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          statusFilter = btn.getAttribute("data-st-filter");
          draw();
        });
      });
      root.querySelectorAll("[data-expand]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-expand");
          expanded[id] = !expanded[id];
          draw();
        });
      });
      root.querySelectorAll("[data-slip]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = Number(btn.getAttribute("data-slip"));
          const emp = (payload?.items || []).find((x) => Number(x.id) === id);
          if (emp) openPrintPreview(`Preview Slip Gaji — ${emp.nama}`, buildSlipHtml(emp));
        });
      });
      document.getElementById("btn-print-global")?.addEventListener("click", () => {
        const filtered = (payload?.items || []).filter((k) => {
          if (search && !k.nama.toLowerCase().includes(search.toLowerCase())) return false;
          return matchesStatusFilter(k.status_bayar, statusFilter);
        });
        openPrintPreview(`Laporan Global — ${NAMA_BULAN[bulan - 1]} ${tahun}`, buildGlobalHtml(filtered, payload?.logs || []));
      });
      root.querySelectorAll("[data-del-log]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const pid = btn.getAttribute("data-del-log");
          const ok = await confirmDialog({
            title: "Hapus Log Pembayaran?",
            message: "Catatan cicilan ini akan dihapus dari rekap.",
            confirmText: "Ya, Hapus",
            danger: true,
          });
          if (!ok) return;
          try {
            await apiFetch(`/api/bayar/${pid}`, { method: "DELETE" });
            showToast("Pembayaran dihapus.", "success");
            await loadRekap();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
      root.querySelectorAll("[data-del-pot]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const pid = btn.getAttribute("data-del-pot");
          const ok = await confirmDialog({
            title: "Hapus Potongan Gaji?",
            message: "Nominal potongan ini akan dihapus dan hak gaji bersih dihitung ulang.",
            confirmText: "Ya, Hapus",
            danger: true,
          });
          if (!ok) return;
          try {
            await apiFetch(`/api/potongan/${pid}`, { method: "DELETE" });
            showToast("Data potongan dihapus.", "success");
            await loadRekap();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      });
    } else {
      document.getElementById("btn-print-periode")?.addEventListener("click", () => {
        if (periodePayload) {
          openPrintPreview(`Laporan Periode — ${periodePayload.filter.label}`, buildPeriodePrintHtml(periodePayload));
        }
      });
      document.getElementById("btn-apply-periode")?.addEventListener("click", () => {
        bulanAwal = Number(document.getElementById("per-b1").value);
        tahunAwal = Number(document.getElementById("per-y1").value);
        bulanAkhir = Number(document.getElementById("per-b2").value);
        tahunAkhir = Number(document.getElementById("per-y2").value);
        filterKaryawanId = document.getElementById("per-emp").value;
        loadRekapPeriode();
      });
      document.getElementById("per-emp")?.addEventListener("change", (e) => {
        filterKaryawanId = e.target.value;
        loadRekapPeriode();
      });
      root.querySelectorAll("[data-preset]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const p = btn.getAttribute("data-preset");
          const curY = now.getFullYear();
          const curM = now.getMonth() + 1;
          if (p === "year") {
            bulanAwal = 1; tahunAwal = curY; bulanAkhir = 12; tahunAkhir = curY;
          } else if (p === "s1") {
            bulanAwal = 1; tahunAwal = curY; bulanAkhir = 6; tahunAkhir = curY;
          } else if (p === "s2") {
            bulanAwal = 7; tahunAwal = curY; bulanAkhir = 12; tahunAkhir = curY;
          } else if (p === "last3") {
            const dStart = new Date(curY, curM - 3, 1);
            bulanAwal = dStart.getMonth() + 1;
            tahunAwal = dStart.getFullYear();
            bulanAkhir = curM;
            tahunAkhir = curY;
          }
          loadRekapPeriode();
        });
      });
      root.querySelectorAll("[data-per-st]").forEach((btn) => {
        btn.addEventListener("click", () => {
          periodeStatusFilter = btn.getAttribute("data-per-st");
          draw();
        });
      });
      document.getElementById("chk-only-active")?.addEventListener("change", (e) => {
        onlyWithActivity = e.target.checked;
        draw();
      });
      root.querySelectorAll("[data-per-view]").forEach((btn) => {
        btn.addEventListener("click", () => {
          periodeView = btn.getAttribute("data-per-view");
          draw();
        });
      });
      root.querySelectorAll("[data-expand-month]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.getAttribute("data-expand-month");
          expandedMonthKey[k] = !expandedMonthKey[k];
          draw();
        });
      });
      root.querySelectorAll("[data-expand-emp]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const k = btn.getAttribute("data-expand-emp");
          expandedPeriodeEmp[k] = !expandedPeriodeEmp[k];
          draw();
        });
      });
      root.querySelectorAll("[data-jump-month]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          bulan = Number(btn.getAttribute("data-jump-month"));
          tahun = Number(btn.getAttribute("data-jump-year"));
          activeTab = "bulan";
          await loadRekap();
        });
      });
      root.querySelectorAll("[data-per-slip]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const [key, kidStr] = btn.getAttribute("data-per-slip").split(":");
          const [yStr, bStr] = key.split("-");
          const mObj = (periodePayload?.per_bulan || []).find(
            (m) => m.tahun === Number(yStr) && m.bulan === Number(bStr)
          );
          const emp = mObj?.items?.find((x) => Number(x.id) === Number(kidStr));
          if (emp && mObj) {
            openPrintPreview(`Preview Slip Gaji — ${emp.nama}`, buildSlipHtml(emp, mObj.bulan, mObj.tahun, mObj.tarif));
          }
        });
      });
    }
  };

  await loadKaryawanList();
  await loadRekap();
}
