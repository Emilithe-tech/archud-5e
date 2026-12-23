/**
 * The Study reveal order's own window, opened from Game settings. A fact moves three ways: type its number, drag its row,
 * or use its arrows. Reset to default, Cancel, Save: nothing is kept until Save.
 */

import { DEFAULT_RECALL_ORDER, MODULE_ID } from "./constants.mjs";
import { recallOrder } from "./target-intel.mjs";

export const ORDER_TEMPLATE = `modules/${MODULE_ID}/templates/settings/order.hbs`;
const L = key => globalThis.game?.i18n?.localize?.(key) ?? key;
const F = (key, data) => globalThis.game?.i18n?.format?.(key, data) ?? key;
const S = key => L(`ARCHUD.Settings.${key}`);

/** A fact moved to a place in the order (0 first); the rest keep their order around it. */
export function moveFact(order, fact, to) {
  if (!order.includes(fact)) return [...order];
  const rest = order.filter(id => id !== fact);
  const at = Math.max(0, Math.min(rest.length, Math.trunc(Number(to)) || 0));
  return [...rest.slice(0, at), fact, ...rest.slice(at)];
}
/** A number typed in a fact's box: where it goes (1 first), or null when it can't be read. */
export function typedPlace(text, count) {
  const n = Number.parseInt(String(text ?? "").trim(), 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(count, n)) - 1 : null;
}

/** What the window shows. */
export function orderContext(order) {
  return {
    rows: order.map((fact, i) => ({ fact, n: i + 1, label: S(`FactName.${fact}`), position: F("ARCHUD.Settings.Order.Position", { fact: S(`FactName.${fact}`) }), first: i === 0, last: i === order.length - 1 })),
    up: S("Order.Up"), down: S("Order.Down"), reset: S("Order.Default"), cancel: S("Order.Cancel"), save: S("Order.Save")
  };
}

let OrderClass = null;
let instance = null;
function orderClass() {
  if (OrderClass) return OrderClass;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
  OrderClass = class ArcOrder extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "archud-order", tag: "section", classes: ["archud-order"],
      window: { title: "ARCHUD.Settings.Order.Title", icon: "fa-solid fa-arrow-down-1-9", resizable: false },
      position: { width: 380, height: "auto" },
      actions: {
        orderMove(event, target) {
          const at = this.order.indexOf(target.dataset.fact) + Number(target.dataset.step);
          this.order = moveFact(this.order, target.dataset.fact, at);
          return this.render();
        },
        orderDefault() { this.order = recallOrder(DEFAULT_RECALL_ORDER); return this.render(); },
        orderCancel() { return this.close(); },
        async orderSave() {
          await game.settings.set(MODULE_ID, "recallOrder", this.order.join(", "));
          return this.close();
        }
      }
    };
    static PARTS = { main: { template: ORDER_TEMPLATE } };
    order = recallOrder();
    #dragged = null;

    async _prepareContext() { return orderContext(this.order); }

    _onFirstRender(context, options) {
      super._onFirstRender?.(context, options);
      const root = this.element;
      // a number typed: the fact moves there on Enter or on leaving the box
      root.addEventListener("change", event => {
        const box = event.target.closest?.(".aor-n");
        if (!box) return;
        const at = typedPlace(box.value, this.order.length);
        if (at !== null) this.order = moveFact(this.order, box.dataset.fact, at);
        this.render();
      });
      root.addEventListener("keydown", event => {
        if (event.key === "Enter" && event.target.closest?.(".aor-n")) { event.preventDefault(); event.target.blur(); }
      });
      root.addEventListener("focusin", event => event.target.closest?.(".aor-n")?.closest("li")?.classList.add("typing"));
      root.addEventListener("focusout", event => event.target.closest?.(".aor-n")?.closest("li")?.classList.remove("typing"));
      // a row dragged onto another takes its place
      root.addEventListener("dragstart", event => {
        const row = event.target.closest?.("li[data-fact]");
        if (!row || event.target.closest?.(".aor-n, button")) return;
        this.#dragged = row.dataset.fact;
        row.classList.add("drag");
        event.dataTransfer?.setData?.("text/plain", this.#dragged);
      });
      root.addEventListener("dragover", event => {
        const row = event.target.closest?.("li[data-fact]");
        if (!row || !this.#dragged) return;
        event.preventDefault();
        root.querySelectorAll("li.over").forEach(li => li !== row && li.classList.remove("over"));
        row.classList.add("over");
      });
      root.addEventListener("drop", event => {
        const row = event.target.closest?.("li[data-fact]");
        if (!row || !this.#dragged) return;
        event.preventDefault();
        this.order = moveFact(this.order, this.#dragged, this.order.indexOf(row.dataset.fact));
        this.#dragged = null;
        this.render();
      });
      root.addEventListener("dragend", () => {
        this.#dragged = null;
        root.querySelectorAll("li.drag, li.over").forEach(li => li.classList.remove("drag", "over"));
      });
    }
  };
  return OrderClass;
}

/** Open the order's window on the saved order, or bring it forward. */
export function openOrder() {
  const Window = orderClass();
  if (instance?.rendered) { instance.bringToFront?.(); return instance; }
  instance = new Window();
  instance.render({ force: true });
  return instance;
}
