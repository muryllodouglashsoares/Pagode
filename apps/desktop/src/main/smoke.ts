import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeTheme, net } from 'electron';
import type { BrowserWindow } from 'electron';
import { PROD_CSP } from './security';

/**
 * Verificação automática (somente fora do app empacotado e com PAGODE_SMOKE=1):
 * confere, com o app REAL rodando, o hardening do Electron e um fluxo ponta a ponta
 * (cadastro → shell → logout → login). Imprime um JSON e sai com código 0/1.
 */
interface Check {
  name: string;
  pass: boolean;
  detail?: unknown;
}

export async function runSmoke(win: BrowserWindow, opts: { apiUrl: string }): Promise<number> {
  const checks: Check[] = [];
  const wc = win.webContents;
  const consoleErrors: string[] = [];
  wc.on('console-message', (event) => {
    const e = event as unknown as { level?: string | number; message?: string };
    if (e.level === 'error' || e.level === 3) consoleErrors.push(String(e.message).slice(0, 200));
  });

  const check = (name: string, pass: boolean, detail?: unknown) =>
    checks.push({ name, pass, detail });
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const run = <T>(code: string): Promise<T> => wc.executeJavaScript(code, true) as Promise<T>;
  const waitFor = async (selector: string, ms = 15_000): Promise<boolean> => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await run<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`)) return true;
      await sleep(100);
    }
    return false;
  };
  const shotsDir = process.env['PAGODE_SMOKE_SHOTS'];
  if (shotsDir) mkdirSync(shotsDir, { recursive: true });
  const shot = async (name: string) => {
    if (!shotsDir) return;
    await run('document.fonts.ready.then(() => true)');
    await sleep(250);
    const img = await wc.capturePage();
    writeFileSync(join(shotsDir, `${name}.png`), img.toPNG());
  };
  const setValue = (selector: string, value: string) =>
    run(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const click = (selector: string) =>
    run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const text = (selector: string) =>
    run<string | null>(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);

  try {
    await new Promise<void>((resolve) =>
      wc.isLoading() ? wc.once('did-finish-load', () => resolve()) : resolve(),
    );
    check(
      'tela de login renderiza (interface aprovada)',
      await waitFor('[data-testid="login-form"]'),
    );

    // ── O que o renderer enxerga ──
    const page = await run<Record<string, unknown>>(`(async () => {
      const o = {};
      o.require = typeof require; o.process = typeof process; o.module = typeof module; o.buffer = typeof Buffer;
      o.ipcRenderer = typeof window.ipcRenderer; o.electron = typeof window.electron;
      o.pagodeKeys = Object.keys(window.pagode).sort();
      o.subKeys = Object.fromEntries(Object.entries(window.pagode).map(([k, v]) => [k, Object.keys(v).sort()]));
      o.href = location.href;
      o.cspMeta = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? null;
      try { await fetch('https://example.com/'); o.fetchBlocked = false; } catch { o.fetchBlocked = true; }
      try { await fetch('${opts.apiUrl}/health'); o.apiFetchBlocked = false; } catch { o.apiFetchBlocked = true; }
      o.windowOpenDenied = window.open('https://example.com') === null;
      o.badLogin = await window.pagode.auth.login({ email: 'x', password: '' });
      o.extraField = await window.pagode.auth.login({ email: 'a@b.co', password: 'x', admin: true });
      o.info = await window.pagode.app.getInfo();
      o.fonts = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''));
      return o;
    })()`);
    check(
      'renderer sem require/process/module/Buffer',
      page.require === 'undefined' &&
        page.process === 'undefined' &&
        page.module === 'undefined' &&
        page.buffer === 'undefined',
      page,
    );
    check(
      'ipcRenderer/electron não expostos',
      page.ipcRenderer === 'undefined' && page.electron === 'undefined',
    );
    check(
      'window.pagode tem só os métodos nomeados',
      JSON.stringify(page.pagodeKeys) === '["app","auth","connection","monitors"]' &&
        JSON.stringify(
          Object.entries(page.subKeys as Record<string, string[]>).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        ) ===
          JSON.stringify([
            ['app', ['getInfo']],
            ['auth', ['getSession', 'login', 'logout', 'register']],
            ['connection', ['getState', 'onChange']],
            ['monitors', ['create', 'delete', 'get', 'list', 'pause', 'resume', 'update']],
          ]),
      page.subKeys,
    );
    check(
      'renderer servido por app://pagode',
      String(page.href).startsWith('app://pagode/'),
      page.href,
    );
    check(
      'CSP presente em <meta> (connect-src none)',
      String(page.cspMeta).includes("connect-src 'none'"),
    );
    check(
      'renderer não faz fetch externo nem à API (CSP)',
      page.fetchBlocked === true && page.apiFetchBlocked === true,
    );
    check('window.open negado', page.windowOpenDenied === true);
    check(
      'IPC valida entrada (campo vazio → VALIDATION_ERROR)',
      (page.badLogin as { error?: { code?: string } }).error?.code === 'VALIDATION_ERROR',
    );
    check('IPC rejeita campo extra', (page.extraField as { ok?: boolean }).ok === false);
    check(
      'IPC permitido responde (app.getInfo)',
      (page.info as { ok?: boolean }).ok === true,
      page.info,
    );
    check(
      'fontes empacotadas carregam',
      Array.isArray(page.fonts) &&
        (page.fonts as string[]).some((f) => f.includes('Bricolage')) &&
        (page.fonts as string[]).some((f) => f.includes('Instrument')),
      page.fonts,
    );

    // ── Navegação para fora é bloqueada ──
    await run(`location.href = 'https://example.com/'; true`).catch(() => undefined);
    await sleep(600);
    check(
      'navegação externa bloqueada (will-navigate)',
      wc.getURL().startsWith('app://pagode/'),
      wc.getURL(),
    );

    // ── Protocolo app:// (cabeçalhos e traversal) ──
    const idx = await net.fetch('app://pagode/index.html');
    check(
      'protocolo: CSP de produção no cabeçalho',
      idx.headers.get('content-security-policy') === PROD_CSP,
    );
    check('protocolo: nosniff', idx.headers.get('x-content-type-options') === 'nosniff');
    const evilHost = await net.fetch('app://evil/index.html');
    check('protocolo: host diferente → 403', evilHost.status === 403);
    for (const p of [
      '/%2e%2e/%2e%2e/package.json',
      '/..%2f..%2fpackage.json',
      '/assets/..%5c..%5cpackage.json',
    ]) {
      // URL malformada pode ser rejeitada pela própria rede (também conta como bloqueado).
      const r = await net.fetch(`app://pagode${p}`).catch(() => null);
      const body = r && r.status === 200 ? await r.text() : '';
      check(
        `protocolo: traversal bloqueado (${p})`,
        !r || r.status !== 200 || !body.includes('"@pagode/desktop"'),
        r?.status ?? 'rejeitado',
      );
    }

    await shot('01-login-claro');
    nativeTheme.themeSource = 'dark';
    await sleep(200);
    await shot('02-login-escuro');
    nativeTheme.themeSource = 'light';

    // ── Fluxo ponta a ponta (cadastro → app → logout → login), com API e banco reais ──
    if (process.env['PAGODE_SMOKE_E2E'] === '1') {
      const email = `smoke-${Date.now()}@example.com`;
      const password = 'senha-de-verificacao-123';
      await run(`location.hash = '#/register'; true`);
      check('cadastro: tela renderiza', await waitFor('[data-testid="register-form"]'));
      await click('[data-testid="register-form"] button[type="submit"]');
      await sleep(500);
      check(
        'cadastro: erros por campo na tela',
        (await run<number>(`document.querySelectorAll('.field-error').length`)) === 3,
      );
      await shot('03-cadastro-erros');
      await setValue('input[name="name"]', 'Ana Souza');
      await setValue('input[name="email"]', email);
      await setValue('input[name="new-password"]', password);
      await click('[data-testid="register-form"] button[type="submit"]');
      check('cadastro: entra no app autenticado', await waitFor('[data-testid="app-shell"]'));
      check('shell: título da tela "Início"', (await text('.topbar h1')) === 'Início');
      check('shell: boas-vindas com o nome', ((await text('.welcome h2')) ?? '').includes('Ana'));
      check(
        'shell: indicador "Conectado" (ícone+texto)',
        await (async () => {
          for (let i = 0; i < 40; i++) {
            if ((await text('[data-testid="connection"]')) === 'Conectado') return true;
            await sleep(100);
          }
          return false;
        })(),
        await text('[data-testid="connection"]'),
      );
      check(
        'shell: item de menu ativo com aria-current',
        (await text('.nav-link[aria-current="page"]')) === 'Início',
      );
      await shot('04-inicio-claro');
      nativeTheme.themeSource = 'dark';
      await sleep(200);
      await shot('05-inicio-escuro');
      nativeTheme.themeSource = 'light';
      await click('a[href="#/monitors"]');
      check('navegação: estado vazio de Monitores', await waitFor('.state-panel a.btn'));
      await shot('06-monitores-vazio');

      // ── Monitores: cadastro → detalhes → lista → menu → pausa → edição → exclusão ──
      const byLabel = async (label: string, value: string) => {
        const id = await run<string>(
          `[...document.querySelectorAll('label')].find((l) => l.textContent === ${JSON.stringify(label)}).htmlFor`,
        );
        await setValue(`[id="${id}"]`, value);
      };
      const button = (label: string) =>
        run(
          `[...document.querySelectorAll('button, [role="menuitem"]')].find((b) => b.textContent === ${JSON.stringify(label)}).click(); true`,
        );
      const sees = async (value: string) => {
        for (let i = 0; i < 50; i++) {
          if (await run<boolean>(`document.body.innerText.includes(${JSON.stringify(value)})`))
            return true;
          await sleep(100);
        }
        return false;
      };

      await click('.state-panel a.btn');
      await waitFor('[data-testid="monitor-form"]');
      await byLabel('Nome do monitor', 'API de pedidos');
      await byLabel('URL', 'http://127.0.0.1/');
      await click('[data-testid="monitor-form"] input[type="checkbox"]:not(:checked)');
      await button('Criar monitor');
      check('monitor: destino privado recusado', await sees('não pode ser monitorado'));
      await shot('09-monitor-novo-erro');
      await byLabel('URL', 'https://example.com/health');
      await run(
        `[...document.querySelectorAll('input[type="checkbox"]')].forEach((c) => c.checked || c.click()); true`,
      );
      await button('Criar monitor');
      check('monitor: criado e detalhado', await sees('Aguardando a primeira verificação'));
      await shot('10-monitor-detalhes');
      await click('.back-link');
      check('monitor: aparece na lista', await waitFor('.monitor-table'));
      await shot('11-monitores-lista');
      const size = win.getSize() as [number, number];
      win.setSize(880, 600);
      await sleep(300);
      check(
        'monitor: lista cabe na janela mínima',
        await run<boolean>(
          `(() => { const c = document.querySelector('.content'); return c.scrollWidth <= c.clientWidth; })()`,
        ),
      );
      await shot('11b-monitores-janela-minima');
      win.setSize(...size);
      await click('.actions-menu button');
      await shot('12-monitores-menu');
      await button('Pausar');
      check('monitor: pausado', await sees('Monitor pausado.'));
      nativeTheme.themeSource = 'dark';
      await sleep(200);
      await shot('13-monitores-pausado-escuro');
      nativeTheme.themeSource = 'light';
      await click('.actions-menu button');
      await click('[role="menu"] a[href$="/edit"]');
      await waitFor('[data-testid="monitor-form"]');
      await byLabel('Nome do monitor', 'API de pedidos v2');
      await shot('14-monitor-editar');
      await button('Salvar alterações');
      check('monitor: editado', await sees('Alterações salvas.'));
      await button('Excluir');
      check('monitor: confirmação de exclusão', await waitFor('[role="alertdialog"]'));
      await shot('15-monitor-excluir');
      await button('Excluir monitor');
      check('monitor: excluído', await sees('Nenhum monitor ainda'));
      await click('a[href="#/monitors"]');
      await click('[data-testid="user-menu-button"]');
      check(
        'menu do usuário mostra nome e e-mail',
        ((await text('.menu-identity')) ?? '').includes(email),
      );
      await shot('07-menu-usuario');
      // Tokens nunca chegam ao renderer
      const leaked = await run<boolean>(
        `document.documentElement.outerHTML.includes('refreshToken') || JSON.stringify(Object.assign({}, localStorage, sessionStorage)).length > 2`,
      );
      check('renderer sem tokens no DOM/storage', leaked === false);
      await click('.menu-item');
      check('logout: volta ao login', await waitFor('[data-testid="login-form"]'));
      const after = await run<{ ok: boolean; data: unknown }>(`window.pagode.auth.getSession()`);
      check('logout: getSession devolve null', after.ok === true && after.data === null);

      await setValue('input[name="email"]', email);
      await setValue('input[name="password"]', 'senha-errada-errada');
      await click('[data-testid="login-form"] button[type="submit"]');
      await sleep(900);
      check(
        'login inválido: mensagem uniforme',
        ((await text('[role="alert"]')) ?? '').includes('E-mail ou senha incorretos.'),
      );
      await shot('08-login-erro');
      await setValue('input[name="password"]', password);
      await click('[data-testid="login-form"] button[type="submit"]');
      check('login válido: entra no app', await waitFor('[data-testid="app-shell"]'));
    }

    // As únicas violações de CSP esperadas são as das sondas de ataque feitas acima (example.com e a API).
    const unexpected = consoleErrors.filter(
      (m) => !m.includes('example.com') && !m.includes(`${opts.apiUrl}/health`),
    );
    check('sem outros erros de console', unexpected.length === 0, unexpected);
  } catch (error) {
    check('execução da verificação', false, error instanceof Error ? error.message : String(error));
  }

  const failed = checks.filter((c) => !c.pass);
  process.stdout.write(
    `PAGODE_SMOKE_RESULT ${JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks })}\n`,
  );
  return failed.length === 0 ? 0 : 1;
}
