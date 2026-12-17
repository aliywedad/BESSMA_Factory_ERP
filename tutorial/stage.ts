import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Frame, Locator, Page } from '@playwright/test';

/**
 * A 1920×1080 "stage" for tutorial videos: the app runs in a same-origin iframe (desktop or phone size),
 * Arabic captions are drawn beside/below it, and a visible cursor + highlight ring show what is clicked.
 * Recording uses the CDP screencast piped into ffmpeg (sharper text than Playwright's built-in video).
 */
export type Mode = 'desktop' | 'phone';
export const SECRET = '1234';

const FONT = '/node_modules/@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic';
const STAGE_HTML = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>BESSMA</title>
<style>
@font-face{font-family:NSA;src:url(${FONT}-400-normal.woff2) format('woff2');font-weight:400}
@font-face{font-family:NSA;src:url(${FONT}-700-normal.woff2) format('woff2');font-weight:700}
*{box-sizing:border-box}
html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:#0d2f2b;font-family:NSA,'Noto Sans Arabic',Arial,sans-serif;color:#fff}
#screen{position:absolute;direction:ltr;overflow:hidden;background:#F5F7F8}
#screen iframe{border:0;transform-origin:0 0;display:block;background:#F5F7F8}
body.desktop #screen{left:0;top:0;width:1920px;height:912px}
body.desktop #screen iframe{width:1600px;height:760px;transform:scale(1.2)}
body.phone #screen{left:1330px;top:46px;width:449px;height:971px;border-radius:28px;box-shadow:0 0 0 12px #091f1c,0 0 0 14px #2c5b55,0 30px 80px rgba(0,0,0,.5)}
body.phone #screen iframe{width:390px;height:844px;transform:scale(1.15)}
#cap{position:absolute;display:flex;flex-direction:column;justify-content:center;gap:10px}
body.desktop #cap{left:0;right:0;bottom:0;height:168px;padding:0 64px;background:linear-gradient(#0d2f2b,#0a2522);border-top:3px solid #12665E}
body.phone #cap{left:90px;top:0;width:1120px;height:1080px;padding:0 40px}
#chapter{font-size:22px;color:#8fd3c8;font-weight:700;letter-spacing:.2px}
#text{font-weight:700;line-height:1.45;opacity:0;transform:translateY(8px);transition:opacity .35s,transform .35s}
#text.in{opacity:1;transform:none}
body.desktop #text{font-size:38px}
body.phone #text{font-size:54px}
body.phone #chapter{font-size:28px;position:absolute;top:70px}
#step{font-size:20px;color:#9bb8b3}
body.phone #step{font-size:26px;position:absolute;bottom:70px}
#title{position:absolute;inset:0;z-index:20;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;background:radial-gradient(circle at 50% 40%,#17847a,#0d2f2b 70%);text-align:center;transition:opacity .5s}
#title.off{opacity:0;pointer-events:none}
#title h1{font-size:84px;margin:0}
#title p{font-size:40px;margin:0;color:#cfeee8;max-width:1500px;line-height:1.5}
#title small{font-size:26px;color:#8fd3c8}
#hl{position:absolute;z-index:10;pointer-events:none;border:4px solid #f47230;border-radius:12px;box-shadow:0 0 0 6px rgba(244,114,48,.25),0 0 24px rgba(244,114,48,.5);opacity:0;transition:all .35s}
#cursor{position:absolute;z-index:11;pointer-events:none;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:rgba(244,114,48,.18);border:3px solid rgba(23,37,43,.85);box-shadow:0 0 0 2px rgba(255,255,255,.9);left:960px;top:540px;transition:left .5s ease,top .5s ease;opacity:0}
#cursor.tap::after{content:'';position:absolute;inset:-14px;border-radius:50%;border:4px solid #f47230;animation:tap .5s ease-out}
@keyframes tap{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}
</style></head>
<body class="desktop">
<div id="screen"><iframe name="app" src="/"></iframe></div>
<div id="cap"><div id="chapter"></div><div id="text"></div><div id="step"></div></div>
<div id="hl"></div><div id="cursor"></div>
<div id="title" class="off"><small></small><h1></h1><p></p></div>
</body></html>`;

/** Screencast → ffmpeg (H.264, constant 25 fps so pauses keep their real length). */
async function startRecorder(page: Page, out: string) {
  mkdirSync(dirname(out), { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', '25', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  let last: Buffer | null = null;
  cdp.on('Page.screencastFrame', (f) => {
    last = Buffer.from(f.data, 'base64');
    cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080 });
  const start = Date.now();
  let written = 0;
  const pump = () => {
    if (!last) return;
    const due = Math.floor((Date.now() - start) / 40);
    while (written < due) {
      ff.stdin.write(last);
      written++;
    }
  };
  const timer = setInterval(pump, 20);
  return {
    elapsed: () => (Date.now() - start) / 1000,
    stop: async () => {
      pump();
      clearInterval(timer);
      await cdp.send('Page.stopScreencast').catch(() => {});
      ff.stdin.end();
      await new Promise((r) => ff.on('close', r));
    },
  };
}

const ts = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${sec.toFixed(3).padStart(6, '0').replace('.', ',')}`;
};

export class Stage {
  private rec: Awaited<ReturnType<typeof startRecorder>> | null = null;
  private cues: { at: number; end?: number; text: string }[] = [];
  private stepNo = 0;
  /** TUTORIAL_ONLY=04 records only that chapter; the others replay fast to rebuild the data. */
  private readonly live: boolean;
  constructor(
    readonly page: Page,
    private readonly name: string,
    private readonly chapter: string,
    private mode: Mode = 'desktop',
  ) {
    const only = process.env.TUTORIAL_ONLY;
    this.live = !only || only.split(',').some((o) => name.startsWith(o));
  }

  private pause(ms: number) {
    return this.page.waitForTimeout(this.live ? ms : Math.min(ms, 120));
  }

  get app(): Frame {
    return this.page.frame({ name: 'app' })!;
  }

  async open() {
    await this.page.route('**/__stage', (r) => r.fulfill({ contentType: 'text/html; charset=utf-8', body: STAGE_HTML }));
    await this.page.goto('/__stage');
    await this.page.evaluate(([m, c]) => {
      document.body.className = m!;
      document.getElementById('chapter')!.textContent = c!;
    }, [this.mode, this.chapter]);
    await this.app.waitForLoadState('networkidle');
    await this.page.evaluate(() => document.fonts.ready);
    if (this.live) this.rec = await startRecorder(this.page, `tutorial/videos/${this.name}.mp4`);
  }

  async close() {
    this.endCue();
    await this.hide();
    await this.pause(800);
    if (!this.rec) return;
    await this.rec.stop();
    const srt = this.cues.map((c, i) => `${i + 1}\n${ts(c.at)} --> ${ts(c.end ?? c.at + 3)}\n${c.text}\n`).join('\n');
    writeFileSync(`tutorial/videos/${this.name}.srt`, srt);
  }

  async setMode(mode: Mode) {
    this.mode = mode;
    await this.hide();
    await this.page.evaluate((m) => (document.body.className = m), mode);
    await this.pause(900);
  }

  private endCue() {
    const last = this.cues.at(-1);
    if (last && last.end === undefined) last.end = this.rec?.elapsed() ?? 0;
  }

  /** Full-screen title card. */
  async title(main: string, sub = '', ms = 4500, kicker = this.chapter) {
    this.endCue();
    await this.page.evaluate(([k, h, p]) => {
      const t = document.getElementById('title')!;
      t.querySelector('small')!.textContent = k!;
      t.querySelector('h1')!.textContent = h!;
      t.querySelector('p')!.textContent = p!;
      t.classList.remove('off');
    }, [kicker, main, sub]);
    this.cues.push({ at: this.rec?.elapsed() ?? 0, text: sub ? `${main} — ${sub}` : main });
    await this.pause(ms);
    this.endCue();
    await this.page.evaluate(() => document.getElementById('title')!.classList.add('off'));
    await this.pause(600);
  }

  /** Caption; waits long enough to read it. */
  async say(text: string, ms?: number) {
    this.endCue();
    await this.page.evaluate((t) => {
      const el = document.getElementById('text')!;
      el.classList.remove('in');
      void el.offsetWidth;
      el.textContent = t;
      el.classList.add('in');
    }, text);
    this.cues.push({ at: this.rec?.elapsed() ?? 0, text });
    await this.pause(ms ?? Math.max(2800, 1200 + text.length * 62));
  }

  /** Small "step x" line under the caption. */
  async step(label: string) {
    this.stepNo++;
    await this.page.evaluate((t) => (document.getElementById('step')!.textContent = t), label);
  }

  async wait(ms: number) {
    await this.pause(ms);
  }

  /** Ring + cursor on an element of the app. */
  async point(loc: Locator, caption?: string) {
    await loc.first().scrollIntoViewIfNeeded();
    await this.pause(250);
    const b = await loc.first().boundingBox();
    if (b) {
      await this.page.evaluate((r) => {
        const hl = document.getElementById('hl')!;
        Object.assign(hl.style, { left: `${r.x - 6}px`, top: `${r.y - 6}px`, width: `${r.width + 12}px`, height: `${r.height + 12}px`, opacity: '1' });
        const c = document.getElementById('cursor')!;
        Object.assign(c.style, { left: `${r.x + r.width / 2}px`, top: `${r.y + r.height / 2}px`, opacity: '1' });
      }, b);
    }
    await this.pause(650);
    if (caption) await this.say(caption);
  }

  async hide() {
    await this.page.evaluate(() => (document.getElementById('hl')!.style.opacity = '0'));
  }

  private async tap() {
    await this.page.evaluate(() => {
      const c = document.getElementById('cursor')!;
      c.classList.remove('tap');
      void c.offsetWidth;
      c.classList.add('tap');
    });
  }

  async click(loc: Locator, caption?: string) {
    await this.point(loc, caption);
    await this.tap();
    await loc.first().click();
    await this.hide();
    await this.pause(900);
  }

  /** Types visibly, character by character. */
  async type(loc: Locator, text: string, caption?: string) {
    await this.point(loc, caption);
    await this.tap();
    await loc.first().click();
    await loc.first().fill('');
    await loc.first().pressSequentially(text, { delay: this.live ? 85 : 0 });
    await this.hide();
    await this.pause(500);
  }

  async select(loc: Locator, option: { label: string } | string, caption?: string) {
    await this.point(loc, caption);
    await this.tap();
    await loc.first().selectOption(option);
    await this.hide();
    await this.pause(700);
  }

  async check(loc: Locator, caption?: string) {
    await this.point(loc, caption);
    await this.tap();
    await loc.first().check();
    await this.hide();
    await this.pause(600);
  }

  async scrollTop() {
    await this.app.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await this.pause(600);
  }

  async scrollBy(y: number) {
    await this.app.evaluate((dy) => window.scrollBy({ top: dy, behavior: 'smooth' }), y);
    await this.pause(900);
  }

  async login(phone: string, caption = true) {
    const f = this.app;
    if (caption) await this.say('صفحة الدخول: يكتب كل مستخدم رقم هاتفه ورمزه السري.');
    await this.type(f.locator('input[type="tel"]'), phone);
    await this.type(f.locator('input[type="password"]'), SECRET);
    await this.click(f.locator('form button[type="submit"]'));
    await f.locator('header h1').waitFor();
    await this.pause(800);
  }

  async logout() {
    const f = this.app;
    const side = f.locator('aside button', { hasText: /خروج|Déconnexion/ });
    if (await side.isVisible()) await this.click(side);
    else {
      await this.click(f.locator('nav.fixed button[aria-haspopup="dialog"]'));
      await this.click(f.getByRole('dialog').getByRole('button', { name: /خروج|Déconnexion/ }));
    }
    await f.locator('input[type="tel"]').waitFor();
  }

  /** Go to a page through the menu (sidebar on desktop, bottom bar / More sheet on phones). */
  async nav(label: string, caption?: string) {
    const f = this.app;
    const side = f.locator('aside nav a', { hasText: label });
    if (await side.isVisible()) return this.click(side, caption);
    const bar = f.locator('nav.fixed a', { hasText: label });
    if (await bar.isVisible()) return this.click(bar, caption);
    await this.click(f.locator('nav.fixed button[aria-haspopup="dialog"]'));
    await this.click(f.getByRole('dialog').locator('a', { hasText: label }), caption);
  }
}
