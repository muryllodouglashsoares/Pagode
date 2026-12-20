// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { USER, errR, installPagode, okR, renderApp } from './test-utils';

afterEach(cleanup);

const fill = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('estados autenticado / não autenticado', () => {
  it('mostra a abertura e depois o login quando não há sessão', async () => {
    installPagode();
    renderApp('/');
    expect(screen.getByTestId('splash')).toBeTruthy();
    expect(await screen.findByTestId('login-form')).toBeTruthy();
  });

  it('com sessão válida abre o shell: título, boas-vindas, nome e item ativo', async () => {
    installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/');
    expect(await screen.findByTestId('app-shell')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Início' })).toBeTruthy();
    expect(screen.getByText('Olá, Ana.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Início' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Monitores' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByRole('button', { name: /Ana Souza/ })).toBeTruthy();
  });

  it('rotas protegidas redirecionam ao login sem sessão', async () => {
    installPagode();
    renderApp('/monitors');
    expect(await screen.findByTestId('login-form')).toBeTruthy();
    expect(screen.queryByTestId('app-shell')).toBeNull();
  });

  it('quem já está autenticado não vê o login', async () => {
    installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/login');
    expect(await screen.findByTestId('app-shell')).toBeTruthy();
  });

  it('sessão expirada na abertura volta ao login com a mensagem', async () => {
    installPagode({
      getSession: async () => errR('SESSION_EXPIRED', 'Sua sessão expirou. Entre de novo.'),
    });
    renderApp('/');
    expect(await screen.findByText('Sua sessão expirou. Entre de novo.')).toBeTruthy();
    expect(screen.getByTestId('login-form')).toBeTruthy();
  });

  it('falha de rede na abertura mostra erro com "Tentar de novo" e se recupera', async () => {
    let n = 0;
    installPagode({
      getSession: async () =>
        ++n === 1 ? errR('NETWORK_ERROR', 'Sem conexão com o Pagode.') : okR({ user: USER }),
    });
    renderApp('/');
    expect(await screen.findByTestId('startup-error')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Sem conexão');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByTestId('app-shell')).toBeTruthy();
  });

  it('sessão revogada enquanto o app estava aberto: ao voltar o foco, volta ao login com o e-mail', async () => {
    let calls = 0;
    installPagode({
      getSession: async () =>
        ++calls === 1
          ? okR({ user: USER })
          : errR('SESSION_REVOKED', 'Sua sessão foi encerrada. Entre de novo.'),
    });
    renderApp('/');
    await screen.findByTestId('app-shell');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText('Sua sessão foi encerrada. Entre de novo.')).toBeTruthy();
    expect((screen.getByLabelText('E-mail') as HTMLInputElement).value).toBe('ana@example.com');
  });

  it('falha de rede ao voltar o foco NÃO derruba a sessão', async () => {
    let calls = 0;
    installPagode({
      getSession: async () =>
        ++calls === 1 ? okR({ user: USER }) : errR('NETWORK_ERROR', 'Sem conexão'),
    });
    renderApp('/');
    await screen.findByTestId('app-shell');
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(calls).toBe(2));
    expect(screen.getByTestId('app-shell')).toBeTruthy();
  });
});

describe('login', () => {
  it('entra com sucesso e envia só e-mail e senha pela ponte', async () => {
    const { api } = installPagode();
    renderApp('/login');
    await screen.findByTestId('login-form');
    fill('E-mail', 'ana@example.com');
    fill('Senha', 'minha senha');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByTestId('app-shell')).toBeTruthy();
    expect(api.auth.login).toHaveBeenCalledWith({
      email: 'ana@example.com',
      password: 'minha senha',
    });
  });

  it('credenciais inválidas: mensagem em alert e a senha é limpa', async () => {
    installPagode({
      login: async () => errR('INVALID_CREDENTIALS', 'E-mail ou senha incorretos.'),
    });
    renderApp('/login');
    await screen.findByTestId('login-form');
    fill('E-mail', 'ana@example.com');
    fill('Senha', 'errada');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('E-mail ou senha incorretos.');
    expect((screen.getByLabelText('Senha') as HTMLInputElement).value).toBe('');
  });

  it('erros por campo: aria-invalid, mensagem associada e sem alert genérico', async () => {
    installPagode({
      login: async () =>
        errR('VALIDATION_ERROR', 'Confira os campos destacados.', {
          fieldErrors: { email: 'Informe um e-mail válido.' },
        }),
    });
    renderApp('/login');
    await screen.findByTestId('login-form');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    const email = await screen.findByLabelText('E-mail');
    await waitFor(() => expect(email.getAttribute('aria-invalid')).toBe('true'));
    const describedBy = email.getAttribute('aria-describedby')!;
    expect(document.getElementById(describedBy)!.textContent).toContain(
      'Informe um e-mail válido.',
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('bloqueio por tentativas: mostra quanto falta e desabilita o envio (RF-AUT-04)', async () => {
    installPagode({
      login: async () =>
        errR('TOO_MANY_ATTEMPTS', 'Muitas tentativas.', { retryAfterSeconds: 754 }),
    });
    renderApp('/login');
    await screen.findByTestId('login-form');
    fill('E-mail', 'ana@example.com');
    fill('Senha', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(
      await screen.findByText(/Muitas tentativas\. Tente de novo em 12 min 34 s\./),
    ).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Entrar' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('avisa quando o sistema não tem cofre seguro', async () => {
    installPagode({ secure: false });
    renderApp('/login');
    expect(await screen.findByText(/não tem um cofre seguro/)).toBeTruthy();
  });

  it('desabilita o botão enquanto envia (sem duplo envio)', async () => {
    let release: () => void = () => {};
    const { api } = installPagode({
      login: () =>
        new Promise((r) => {
          release = () => r(okR({ user: USER }));
        }),
    });
    renderApp('/login');
    await screen.findByTestId('login-form');
    fill('E-mail', 'a@b.co');
    fill('Senha', 'x');
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    const busy = await screen.findByRole('button', { name: 'Entrando…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByTestId('login-form'));
    expect(api.auth.login).toHaveBeenCalledTimes(1);
    release();
    await screen.findByTestId('app-shell');
  });
});

describe('cadastro', () => {
  it('mostra erros por campo, incluindo e-mail já cadastrado junto do campo', async () => {
    installPagode({
      register: async () =>
        errR('EMAIL_ALREADY_REGISTERED', 'Já existe uma conta com este e-mail.'),
    });
    renderApp('/register');
    await screen.findByTestId('register-form');
    fill('Nome', 'Ana');
    fill('E-mail', 'ana@example.com');
    fill('Senha', 'uma senha bem longa');
    fireEvent.click(screen.getByRole('button', { name: 'Criar conta' }));
    const email = await screen.findByLabelText('E-mail');
    await waitFor(() => expect(email.getAttribute('aria-invalid')).toBe('true'));
    expect(screen.getByText('Já existe uma conta com este e-mail.')).toBeTruthy();
  });

  it('permite mostrar e ocultar a senha', async () => {
    installPagode();
    renderApp('/register');
    await screen.findByTestId('register-form');
    const input = screen.getByLabelText('Senha') as HTMLInputElement;
    expect(input.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar senha' }));
    expect(input.type).toBe('text');
    expect(screen.getByRole('button', { name: 'Ocultar senha' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
});

describe('shell', () => {
  it('indicador de conexão: texto + ícone e atualização por evento', async () => {
    const { emitConnection } = installPagode({
      getSession: async () => okR({ user: USER }),
      connection: 'online',
    });
    renderApp('/');
    const indicator = await screen.findByTestId('connection');
    await waitFor(() => expect(indicator.textContent).toBe('Conectado'));
    expect(indicator.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    act(() => emitConnection('reconnecting'));
    expect(screen.getByTestId('connection').textContent).toBe('Reconectando');
    act(() => emitConnection('offline'));
    expect(screen.getByTestId('connection').textContent).toBe('Sem conexão');
  });

  it('navega por teclado/links e mostra o estado vazio de Monitores', async () => {
    installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/');
    await screen.findByTestId('app-shell');
    fireEvent.click(screen.getByRole('link', { name: 'Monitores' }));
    expect(await screen.findByText('Nenhum monitor ainda')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Monitores');
    expect(
      (screen.getAllByRole('button', { name: /Criar monitor/ })[0] as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('menu do usuário: mostra nome e e-mail, fecha com Esc devolvendo o foco', async () => {
    installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/');
    await screen.findByTestId('app-shell');
    const trigger = screen.getByTestId('user-menu-button');
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu');
    expect(within(menu).getByText('ana@example.com')).toBeTruthy();
    expect(document.activeElement).toBe(within(menu).getByRole('menuitem', { name: 'Sair' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('"Sair" chama o logout e volta ao login', async () => {
    const { api } = installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/');
    await screen.findByTestId('app-shell');
    fireEvent.click(screen.getByTestId('user-menu-button'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Sair' }));
    expect(await screen.findByTestId('login-form')).toBeTruthy();
    expect(api.auth.logout).toHaveBeenCalledTimes(1);
  });

  it('nenhum token aparece no DOM', async () => {
    installPagode({ getSession: async () => okR({ user: USER }) });
    renderApp('/');
    await screen.findByTestId('app-shell');
    expect(document.documentElement.outerHTML).not.toMatch(/accessToken|refreshToken|Bearer/);
  });
});
