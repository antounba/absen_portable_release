// Input Absen & Fleksi Gaji Page — Interactive Mon-Sun Calendar + Quick Brush + Bulk Actions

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

const CYCLE_ORDER = ["-", "V", "J", "T", "X"];
const CODE_LABELS = {
  V: "Full",
  J: "Jumat",
  T: "Tengah",
  X: "Alpa",
  "-": "Kosong",
};

export async function renderAbsen(root) {
  const now = new Date();
  let karyawanList = [];
  let selectedId = sessionStorage.getItem("absen_selected_emp") || "";
  let bulan = Number(sessionStorage.getItem("absen_selected_bulan")) || (now.getMonth() + 1);
  let tahun = Number(sessionStorage.getItem("absen_selected_tahun")) || now.getFullYear();

  sessionStorage.removeItem("absen_selected_emp");
  sessionStorage.removeItem("absen_selected_bulan");
  sessionStorage.removeItem("absen_selected_tahun");

  let absensi = {};
  let tarif = { V: 150000, J: 100000, T: 75000, X: 0 };
  let tarifSource = "default";
  let totalTerbayar = 0;
  let logs = [];
  let totalPotongan = 0;
  let potonganList = [];
  let brush = "CYCLE"; // 'CYCLE' | 'V' | 'J' | 'T' | 'X' | '-'
  let focusedDay = null;

  const loadEmployees = async () => {
    const res = await apiFetch("/api/karyawan?aktif=1");
    karyawanList = res.data || [];
    if (karyawanList.length > 0 && !karyawanList.some((k) => String(k.id) === String(selectedId))) {
      selectedId = String(karyawanList[0].id);
    }
  };

  const loadPeriodData = async () => {
    if (!selectedId) {
      draw();
      return;
    }
    const res = await apiFetch(`/api/absen?karyawan_id=${selectedId}&bulan=${bulan}&tahun=${tahun}`);
    absensi = res.data || {};
    tarif = res.tarif || { V: 150000, J: 100000, T: 75000, X: 0 };
    tarifSource = res.tarif_source || "default";
    totalTerbayar = Number(res.total_terbayar) || 0;
    logs = res.logs || [];
    totalPotongan = Number(res.total_potongan) || 0;
    potonganList = res.potongan_list || [];
    draw();
  };

  const computeTotals = () => {
    const counts = { V: 0, J: 0, T: 0, X: 0 };
    Object.values(absensi).forEach((k) => {
      if (counts[k] !== undefined) counts[k] += 1;
    });
    const gajiKotor =
      counts.V * tarif.V + counts.J * tarif.J + counts.T * tarif.T + counts.X * (tarif.X || 0);
    const totalHak = gajiKotor - totalPotongan;
    return { counts, gajiKotor, totalPotongan, totalHak, sisa: totalHak - totalTerbayar };
  };

  const saveCell = async (tglStr, newCode) => {
    const prev = absensi[tglStr];
    if (newCode === "-") {
      delete absensi[tglStr];
    } else {
      absensi[tglStr] = newCode;
    }
    draw();
    try {
      await apiFetch("/api/absen", {
        method: "POST",
        body: JSON.stringify({ karyawan_id: Number(selectedId), tanggal: tglStr, kode: newCode }),
      });
    } catch (err) {
      if (prev) absensi[tglStr] = prev;
      else delete absensi[tglStr];
      draw();
      showToast(err.message || "Gagal menyimpan absen.", "error");
    }
  };

  const runBulk = async (mode) => {
    if (!selectedId) return;
    if (mode === "clear") {
      const ok = await confirmDialog({
        title: "Kosongkan Absensi Bulan Ini?",
        message: `Semua catatan absensi pada ${NAMA_BULAN[bulan - 1]} ${tahun} untuk karyawan terpilih akan dihapus.`,
        confirmText: "Ya, Kosongkan",
        danger: true,
      });
      if (!ok) return;
    }
    try {
      const res = await apiFetch("/api/absen/bulk", {
        method: "POST",
        body: JSON.stringify({ karyawan_id: Number(selectedId), bulan, tahun, mode }),
      });
      showToast(res.message, "success");
      await loadPeriodData();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const openTarifModal = () => {
    openModal({
      title: `Master Tarif — ${NAMA_BULAN[bulan - 1]} ${tahun}`,
      bodyHtml: `
        <form id="tarif-form" class="stack">
          ${tarifSource !== "exact" ? `
            <div class="badge badge-amber" style="align-self:flex-start">
              Saat ini memakai tarif ${tarifSource === "inherited" ? "warisan bulan sebelumnya" : "bawaan sistem"}. Simpan untuk mengunci tarif bulan ini.
            </div>
          ` : ""}
          <div class="field">
            <label class="field-label">Tarif V (Full)</label>
            <input type="text" class="input" id="tarif-V" value="${formatRupiah(tarif.V)}" inputmode="numeric" />
          </div>
          <div class="field">
            <label class="field-label">Tarif J (Jumat)</label>
            <input type="text" class="input" id="tarif-J" value="${formatRupiah(tarif.J)}" inputmode="numeric" />
          </div>
          <div class="field">
            <label class="field-label">Tarif T (Tengah)</label>
            <input type="text" class="input" id="tarif-T" value="${formatRupiah(tarif.T)}" inputmode="numeric" />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="tarif-cancel">Batal</button>
        <button type="submit" form="tarif-form" class="btn btn-primary">Simpan Tarif</button>
      `,
      onMount: () => {
        ["V", "J", "T"].forEach((k) => {
          const inp = document.getElementById(`tarif-${k}`);
          inp?.addEventListener("input", () => {
            const val = parseRupiah(inp.value);
            inp.value = val ? formatRupiah(val) : "";
          });
        });
        document.getElementById("tarif-V")?.focus();
        document.getElementById("tarif-cancel")?.addEventListener("click", closeModal);
        document.getElementById("tarif-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const payload = {
            bulan,
            tahun,
            V: parseRupiah(document.getElementById("tarif-V").value),
            J: parseRupiah(document.getElementById("tarif-J").value),
            T: parseRupiah(document.getElementById("tarif-T").value),
            X: 0,
          };
          try {
            const res = await apiFetch("/api/tarif", { method: "POST", body: JSON.stringify(payload) });
            closeModal();
            showToast(res.message, "success");
            await loadPeriodData();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const openBayarModal = () => {
    const { gajiKotor, totalHak, sisa } = computeTotals();
    const defaultNominal = sisa > 0 ? sisa : 0;

    openModal({
      title: "Input Pembayaran / Kasbon",
      bodyHtml: `
        <form id="bayar-form" class="stack">
          <div class="card card-pad" style="padding:12px;background:var(--surface-2);gap:6px">
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Gaji Kotor (Absen)</span>
              <strong class="num">Rp ${formatRupiah(gajiKotor)}</strong>
            </div>
            ${totalPotongan > 0 ? `
              <div class="row" style="justify-content:space-between;font-size:12.5px">
                <span style="color:var(--text-muted)">Potongan Bulan Ini</span>
                <strong class="num" style="color:var(--rose)">- Rp ${formatRupiah(totalPotongan)}</strong>
              </div>
            ` : ""}
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Hak Gaji Bersih</span>
              <strong class="num">Rp ${formatRupiah(totalHak)}</strong>
            </div>
            <div class="row" style="justify-content:space-between;font-size:12.5px">
              <span style="color:var(--text-muted)">Sudah Dibayar</span>
              <strong class="num" style="color:var(--emerald)">Rp ${formatRupiah(totalTerbayar)}</strong>
            </div>
            <div class="row" style="justify-content:space-between;font-size:13px;border-top:1px solid var(--border);padding-top:6px">
              <strong>Sisa Saldo</strong>
              <strong class="num" style="color:var(--primary)">Rp ${formatRupiah(Math.max(0, sisa))}</strong>
            </div>
          </div>
          <div class="field">
            <label class="field-label">Nominal Pembayaran (Rp)</label>
            <input type="text" class="input" id="bayar-nominal" value="${defaultNominal ? formatRupiah(defaultNominal) : ""}" placeholder="Contoh: 150.000" inputmode="numeric" required />
          </div>
          <div class="field">
            <label class="field-label">Keterangan / Catatan</label>
            <input type="text" class="input" id="bayar-ket" placeholder="Contoh: Kasbon, Cicilan 1, Pelunasan" />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="bayar-cancel">Batal</button>
        <button type="submit" form="bayar-form" class="btn btn-emerald">Proses Pembayaran</button>
      `,
      onMount: () => {
        const nomInp = document.getElementById("bayar-nominal");
        const ketInp = document.getElementById("bayar-ket");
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
        document.getElementById("bayar-cancel")?.addEventListener("click", closeModal);
        document.getElementById("bayar-form")?.addEventListener("submit", async (e) => {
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
                karyawan_id: Number(selectedId),
                bulan,
                tahun,
                nominal_bayar: nominal,
                keterangan: ketInp.value.trim(),
              }),
            });
            closeModal();
            showToast(res.message, "success");
            await loadPeriodData();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const openPotonganModal = () => {
    const empName = karyawanList.find((k) => String(k.id) === String(selectedId))?.nama || "Karyawan";
    openModal({
      title: `Tambah Potongan — ${empName} (${NAMA_BULAN[bulan - 1]} ${tahun})`,
      bodyHtml: `
        <form id="potongan-form" class="stack">
          <div class="field">
            <label class="field-label">Kategori Potongan</label>
            <select class="select" id="pot-kategori">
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
            <input type="text" class="input" id="pot-nominal" placeholder="Contoh: 50.000" inputmode="numeric" required />
          </div>
          <div class="field">
            <label class="field-label">Keterangan / Rincian Potongan</label>
            <input type="text" class="input" id="pot-ket" placeholder="Contoh: Potongan seragam, denda, iuran bulanan..." />
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="pot-cancel">Batal</button>
        <button type="submit" form="potongan-form" class="btn btn-danger">Simpan Potongan</button>
      `,
      onMount: () => {
        const nomInp = document.getElementById("pot-nominal");
        const ketInp = document.getElementById("pot-ket");
        const katSel = document.getElementById("pot-kategori");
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
        document.getElementById("pot-cancel")?.addEventListener("click", closeModal);
        document.getElementById("potongan-form")?.addEventListener("submit", async (e) => {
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
                karyawan_id: Number(selectedId),
                bulan,
                tahun,
                kategori: katSel.value,
                nominal,
                keterangan: ketInp.value.trim(),
              }),
            });
            closeModal();
            showToast(res.message, "success");
            await loadPeriodData();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const handleKeyShortcut = (e) => {
    if (!focusedDay || e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    const keyMap = { "1": "V", "2": "J", "3": "T", "4": "X", "0": "-", Backspace: "-", Delete: "-" };
    const code = keyMap[e.key];
    if (code) {
      e.preventDefault();
      saveCell(focusedDay, code);
    }
  };

  window.addEventListener("keydown", handleKeyShortcut);

  const draw = () => {
    const daysInMonth = new Date(tahun, bulan, 0).getDate();
    // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
    const firstWeekday = (new Date(tahun, bulan - 1, 1).getDay() + 6) % 7;
    const { counts, gajiKotor, totalHak, sisa } = computeTotals();
    const todayLocal = new Date();
    const todayStr = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, "0")}-${String(todayLocal.getDate()).padStart(2, "0")}`;

    const cells = [];
    for (let b = 0; b < firstWeekday; b++) {
      cells.push(`<div class="cal-cell empty"></div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const tglStr = `${tahun}-${String(bulan).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const isSun = new Date(tahun, bulan - 1, d).getDay() === 0;
      const isToday = tglStr === todayStr;
      const code = absensi[tglStr] || "-";
      cells.push(`
        <button type="button" class="cal-cell ${isSun ? "sun" : ""} ${isToday ? "today" : ""}" data-date="${tglStr}" data-code="${code}" ${isToday ? 'aria-current="date"' : ""} title="Klik untuk ubah absen (${tglStr})${isToday ? " (Hari Ini)" : ""}">
          <span class="cal-day">${d}</span>
          <span class="cal-code">${code}</span>
          <span class="cal-sub">${CODE_LABELS[code]}</span>
        </button>
      `);
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.calendar} Input Absensi &amp; Kasbon</h1>
          <p class="page-subtitle">Pilih kuas kode atau klik tanggal berulang untuk mencatat kehadiran (Shortcut keyboard: 1=V, 2=J, 3=T, 4=X, 0=Kosong).</p>
        </div>
      </div>

      <div class="card card-pad" style="margin-bottom:16px">
        <div class="row">
          <div class="field" style="flex:2;min-width:210px">
            <label class="field-label">Karyawan</label>
            <select class="select" id="absen-emp">
              ${karyawanList.length
                ? karyawanList.map((k) => `<option value="${k.id}" ${String(k.id) === String(selectedId) ? "selected" : ""}>${escapeHtml(k.nama)}</option>`).join("")
                : `<option value="">-- Belum ada karyawan aktif --</option>`}
            </select>
          </div>
          <div class="field" style="flex:1;min-width:150px">
            <label class="field-label">Bulan</label>
            <select class="select" id="absen-bulan">
              ${NAMA_BULAN.map((n, i) => `<option value="${i + 1}" ${bulan === i + 1 ? "selected" : ""}>${n}</option>`).join("")}
            </select>
          </div>
          <div class="field" style="width:110px">
            <label class="field-label">Tahun</label>
            <input type="number" class="input" id="absen-tahun" value="${tahun}" />
          </div>
        </div>
      </div>

      ${!selectedId ? `
        <div class="card card-pad" style="text-align:center;color:var(--text-muted)">
          Tambahkan karyawan aktif terlebih dahulu di menu <a href="#/karyawan" style="color:var(--primary);font-weight:700">Data Karyawan</a>.
        </div>
      ` : `
        <div class="grid-2-1">
          <div class="card card-pad stack">
            <div class="row" style="justify-content:space-between;gap:10px">
              <div class="brush-bar">
                <span class="field-label" style="margin-right:4px">Kuas:</span>
                ${[
                  ["CYCLE", "Putar"],
                  ["V", "V · Full"],
                  ["J", "J · Jumat"],
                  ["T", "T · Tengah"],
                  ["X", "X · Alpa"],
                  ["-", "Hapus (-)"],
                ].map(([val, lbl]) => `
                  <button type="button" class="brush-btn ${brush === val ? "active" : ""}" data-brush="${val}">
                    ${lbl}
                  </button>
                `).join("")}
              </div>
            </div>

            <div class="row" style="justify-content:space-between;padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
              <span style="font-size:12px;color:var(--text-muted);font-weight:600">Aksi Cepat Bulan Ini:</span>
              <div class="row" style="gap:6px">
                <button type="button" class="btn btn-ghost btn-sm" id="bulk-workdays">Isi Kerja (V + Jumat J)</button>
                <button type="button" class="btn btn-ghost btn-sm" id="bulk-fridays">Jumat → J</button>
                <button type="button" class="btn btn-ghost btn-sm" id="bulk-clear" style="color:var(--rose)">Kosongkan</button>
              </div>
            </div>

            <div>
              <div class="cal-weekdays">
                <div class="cal-weekday">Sen</div>
                <div class="cal-weekday">Sel</div>
                <div class="cal-weekday">Rab</div>
                <div class="cal-weekday">Kam</div>
                <div class="cal-weekday">Jum</div>
                <div class="cal-weekday">Sab</div>
                <div class="cal-weekday sun">Min</div>
              </div>
              <div class="cal-grid">${cells.join("")}</div>
            </div>

            <div class="row" style="justify-content:space-between;font-size:12.5px;padding-top:6px;border-top:1px solid var(--border)">
              <span class="badge badge-emerald">V (Full): ${counts.V}x</span>
              <span class="badge badge-blue">J (Jumat): ${counts.J}x</span>
              <span class="badge badge-amber">T (Tengah): ${counts.T}x</span>
              <span class="badge badge-rose">X (Alpa): ${counts.X}x</span>
              <span class="badge badge-orange"><span class="today-dot"></span>Hari Ini</span>
            </div>
          </div>

          <div class="stack">
            <div class="cash-box">
              <div class="row" style="justify-content:space-between">
                <strong style="color:#fdba74;display:flex;align-items:center;gap:8px">${icons.money} Arus Kas Gaji</strong>
                <span class="badge ${tarifSource === "exact" ? "badge-emerald" : "badge-amber"}">
                  ${tarifSource === "exact" ? "Tarif Bulan Ini" : tarifSource === "inherited" ? "Tarif Warisan" : "Tarif Default"}
                </span>
              </div>
              <div class="cash-box-row">
                <span>Tarif V / J / T</span>
                <strong class="num">${formatRupiah(tarif.V)} / ${formatRupiah(tarif.J)} / ${formatRupiah(tarif.T)}</strong>
              </div>
              <div class="cash-box-row">
                <span>Gaji Kotor (Absen)</span>
                <strong class="num">Rp ${formatRupiah(gajiKotor)}</strong>
              </div>
              ${totalPotongan > 0 ? `
                <div class="cash-box-row">
                  <span>Potongan Bulan Ini</span>
                  <strong class="num" style="color:#fda4af">- Rp ${formatRupiah(totalPotongan)}</strong>
                </div>
              ` : ""}
              <div class="cash-box-row">
                <span>Hak Gaji Bersih</span>
                <strong class="num">Rp ${formatRupiah(totalHak)}</strong>
              </div>
              <div class="cash-box-row">
                <span>Telah Dibayarkan</span>
                <strong class="num" style="color:#34d399">Rp ${formatRupiah(totalTerbayar)}</strong>
              </div>
              <div class="cash-box-balance ${sisa <= 0 && totalHak > 0 ? "paid" : ""}">
                <div style="font-size:11px;text-transform:uppercase;opacity:.75">Sisa Tanggungan</div>
                <div style="font-size:22px;font-weight:900" class="num">Rp ${formatRupiah(Math.max(0, sisa))}</div>
              </div>
            </div>

            <button type="button" class="btn btn-emerald" id="btn-bayar-gaji" style="width:100%">
              ${icons.money} ${sisa <= 0 && totalHak > 0 ? "Tambah Catatan Bon" : "Cicil / Bayar Gaji"}
            </button>

            <button type="button" class="btn btn-ghost" id="btn-potongan-gaji" style="width:100%;color:var(--rose);border-color:rgba(220,38,38,.3)">
              ${icons.plus} Tambah Potongan (Lainnya)
            </button>

            <button type="button" class="btn btn-primary" id="btn-set-tarif" style="width:100%">
              Ubah Master Tarif (${NAMA_BULAN[bulan - 1]})
            </button>

            <div class="card card-pad stack" style="gap:10px">
              <div class="row" style="justify-content:space-between">
                <strong style="font-size:13.5px">Potongan Bulan Ini</strong>
                <span class="badge ${potonganList.length ? "badge-rose" : "badge-muted"}">${potonganList.length}</span>
              </div>
              ${potonganList.length ? potonganList.map((p) => `
                <div class="row" style="justify-content:space-between;padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
                  <div style="min-width:0">
                    <div class="row" style="gap:6px">
                      <span class="badge badge-rose">${escapeHtml(p.kategori)}</span>
                      <span style="font-size:11px;color:var(--text-muted)">${formatDateIndo(p.tanggal_input)}</span>
                    </div>
                    <div style="font-size:12.5px;font-weight:600;margin-top:3px">${escapeHtml(p.keterangan || "-")}</div>
                  </div>
                  <div class="row" style="gap:6px">
                    <strong class="num" style="color:var(--rose);font-size:13px">- Rp ${formatRupiah(p.nominal)}</strong>
                    <button type="button" class="icon-btn" style="width:30px;height:30px;color:var(--rose)" data-del-pot="${p.id}" title="Hapus Potongan">${icons.trash}</button>
                  </div>
                </div>
              `).join("") : `<div style="font-size:12.5px;color:var(--text-muted)">Tidak ada potongan pada bulan ini.</div>`}
            </div>

            <div class="card card-pad stack" style="gap:10px">
              <div class="row" style="justify-content:space-between">
                <strong style="font-size:13.5px">Riwayat Pembayaran Bulan Ini</strong>
                <span class="badge badge-muted">${logs.length}</span>
              </div>
              ${logs.length ? logs.map((l) => `
                <div class="row" style="justify-content:space-between;padding:8px 10px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border)">
                  <div style="min-width:0">
                    <div style="font-size:11px;color:var(--text-muted)">${formatDateIndo(l.tanggal_bayar)}</div>
                    <div style="font-size:12.5px;font-weight:600">${escapeHtml(l.keterangan)}</div>
                  </div>
                  <div class="row" style="gap:6px">
                    <strong class="num" style="color:var(--emerald);font-size:13px">Rp ${formatRupiah(l.nominal_bayar)}</strong>
                    <button type="button" class="icon-btn" style="width:30px;height:30px;color:var(--rose)" data-del-pay="${l.id}" title="Hapus Pembayaran">${icons.trash}</button>
                  </div>
                </div>
              `).join("") : `<div style="font-size:12.5px;color:var(--text-muted)">Belum ada cicilan/pembayaran pada periode ini.</div>`}
            </div>
          </div>
        </div>
      `}
    `;

    document.getElementById("absen-emp")?.addEventListener("change", (e) => {
      selectedId = e.target.value;
      loadPeriodData();
    });
    document.getElementById("absen-bulan")?.addEventListener("change", (e) => {
      bulan = Number(e.target.value);
      loadPeriodData();
    });
    document.getElementById("absen-tahun")?.addEventListener("change", (e) => {
      const y = Number(e.target.value);
      if (y >= 2000 && y <= 2100) {
        tahun = y;
        loadPeriodData();
      }
    });

    root.querySelectorAll("[data-brush]").forEach((btn) => {
      btn.addEventListener("click", () => {
        brush = btn.getAttribute("data-brush");
        draw();
      });
    });

    root.querySelectorAll(".cal-cell[data-date]").forEach((cell) => {
      cell.addEventListener("focus", () => {
        focusedDay = cell.getAttribute("data-date");
      });
      cell.addEventListener("click", () => {
        const tgl = cell.getAttribute("data-date");
        focusedDay = tgl;
        const current = absensi[tgl] || "-";
        let next = brush;
        if (brush === "CYCLE") {
          const idx = CYCLE_ORDER.indexOf(current);
          next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
        } else if (current === brush) {
          next = "-";
        }
        saveCell(tgl, next);
      });
    });

    document.getElementById("bulk-workdays")?.addEventListener("click", () => runBulk("fill_workdays"));
    document.getElementById("bulk-fridays")?.addEventListener("click", () => runBulk("fill_fridays"));
    document.getElementById("bulk-clear")?.addEventListener("click", () => runBulk("clear"));
    document.getElementById("btn-bayar-gaji")?.addEventListener("click", openBayarModal);
    document.getElementById("btn-potongan-gaji")?.addEventListener("click", openPotonganModal);
    document.getElementById("btn-set-tarif")?.addEventListener("click", openTarifModal);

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
          await loadPeriodData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    root.querySelectorAll("[data-del-pay]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const pid = btn.getAttribute("data-del-pay");
        const ok = await confirmDialog({
          title: "Hapus Catatan Pembayaran?",
          message: "Nominal ini akan dikembalikan ke sisa tanggungan gaji.",
          confirmText: "Ya, Hapus",
          danger: true,
        });
        if (!ok) return;
        try {
          await apiFetch(`/api/bayar/${pid}`, { method: "DELETE" });
          showToast("Catatan pembayaran dihapus.", "success");
          await loadPeriodData();
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  };

  await loadEmployees();
  await loadPeriodData();

  return () => window.removeEventListener("keydown", handleKeyShortcut);
}
