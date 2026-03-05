/* EcoBudget — Presupuesto personal (Vanilla JS)
   - Registra ingresos y gastos con categorías
   - Resumen (ingresos, gastos, balance)
   - Búsqueda y filtro por mes
   - Exportación JSON
   - Persistencia en LocalStorage
*/

(() => {
  "use strict";

  /**
   * @typedef {"income"|"expense"} TxType
   * @typedef {{ id:string, type:TxType, category:string, description:string, amount:number, dateISO:string, createdAt:number }} Transaction
   */

  const STORAGE_KEY = "ecobudget.transactions.v1";

  // --- DOM ---
  const txForm = document.querySelector("#txForm");
  const typeEl = document.querySelector("#type");
  const categoryEl = document.querySelector("#category");
  const descriptionEl = document.querySelector("#description");
  const amountEl = document.querySelector("#amount");
  const dateEl = document.querySelector("#date");

  const incomeTotalEl = document.querySelector("#incomeTotal");
  const expenseTotalEl = document.querySelector("#expenseTotal");
  const balanceEl = document.querySelector("#balance");

  const qEl = document.querySelector("#q");
  const monthFilterEl = document.querySelector("#monthFilter");
  const tbody = document.querySelector("#tbody");

  const exportBtn = document.querySelector("#exportBtn");
  const clearBtn = document.querySelector("#clearBtn");

  /** @type {Transaction[]} */
  let txs = load();

  // Fecha por defecto: hoy (local)
  dateEl.value = toISODate(new Date());

  // Inicializar
  rebuildMonthOptions();
  render();

  // --- Events ---
  txForm.addEventListener("submit", (e) => {
    e.preventDefault();

    const type = /** @type {TxType} */ (typeEl.value);
    const category = categoryEl.value;
    const description = descriptionEl.value.trim();
    const amount = Number(amountEl.value);
    const dateISO = dateEl.value;

    if (!description) return;
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (!isValidISODate(dateISO)) return;

    addTx({ type, category, description, amount, dateISO });

    txForm.reset();
    dateEl.value = toISODate(new Date());
    typeEl.value = "expense";
    categoryEl.value = "food";
    descriptionEl.focus();
  });

  qEl.addEventListener("input", render);
  monthFilterEl.addEventListener("change", render);

  tbody.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;

    const id = btn.dataset.id;
    const action = btn.dataset.action;

    if (action === "delete") return removeTx(id);

    if (action === "edit") {
      const tx = txs.find((t) => t.id === id);
      if (!tx) return;

      const nextDesc = prompt("Editar descripción:", tx.description);
      if (nextDesc === null) return;

      const nextAmountRaw = prompt("Editar monto:", String(tx.amount));
      if (nextAmountRaw === null) return;

      const nextAmount = Number(nextAmountRaw);
      if (!Number.isFinite(nextAmount) || nextAmount <= 0) return;

      updateTx(id, { description: nextDesc, amount: nextAmount });
    }
  });

  exportBtn.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(txs, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ecobudget-${toISODate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  clearBtn.addEventListener("click", () => {
    const ok = confirm("¿Borrar todos los movimientos? No se puede deshacer.");
    if (!ok) return;

    txs = [];
    save(txs);
    rebuildMonthOptions();
    render();
  });

  // --- CRUD ---
  function addTx(input) {
    /** @type {Transaction} */
    const tx = {
      id: crypto.randomUUID(),
      type: input.type,
      category: input.category,
      description: input.description.trim(),
      amount: round2(input.amount),
      dateISO: input.dateISO,
      createdAt: Date.now(),
    };

    txs = [tx, ...txs];
    save(txs);
    rebuildMonthOptions();
    render();
  }

  function removeTx(id) {
    txs = txs.filter((t) => t.id !== id);
    save(txs);
    rebuildMonthOptions();
    render();
  }

  function updateTx(id, patch) {
    txs = txs.map((t) => {
      if (t.id !== id) return t;
      return {
        ...t,
        description: (patch.description ?? t.description).trim(),
        amount: round2(patch.amount ?? t.amount),
      };
    });
    save(txs);
    render();
  }

  // --- Render ---
  function render() {
    const q = qEl.value.trim().toLowerCase();
    const month = monthFilterEl.value; // "all" o "YYYY-MM"

    const visible = txs.filter((t) => {
      const matchQ = !q || t.description.toLowerCase().includes(q);
      const matchMonth = month === "all" || t.dateISO.startsWith(month);
      return matchQ && matchMonth;
    });

    const totals = calcTotals(visible);
    incomeTotalEl.textContent = money(totals.income);
    expenseTotalEl.textContent = money(totals.expense);
    balanceEl.textContent = money(totals.balance);

    tbody.innerHTML = "";

    if (visible.length === 0) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="6" style="color:#9aa4c7; padding:14px;">Sin registros (aún).</td>`;
      tbody.appendChild(tr);
      return;
    }

    for (const t of visible) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${escapeHtml(t.dateISO)}</td>
        <td><span class="pill ${t.type}">${t.type === "income" ? "Ingreso" : "Gasto"}</span></td>
        <td>${escapeHtml(labelCategory(t.category))}</td>
        <td>${escapeHtml(t.description)}</td>
        <td class="right">${money(t.amount)}</td>
        <td class="right">
          <button class="icon-btn" data-action="edit" data-id="${t.id}" aria-label="Editar">✏️</button>
          <button class="icon-btn" data-action="delete" data-id="${t.id}" aria-label="Eliminar">🗑️</button>
        </td>
      `;
      tbody.appendChild(tr);
    }
  }

  function rebuildMonthOptions() {
    const current = monthFilterEl.value;

    const months = [...new Set(txs.map((t) => t.dateISO.slice(0, 7)))].sort().reverse();
    monthFilterEl.innerHTML =
      `<option value="all">Todos los meses</option>` +
      months.map((m) => `<option value="${m}">${m}</option>`).join("");

    monthFilterEl.value = months.includes(current) ? current : "all";
  }

  // --- Storage ---
  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const data = JSON.parse(raw);
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  function save(value) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  }

  // --- Helpers ---
  function calcTotals(list) {
    let income = 0;
    let expense = 0;

    for (const t of list) {
      if (t.type === "income") income += t.amount;
      else expense += t.amount;
    }

    income = round2(income);
    expense = round2(expense);

    return { income, expense, balance: round2(income - expense) };
  }

  function money(n) {
    return new Intl.NumberFormat("es-EC", { style: "currency", currency: "USD" }).format(n);
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function isValidISODate(s) {
    return /^\d{4}-\d{2}-\d{2}$/.test(s);
  }

  function toISODate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function labelCategory(c) {
    switch (c) {
      case "food": return "Alimentación";
      case "transport": return "Transporte";
      case "home": return "Hogar";
      case "health": return "Salud";
      case "education": return "Educación";
      default: return "Otros";
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }
})();
