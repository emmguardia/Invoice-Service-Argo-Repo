import { chromium } from 'playwright';
import Handlebars from 'handlebars';
import { readFileSync } from 'fs';
import { join } from 'path';

const TEMPLATES_DIR = process.env.TEMPLATES_DIR || '/app/templates';

const templateCache = new Map();

export function getTemplate(name) {
  let tpl = templateCache.get(name);
  if (!tpl) {
    const path = join(TEMPLATES_DIR, `${name}.html`);
    tpl = Handlebars.compile(readFileSync(path, 'utf8'), { strict: true });
    templateCache.set(name, tpl);
  }
  return tpl;
}

let browserPromise = null;

function launchBrowser() {
  return chromium.launch({
    headless: true,
    args: ['--disable-dev-shm-usage'],
  });
}

async function getBrowser() {
  if (!browserPromise) browserPromise = launchBrowser();
  try {
    const b = await browserPromise;
    if (b.isConnected()) return b;
  } catch {
    // relaunch
  }
  browserPromise = launchBrowser();
  return browserPromise;
}

export async function renderPdf(html) {
  const browser = await getBrowser();
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: '1.5cm', right: '1.5cm', bottom: '1.5cm', left: '1.5cm' },
    });
  } finally {
    await context.close();
  }
}

// Côté le plus long d'une photo dans le PDF, en pixels (≈ 300 dpi sur la fiche).
const PHOTO_MAX_PX = 400;

/**
 * PDF d'un document HTML fourni par l'appelant. Le document n'est pas de
 * confiance : ni script, ni réseau, seules les images data: s'affichent.
 * Marges et format viennent de sa règle @page.
 */
export async function renderDocumentPdf(html) {
  const browser = await getBrowser();
  const context = await browser.newContext({ javaScriptEnabled: false, offline: true });
  try {
    await context.route('**/*', (route) => route.abort());
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    // Les photos de la boutique pèsent jusqu'à 3 Mo : réduites ici, sinon le PDF
    // dépasse la taille acceptée en pièce jointe.
    await page.evaluate(async (max) => {
      for (const img of document.querySelectorAll('img.photo')) {
        const scale = max / Math.max(img.naturalWidth, img.naturalHeight);
        if (!img.naturalWidth || scale >= 1) continue;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        img.src = canvas.toDataURL('image/jpeg', 0.85);
        await img.decode();
      }
    }, PHOTO_MAX_PX);
    return await page.pdf({ preferCSSPageSize: true, printBackground: true });
  } finally {
    await context.close();
  }
}

export async function shutdownPdf() {
  if (browserPromise) {
    try {
      const b = await browserPromise;
      await b.close();
    } catch {
      // ignore
    } finally {
      browserPromise = null;
    }
  }
}

export async function isPdfReady() {
  try {
    const b = await getBrowser();
    return b.isConnected();
  } catch {
    return false;
  }
}
