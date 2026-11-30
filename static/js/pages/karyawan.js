// Data Karyawan CRUD Page (Responsive Table + Mobile Cards)

import { apiFetch, closeModal, confirmDialog, escapeHtml, icons, openModal, showToast } from "../api.js";

export async function renderKaryawan(root) {
  let list = [];
  let filterStatus = "all";
  let search = "";

  const loadList = async () => {
    try {
      const res = await apiFetch("/api/karyawan");
      list = res.data || [];
      draw();
    } catch (err) {
      showToast(err.message || "Gagal memuat data karyawan.", "error");
    }
  };

  const openEditModal = (item) => {
    openModal({
      title: "Edit Data Karyawan",
      bodyHtml: `
        <form id="emp-edit-form" class="stack">
          <div class="field">
            <label class="field-label">Nama Karyawan</label>
            <input type="text" class="input" id="edit-emp-nama" value="${escapeHtml(item.nama)}" required />
          </div>
          <div class="field">
            <label class="field-label">Status Kepegawaian</label>
            <select class="select" id="edit-emp-aktif">
              <option value="1" ${Number(item.aktif) === 1 ? "selected" : ""}>Aktif</option>
              <option value="0" ${Number(item.aktif) === 0 ? "selected" : ""}>Nonaktif</option>
            </select>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-ghost" id="edit-cancel">Batal</button>
        <button type="submit" form="emp-edit-form" class="btn btn-primary">Simpan Perubahan</button>
      `,
      onMount: () => {
        const inp = document.getElementById("edit-emp-nama");
        inp?.focus();
        inp?.addEventListener("input", () => {
          inp.value = inp.value.toUpperCase();
        });
        document.getElementById("edit-cancel")?.addEventListener("click", closeModal);
        document.getElementById("emp-edit-form")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const nama = document.getElementById("edit-emp-nama").value.trim().toUpperCase();
          const aktif = Number(document.getElementById("edit-emp-aktif").value);
          if (!nama) return;
          try {
            await apiFetch(`/api/karyawan/${item.id}`, {
              method: "PUT",
              body: JSON.stringify({ nama, aktif }),
            });
            closeModal();
            showToast("Data karyawan diperbarui.", "success");
            loadList();
          } catch (err) {
            showToast(err.message, "error");
          }
        });
      },
    });
  };

  const handleDelete = async (item) => {
    const ok = await confirmDialog({
      title: "Hapus Karyawan?",
      message: `Data "${item.nama}" akan dihapus permanen. Jika sudah ada riwayat absensi/gaji, sistem akan menolak penghapusan demi keamanan data.`,
      confirmText: "Ya, Hapus",
      danger: true,
    });
    if (!ok) return;
    try {
      const res = await apiFetch(`/api/karyawan/${item.id}`, { method: "DELETE" });
      showToast(res.message, "success");
      loadList();
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const draw = () => {
    const filtered = list.filter((k) => {
      if (filterStatus === "active" && Number(k.aktif) !== 1) return false;
      if (filterStatus === "inactive" && Number(k.aktif) !== 0) return false;
      if (search && !k.nama.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${icons.users} Data Karyawan</h1>
          <p class="page-subtitle">Total ${list.length} pegawai terdaftar (${list.filter((k) => Number(k.aktif) === 1).length} aktif)</p>
        </div>
      </div>

      <div class="card card-pad" style="margin-bottom:16px">
        <form id="emp-add-form" class="row">
          <div style="flex:1;min-width:220px">
            <input type="text" class="input" id="add-emp-nama" placeholder="Masukkan nama karyawan baru..." required />
          </div>
          <button type="submit" class="btn btn-primary">${icons.plus} Tambah Karyawan</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header" style="flex-wrap:wrap">
          <div class="row" style="flex:1;min-width:220px">
            <input type="search" class="input" id="emp-search" value="${escapeHtml(search)}" placeholder="Cari nama karyawan..." style="max-width:280px;min-height:36px" />
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm ${filterStatus === "all" ? "btn-primary" : "btn-ghost"}" data-filter="all">Semua</button>
            <button type="button" class="btn btn-sm ${filterStatus === "active" ? "btn-primary" : "btn-ghost"}" data-filter="active">Aktif</button>
            <button type="button" class="btn btn-sm ${filterStatus === "inactive" ? "btn-primary" : "btn-ghost"}" data-filter="inactive">Nonaktif</button>
          </div>
        </div>

        <div class="table-wrap desktop-table">
          <table class="data-table">
            <thead>
              <tr>
                <th>Nama Karyawan</th>
                <th>Status</th>
                <th style="text-align:right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${filtered.length ? filtered.map((item) => `
                <tr>
                  <td style="font-weight:700">${escapeHtml(item.nama)}</td>
                  <td>
                    <span class="badge ${Number(item.aktif) === 1 ? "badge-emerald" : "badge-muted"}">
                      ${Number(item.aktif) === 1 ? "Aktif" : "Nonaktif"}
                    </span>
                  </td>
                  <td style="text-align:right">
                    <div class="row" style="justify-content:flex-end;gap:6px">
                      <button type="button" class="btn btn-ghost btn-sm" data-edit="${item.id}">${icons.edit} Edit</button>
                      <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-del="${item.id}">${icons.trash}</button>
                    </div>
                  </td>
                </tr>
              `).join("") : `<tr><td colspan="3" style="text-align:center;color:var(--text-muted);padding:26px">Tidak ada data karyawan.</td></tr>`}
            </tbody>
          </table>
        </div>

        <div class="card-pad mobile-cards">
          ${filtered.length ? filtered.map((item) => `
            <div class="mobile-card-item">
              <div class="row" style="justify-content:space-between">
                <strong>${escapeHtml(item.nama)}</strong>
                <span class="badge ${Number(item.aktif) === 1 ? "badge-emerald" : "badge-muted"}">
                  ${Number(item.aktif) === 1 ? "Aktif" : "Nonaktif"}
                </span>
              </div>
              <div class="row" style="justify-content:flex-end">
                <button type="button" class="btn btn-ghost btn-sm" data-edit="${item.id}">${icons.edit} Edit</button>
                <button type="button" class="btn btn-ghost btn-sm" style="color:var(--rose)" data-del="${item.id}">${icons.trash} Hapus</button>
              </div>
            </div>
          `).join("") : `<p style="text-align:center;color:var(--text-muted)">Tidak ada data karyawan.</p>`}
        </div>
      </div>
    `;

    const addInput = document.getElementById("add-emp-nama");
    addInput?.addEventListener("input", () => {
      addInput.value = addInput.value.toUpperCase();
    });

    document.getElementById("emp-add-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const nama = addInput.value.trim().toUpperCase();
      if (!nama) return;
      try {
        const res = await apiFetch("/api/karyawan", {
          method: "POST",
          body: JSON.stringify({ nama }),
        });
        showToast(res.message, "success");
        loadList();
      } catch (err) {
        showToast(err.message, "error");
      }
    });

    document.getElementById("emp-search")?.addEventListener("input", (e) => {
      search = e.target.value;
      draw();
      const el = document.getElementById("emp-search");
      if (el) {
        el.focus();
        el.setSelectionRange(search.length, search.length);
      }
    });

    root.querySelectorAll("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        filterStatus = btn.getAttribute("data-filter");
        draw();
      });
    });

    root.querySelectorAll("[data-edit]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.getAttribute("data-edit"));
        const item = list.find((k) => Number(k.id) === id);
        if (item) openEditModal(item);
      });
    });

    root.querySelectorAll("[data-del]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = Number(btn.getAttribute("data-del"));
        const item = list.find((k) => Number(k.id) === id);
        if (item) handleDelete(item);
      });
    });
  };

  await loadList();
}
