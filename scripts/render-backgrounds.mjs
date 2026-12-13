// Nur nach Änderungen an den Motiven nötig. Benötigt lokal playwright-core und Chromium.
// Vom Projektordner aus mit "node scripts/render-backgrounds.mjs" ausführen.
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  // Nur das Markup und die lokalen Shader laden. DevHub und seine Dienste bleiben aus.
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><canvas></canvas>" });
    return route.fulfill({ path: "public" + path });
  });
  await page.goto("http://localhost/");
  const posters = await page.evaluate(async () => {
    const { createScene, knownWorld } = await import("./launcher-scene.js");
    const html = await (await fetch("./index.html")).text();
    const inputs = new DOMParser().parseFromString(html, "text/html").querySelectorAll('input[name="background"]');
    const canvas = document.querySelector("canvas");
    const scene = createScene(canvas, { calm: true });
    const output = document.createElement("canvas");
    output.width = 640;
    output.height = 360;
    const context = output.getContext("2d");
    context.imageSmoothingQuality = "high";
    scene.energy(.35);
    scene.start();
    return [...inputs].map(({ value }) => {
      if (knownWorld(value) !== value) throw new Error(value);
      scene.world(value);
      if (document.documentElement.classList.contains("no-gl")) throw new Error(value);
      context.drawImage(canvas, 0, 0, output.width, output.height);
      return [value, output.toDataURL("image/webp", .9).split(",")[1]];
    });
  });
  await mkdir("public/backgrounds", { recursive: true });
  for (const [name, data] of posters) {
    await writeFile(`public/backgrounds/${name}.webp`, Buffer.from(data, "base64"));
  }
} finally {
  await browser.close();
}
