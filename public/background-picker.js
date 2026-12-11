// Auswahl des Hintergrunds: welche Welt der Himmel zeigt (launcher-scene.js). Die Wahl bleibt im Browser.
// Die Vorschauen rechnet dieselbe Szene als Standbild; ohne WebGL2 zeigen sie gemalte Verläufe aus sky.css.
const KEY = "devhub_background";
const WORLDS = ["orbit", "dunes", "sea", "graphite", "bay"];
const known = (value) => WORLDS.includes(value) ? value : "orbit";

export function storedBackground() {
  try { return known(localStorage.getItem(KEY)); } catch { return "orbit"; }
}

export function setupBackgroundPicker({ onChange, preview }) {
  const dialog = document.querySelector("#background-dialog");
  const trigger = document.querySelector("#background-open");
  const choices = [...dialog.querySelectorAll('input[name="background"]')];
  let painted = false;

  function apply(value) {
    const name = known(value);
    for (const input of choices) input.checked = input.value === name;
    if (document.documentElement.dataset.background === name) return;
    document.documentElement.dataset.background = name;
    onChange(name);
  }

  // Die Vorschauen entstehen beim ersten Öffnen, eine je Bild, damit der Dialog sofort da ist.
  function paintPreviews() {
    if (painted || !preview) return;
    painted = true;
    const frames = [...dialog.querySelectorAll(".background-preview")];
    const next = (index) => {
      const frame = frames[index];
      if (!frame) return;
      const { width, height } = frame.getBoundingClientRect();
      try {
        const image = width && height ? preview(frame.dataset.world, width, height) : null;
        if (image) { frame.replaceChildren(image); frame.classList.add("rendered"); }
      } catch (error) {
        console.warn("Hintergrund: Vorschau nicht verfügbar.", error);
      }
      requestAnimationFrame(() => next(index + 1));
    };
    requestAnimationFrame(() => next(0));
  }

  apply(storedBackground());
  trigger.addEventListener("click", () => {
    dialog.showModal();
    dialog.querySelector(":checked")?.focus({ preventScroll: true });
    paintPreviews();
  });
  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  // Pfeiltasten wechseln die Welt sofort; hinter dem Dialog geht ihr Licht auf.
  dialog.addEventListener("change", (event) => {
    if (!choices.includes(event.target)) return;
    apply(event.target.value);
    try { localStorage.setItem(KEY, event.target.value); } catch { /* privater Modus: die Wahl gilt nur für diese Sitzung */ }
  });
  // Andere Tabs ziehen mit.
  addEventListener("storage", (event) => {
    if (event.storageArea === localStorage && (event.key === KEY || event.key === null)) apply(event.newValue);
  });
}
