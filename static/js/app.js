// Main SPA Router, Auth State, Theme Toggle & Responsive Shell

import { apiFetch, escapeHtml, icons, showToast } from "./api.js";
import { renderLogin } from "./pages/login.js";
import { renderDashboard } from "./pages/dashboard.js";
import { renderAbsen } from "./pages/absen.js";
import { renderKaryawan } from "./pages/karyawan.js";
import { renderRekap } from "./pages/rekap.js";
import { renderUsers } from "./pages/users.js";
import { renderBackup } from "./pages/backup.js";
import { renderUpdate } from "./pages/update.js";

const state = {
  user: null,
  serverInfo: null,
  updateNotif: null,
  updateChecked: false,
  collapsed: localStorage.getItem("absen_sidebar_collapsed") === "1",
  theme: localStorage.getItem("absen_theme") || "light",
  cleanupPage: null,
};

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem("absen_theme", theme);
}

applyTheme(state.theme);

const ROUTES = {
  "/dashboard": { title: "Dashboard", icon: icons.home, adminOnly: false, render: renderDashboard },
  "/absen": { title: "Input Absen", icon: icons.calendar, adminOnly: false, render: renderAbsen },
  "/karyawan": { title: "Data Karyawan", icon: icons.users, adminOnly: false, render: renderKaryawan },
  "/rekap": { title: "Rekap & Slip", icon: icons.report, adminOnly: false, render: renderRekap },
  "/users": { title: "Manajemen User", icon: icons.shield, adminOnly: true, render: renderUsers },
  "/backup": { title: "Backup & Restore", icon: icons.database, adminOnly: true, render: renderBackup },
  "/update": { title: "Update Aplikasi", icon: icons.refresh, adminOnly: true, render: renderUpdate },
};

function getRoutePath() {
  const hash = window.location.hash || "#/dashboard";
  const path = hash.replace(/^#/, "").split("?")[0] || "/dashboard";
  return path === "/" ? "/dashboard" : path;
}

async function loadSession() {
  try {
    const res = await apiFetch("/api/auth/me");
    state.user = res.user;
    try {
      state.serverInfo = await apiFetch("/api/server-info");
    } catch {
      state.serverInfo = null;
    }
  } catch {
    state.user = null;
  }
}

async function handleLogout() {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch {
    // ignore
  }
  state.user = null;
  state.updateNotif = null;
  state.updateChecked = false;
  window.location.hash = "#/login";
}

function syncUpdateNotifDom() {
  const isAdmin = state.user && String(state.user.role).toLowerCase() === "admin";
  const hasUpd = Boolean(isAdmin && state.updateNotif?.has_update);
  const label = state.updateNotif?.update_label || "Baru";

  const slot = document.getElementById("navbar-update-slot");
  if (slot) {
    slot.innerHTML = hasUpd
      ? `<a href="#/update" class="update-notif-pill" id="navbar-update-pill" title="Tersedia update baru: ${escapeHtml(label)}">
           <span class="pulse-dot"></span>
           <span>Update</span>
           <span class="user-name-text" style="font-weight:700">(${escapeHtml(label)})</span>
         </a>`
      : "";
  }

  const sideDot = document.getElementById("sidebar-update-dot");
  if (sideDot) sideDot.style.display = hasUpd ? "inline-block" : "none";

  const mobDot = document.getElementById("mobile-more-dot");
  if (mobDot) mobDot.style.display = hasUpd ? "inline-block" : "none";
}

function checkUpdateBadgeInBackground() {
  const isAdmin = state.user && String(state.user.role).toLowerCase() === "admin";
  if (!isAdmin || state.updateChecked) return;
  state.updateChecked = true;
  apiFetch("/api/update/check?channel=release")
    .then((res) => {
      state.updateNotif = {
        has_update: Boolean(res.has_update),
        update_label: res.update_label || "",
      };
      syncUpdateNotifDom();
    })
    .catch(() => {
      // silent background check
    });
}

function openMobileMenuDrawer(isAdmin) {
  const backdrop = document.createElement("div");
  backdrop.className = "mobile-drawer-backdrop";
  const lanUrl = state.serverInfo?.lan_url || window.location.origin;
  const androidBridge = typeof window !== "undefined" && window.AbsenAndroid ? window.AbsenAndroid : null;
  const apkVer = androidBridge && typeof androidBridge.getAppVersion === "function"
    ? String(androidBridge.getAppVersion() || "").trim()
    : "";

  backdrop.innerHTML = `
    <div class="mobile-drawer">
      <div class="row" style="justify-content:space-between;margin-bottom:6px">
        <div>
          <strong>${escapeHtml(state.user.nama)}</strong>
          <span class="role-badge ${state.user.role === "admin" ? "" : "user"}" style="margin-left:6px">${escapeHtml(state.user.role)}</span>
        </div>
        <button class="icon-btn" id="drawer-close">${icons.close}</button>
      </div>
      <div class="card card-pad" style="padding:10px 12px;background:var(--surface-2)">
        <div class="field-label" style="margin-bottom:4px">Alamat Akses HP / LAN</div>
        <div class="row" style="justify-content:space-between">
          <code style="font-size:12px">${escapeHtml(lanUrl)}</code>
          <button class="btn btn-ghost btn-sm" id="drawer-copy-lan">${icons.copy} Salin</button>
        </div>
      </div>
      ${isAdmin ? `
        <a href="#/users" class="btn btn-ghost" style="justify-content:flex-start">${icons.shield} Manajemen User</a>
        <a href="#/backup" class="btn btn-ghost" style="justify-content:flex-start">${icons.database} Backup &amp; Restore</a>
        <a href="#/update" class="btn btn-ghost" style="justify-content:flex-start">
          ${icons.refresh} Update Aplikasi
          ${state.updateNotif?.has_update ? `<span class="badge badge-orange" style="margin-left:auto">Baru</span>` : ""}
        </a>
      ` : ""}
      ${androidBridge ? `
        <button class="btn btn-ghost" id="drawer-apk-server" style="justify-content:flex-start">
          ${icons.settings} Ganti Alamat Server
        </button>
        <button class="btn btn-ghost" id="drawer-apk-update" style="justify-content:flex-start">
          ${icons.smartphone} Cek Update APK ${apkVer ? `<span class="badge badge-muted" style="margin-left:auto">v${escapeHtml(apkVer)}</span>` : ""}
        </button>
      ` : `
        <button class="btn btn-ghost" id="drawer-download-apk" style="justify-content:flex-start">
          ${icons.smartphone} Unduh Aplikasi Android (APK)
        </button>
      `}
      <button class="btn btn-ghost" id="drawer-theme" style="justify-content:flex-start">
        ${state.theme === "dark" ? icons.sun : icons.moon} Ganti ke Tema ${state.theme === "dark" ? "Terang" : "Gelap"}
      </button>
      <button class="btn btn-danger" id="drawer-logout" style="justify-content:flex-start">${icons.logout} Keluar Aplikasi</button>
    </div>
  `;
  document.body.appendChild(backdrop);

  const close = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  backdrop.querySelector("#drawer-close")?.addEventListener("click", close);
  backdrop.querySelectorAll("a").forEach((a) => a.addEventListener("click", close));
  backdrop.querySelector("#drawer-copy-lan")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(lanUrl);
      showToast("URL LAN disalin ke clipboard.", "success");
    } catch {
      showToast(lanUrl, "info");
    }
  });
  backdrop.querySelector("#drawer-apk-server")?.addEventListener("click", () => {
    close();
    if (androidBridge && typeof androidBridge.openServerSettings === "function") {
      androidBridge.openServerSettings();
    }
  });
  backdrop.querySelector("#drawer-apk-update")?.addEventListener("click", () => {
    close();
    if (androidBridge && typeof androidBridge.checkApkUpdate === "function") {
      androidBridge.checkApkUpdate();
    }
  });
  backdrop.querySelector("#drawer-download-apk")?.addEventListener("click", async () => {
    close();
    await triggerApkDownload();
  });
  backdrop.querySelector("#drawer-theme")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
    close();
    renderApp();
  });
  backdrop.querySelector("#drawer-logout")?.addEventListener("click", () => {
    close();
    handleLogout();
  });
}

async function triggerApkDownload() {
  try {
    const info = await apiFetch("/api/apk/latest");
    if (info && info.available) {
      showToast(`Mengunduh AbsenApp APK v${info.latest_version}...`, "success");
      window.location.href = "/api/apk/download";
    } else {
      showToast("File APK belum tersedia di server maupun GitHub Releases.", "warning");
    }
  } catch (err) {
    showToast(err.message || "Gagal memeriksa file APK.", "error");
  }
}

function renderShell(routePath, routeDef) {
  const isAdmin = String(state.user.role).toLowerCase() === "admin";
  const lanUrl = state.serverInfo?.lan_url || window.location.origin;

  const navItems = Object.entries(ROUTES).filter(([, r]) => !r.adminOnly || isAdmin);
  const appEl = document.getElementById("app");
  appEl.innerHTML = `
    <div class="shell ${state.collapsed ? "collapsed" : ""}" id="app-shell">
      <aside class="sidebar">
        <div>
          <div class="sidebar-head">
            <div class="brand">
              <span class="brand-mark">${icons.check}</span>
              <div class="brand-text">
                <span class="brand-title">ABSENAPP</span>
                <span class="brand-sub">Portable SQLite</span>
              </div>
            </div>
            <button class="collapse-btn" id="btn-collapse" title="Kecilkan / Lebarkan Menu">
              ${state.collapsed ? icons.chevronRight : icons.chevronLeft}
            </button>
          </div>
          <nav class="sidebar-nav">
            ${navItems.map(([path, r]) => `
              <a href="#${path}" class="nav-item ${routePath === path ? "active" : ""}" title="${escapeHtml(r.title)}">
                ${r.icon}
                <span class="nav-label">${escapeHtml(r.title)}</span>
                ${path === "/update" ? `<span class="nav-dot" id="sidebar-update-dot" style="margin-left:auto;display:${isAdmin && state.updateNotif?.has_update ? "inline-block" : "none"}"></span>` : ""}
              </a>
            `).join("")}
          </nav>
        </div>
        <div class="sidebar-footer">
          <div class="sidebar-footer-card">
            <div>Buka dari HP (Wi-Fi sama):</div>
            <div class="lan-chip" id="copy-lan-btn" title="Klik untuk salin URL">
              <span>${escapeHtml(lanUrl.replace(/^https?:\/\//, ""))}</span>
              ${icons.copy}
            </div>
            <button type="button" class="btn btn-ghost btn-sm" id="sidebar-download-apk" style="width:100%;margin-top:8px;justify-content:center">
              ${icons.smartphone} Unduh APK Android
            </button>
          </div>
        </div>
      </aside>

      <div class="main-wrap">
        <header class="topbar">
          <div class="topbar-left">
            <div class="mobile-brand">
              <span class="brand-mark" style="width:28px;height:28px;border-radius:8px">${icons.check}</span>
              <span>AbsenApp</span>
            </div>
            <div class="page-crumb">
              <span class="status-dot"></span>
              <span>${escapeHtml(routeDef.title)}</span>
            </div>
          </div>
          <div class="topbar-right">
            <span id="navbar-update-slot"></span>
            <a href="#/absen" class="btn btn-ghost btn-sm" title="Input Absen Cepat">
              ${icons.calendar} <span class="user-name-text">Absen</span>
            </a>
            <button class="icon-btn" id="btn-theme" title="Ganti Tema Terang/Gelap">
              ${state.theme === "dark" ? icons.sun : icons.moon}
            </button>
            <div class="user-pill">
              <span class="user-name-text" style="font-weight:700">${escapeHtml(state.user.nama)}</span>
              <span class="role-badge ${isAdmin ? "" : "user"}">${escapeHtml(state.user.role)}</span>
            </div>
            <button class="icon-btn" id="btn-logout" title="Keluar Aplikasi">${icons.logout}</button>
          </div>
        </header>

        <main class="content" id="page-content"></main>
      </div>

      <nav class="bottom-nav" aria-label="Navigasi Mobile">
        <a href="#/dashboard" class="bnav-item ${routePath === "/dashboard" ? "active" : ""}">${icons.home}<span>Home</span></a>
        <a href="#/absen" class="bnav-item ${routePath === "/absen" ? "active" : ""}">${icons.calendar}<span>Absen</span></a>
        <a href="#/karyawan" class="bnav-item ${routePath === "/karyawan" ? "active" : ""}">${icons.users}<span>Karyawan</span></a>
        <a href="#/rekap" class="bnav-item ${routePath === "/rekap" ? "active" : ""}">${icons.report}<span>Rekap</span></a>
        <button type="button" class="bnav-item ${routePath === "/users" || routePath === "/backup" || routePath === "/update" ? "active" : ""}" id="btn-mobile-more" style="position:relative">
          ${icons.menu}<span>Menu</span>
          <span class="nav-dot" id="mobile-more-dot" style="position:absolute;top:8px;right:18px;display:${isAdmin && state.updateNotif?.has_update ? "inline-block" : "none"}"></span>
        </button>
      </nav>
    </div>
  `;

  document.getElementById("btn-collapse")?.addEventListener("click", () => {
    state.collapsed = !state.collapsed;
    localStorage.setItem("absen_sidebar_collapsed", state.collapsed ? "1" : "0");
    renderShell(routePath, routeDef);
    renderRouteIntoContent(routeDef);
  });

  document.getElementById("btn-theme")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
    renderApp();
  });

  document.getElementById("btn-logout")?.addEventListener("click", handleLogout);
  document.getElementById("btn-mobile-more")?.addEventListener("click", () => openMobileMenuDrawer(isAdmin));

  document.getElementById("copy-lan-btn")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(lanUrl);
      showToast(`Disalin: ${lanUrl}`, "success");
    } catch {
      showToast(lanUrl, "info");
    }
  });

  document.getElementById("sidebar-download-apk")?.addEventListener("click", triggerApkDownload);
}

async function renderRouteIntoContent(routeDef) {
  if (typeof state.cleanupPage === "function") {
    state.cleanupPage();
    state.cleanupPage = null;
  }
  const container = document.getElementById("page-content");
  if (!container) return;
  container.innerHTML = `<div class="boot-screen" style="min-height:240px"><div class="spinner"></div><p>Memuat data...</p></div>`;
  const cleanup = await routeDef.render(container, { user: state.user, serverInfo: state.serverInfo });
  if (typeof cleanup === "function") {
    state.cleanupPage = cleanup;
  }
}

async function renderApp() {
  if (typeof state.cleanupPage === "function") {
    state.cleanupPage();
    state.cleanupPage = null;
  }

  const routePath = getRoutePath();
  if (!state.user) {
    await loadSession();
  }

  if (!state.user) {
    if (routePath !== "/login") {
      window.location.hash = "#/login";
      return;
    }
    const appEl = document.getElementById("app");
    await renderLogin(appEl, async (loggedUser) => {
      state.user = loggedUser;
      try {
        state.serverInfo = await apiFetch("/api/server-info");
      } catch {
        state.serverInfo = null;
      }
      window.location.hash = "#/dashboard";
    });
    return;
  }

  if (routePath === "/login") {
    window.location.hash = "#/dashboard";
    return;
  }

  let targetPath = ROUTES[routePath] ? routePath : "/dashboard";
  const isAdmin = String(state.user.role).toLowerCase() === "admin";
  if (ROUTES[targetPath].adminOnly && !isAdmin) {
    showToast("Halaman ini khusus Admin.", "warning");
    targetPath = "/dashboard";
  }

  const routeDef = ROUTES[targetPath];
  renderShell(targetPath, routeDef);
  syncUpdateNotifDom();
  checkUpdateBadgeInBackground();
  await renderRouteIntoContent(routeDef);
}

window.addEventListener("hashchange", renderApp);
window.addEventListener("absen:update-status", (ev) => {
  const detail = ev?.detail || {};
  state.updateNotif = {
    has_update: Boolean(detail.has_update),
    update_label: detail.update_label || "",
  };
  syncUpdateNotifDom();
});
window.addEventListener("absen:unauthorized", () => {
  state.user = null;
  state.updateNotif = null;
  state.updateChecked = false;
  window.location.hash = "#/login";
});

renderApp();
