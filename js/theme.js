// SPDX-License-Identifier: GPL-3.0-or-later
// Light or dark. Runs before the page draws, so it never flashes the wrong one.
// Follows the device until someone picks. The pick stays in this browser only.
(() => {
  const root = document.documentElement;
  const device = window.matchMedia('(prefers-color-scheme: dark)');
  let picked = null;
  try { picked = localStorage.getItem('theme'); } catch { /* storage blocked: follow the device */ }
  if (picked !== 'light' && picked !== 'dark') picked = null;

  let button = null;
  function apply() {
    root.dataset.theme = picked ?? (device.matches ? 'dark' : 'light');
    if (button) button.textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode';
  }
  apply();
  device.addEventListener('change', apply);
  document.addEventListener('DOMContentLoaded', () => {
    button = document.getElementById('theme');
    button.hidden = false;
    button.addEventListener('click', () => {
      picked = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('theme', picked); } catch { /* lasts until the page closes */ }
      apply();
    });
    apply();
  });
})();
