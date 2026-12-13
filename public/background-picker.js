// Welt und Bewegung bleiben im Browser. Das System kann Animationen jederzeit ausschalten.
import { createScene, knownWorld } from "./launcher-scene.js";

const KEY = "devhub_background";
const STILL = "devhub_background_still";

function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function setupBackground(canvas, reducedMotion) {
  const dialog = document.querySelector("#background-dialog");
  const trigger = document.querySelector("#background-open");
  const choices = [...dialog.querySelectorAll('input[name="background"]')];
  const motion = dialog.querySelector("#background-motion");
  const hint = dialog.querySelector("#background-motion-hint");
  const root = document.documentElement;
  const poster = (name) => `url("/backgrounds/${name}.webp")`;
  let still = read(STILL) === "1";
  const world = knownWorld(read(KEY));
  const scene = createScene(canvas, { world, calm: reducedMotion.matches || still });
  if (!scene) {
    root.classList.add("no-gl");
    canvas.classList.add("resting");
  }

  // Kleine Standbilder aus denselben Shadern. Beim Öffnen muss die Grafikkarte
  // keine weiteren Welten kompilieren und zum Auslesen der Pixel anhalten.
  for (const input of choices) {
    input.nextElementSibling.querySelector(".background-preview").style.backgroundImage = poster(input.value);
  }

  function apply(value) {
    const name = knownWorld(value);
    for (const input of choices) input.checked = input.value === name;
    root.dataset.background = name;
    document.querySelector(".hub-sky").style.backgroundImage = poster(name);
    scene?.world(name);
  }

  function updateMotion() {
    motion.disabled = !scene || reducedMotion.matches;
    motion.checked = !motion.disabled && !still;
    hint.textContent = !scene ? "Ohne WebGL 2 bleibt der Hintergrund ein Standbild."
      : reducedMotion.matches ? "Dein System hat die Bewegung reduziert."
      : still ? "Das Standbild spart auch beim Arbeiten Akku."
      : "Pausiert automatisch nach 20 Sekunden ohne Eingabe.";
    scene?.setCalm(!motion.checked);
  }

  apply(world);
  updateMotion();
  reducedMotion.addEventListener("change", updateMotion);
  trigger.addEventListener("click", () => {
    dialog.showModal();
    dialog.querySelector('input[name="background"]:checked')?.focus();
  });
  dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("change", (event) => {
    const input = event.target;
    if (input === motion) {
      still = !input.checked;
      updateMotion();
    } else if (choices.includes(input)) {
      apply(input.value);
    } else return;
    try {
      if (input === motion) localStorage.setItem(STILL, still ? "1" : "0");
      else localStorage.setItem(KEY, input.value);
    } catch { /* privater Modus: die Wahl gilt nur für diese Sitzung */ }
  });
  addEventListener("storage", (event) => {
    if (event.storageArea !== localStorage) return;
    if (event.key === STILL || event.key === null) {
      still = read(STILL) === "1";
      updateMotion();
    }
    if (event.key === KEY || event.key === null) apply(read(KEY));
  });
  return scene;
}
