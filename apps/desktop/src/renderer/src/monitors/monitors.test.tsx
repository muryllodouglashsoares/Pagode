// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Monitor } from '@pagode/contracts';
import { USER, errR, installPagode, okR, renderApp } from '../test-utils';

afterEach(cleanup);

const monitor = (over: Partial<Monitor> = {}): Monitor => ({
  id: '33333333-3333-4333-8333-333333333333',
  name: 'API de pedidos',
  url: 'https://api.example.com/health',
  method: 'GET',
  intervalSeconds: 300,
  timeoutMs: 10000,
  expectedStatusMin: 200,
  expectedStatusMax: 299,
  followRedirects: true,
  isPaused: false,
  status: 'PENDING',
  authorizationConfirmedAt: '2026-12-26T12:00:00.000Z',
  createdAt: '2026-12-26T12:00:00.000Z',
  updatedAt: '2026-12-26T12:00:00.000Z',
  ...over,
});
const paused = monitor({
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Homologação',
  url: 'https://hml.example.com/',
  isPaused: true,
  status: 'PAUSED',
  createdAt: '2026-12-20T12:00:00.000Z',
});
const list =
  (...items: Monitor[]) =>
  async () =>
    okR({ items, total: items.length, limit: 20 });
const session = { getSession: async () => okR({ user: USER }) };

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openMenu = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name: `Ações de ${name}` }));
const rows = () => screen.queryAllByRole('row').slice(1);

describe('listagem', () => {
  it('mostra carregamento e depois as configurações, sem chamar ativo de online', async () => {
    installPagode({ ...session, monitors: { list: list(monitor(), paused) } });
    renderApp('/monitors');
    expect(await screen.findByText('Carregando monitores…')).toBeTruthy();
    expect(await screen.findByText('API de pedidos')).toBeTruthy();
    const first = within(rows()[0] as HTMLElement);
    expect(first.getByText('Ativo')).toBeTruthy();
    expect(first.getByText('Aguardando 1ª verificação')).toBeTruthy();
    expect(first.getByText('GET a cada 5 min')).toBeTruthy();
    expect(first.getByText('Limite 10 s, espera 200–299')).toBeTruthy();
    expect(within(rows()[1] as HTMLElement).getByText('Pausado')).toBeTruthy();
    expect(screen.queryByText(/online/i)).toBeNull();
    expect(screen.getByText('2 de 20 monitores')).toBeTruthy();
  });

  it('busca sem acento, filtra, ordena e oferece limpar quando nada casa', async () => {
    installPagode({ ...session, monitors: { list: list(monitor(), paused) } });
    renderApp('/monitors');
    await screen.findByText('API de pedidos');
    type('Buscar', 'homologacao');
    expect(rows()).toHaveLength(1);
    type('Estado', 'active');
    expect(screen.getByText('Nenhum monitor encontrado')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(rows()).toHaveLength(2);
    type('Ordenar por', 'oldest');
    expect(rows()[0]?.textContent).toContain('Homologação');
  });

  it('estado vazio leva ao cadastro', async () => {
    installPagode(session);
    renderApp('/monitors');
    fireEvent.click(await screen.findByRole('link', { name: 'Criar monitor' }));
    expect(screen.getByTestId('monitor-form')).toBeTruthy();
  });

  it('erro da API mostra a mensagem e permite tentar de novo', async () => {
    let calls = 0;
    installPagode({
      ...session,
      monitors: {
        list: async () =>
          ++calls === 1 ? errR('NETWORK_ERROR', 'Sem conexão.') : list(monitor())(),
      },
    });
    renderApp('/monitors');
    expect((await screen.findByRole('alert')).textContent).toContain('Sem conexão.');
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(await screen.findByText('API de pedidos')).toBeTruthy();
  });

  it('sessão encerrada durante o carregamento volta ao login', async () => {
    installPagode({
      ...session,
      monitors: { list: async () => errR('SESSION_EXPIRED', 'Sua sessão expirou. Entre de novo.') },
    });
    renderApp('/monitors');
    expect(await screen.findByTestId('login-form')).toBeTruthy();
  });

  it('na cota máxima não oferece criar', async () => {
    installPagode({
      ...session,
      monitors: { list: async () => okR({ items: [monitor()], total: 1, limit: 1 }) },
    });
    renderApp('/monitors');
    expect(await screen.findByText(/Limite atingido/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Criar monitor' })).toBeNull();
  });
});

describe('ações', () => {
  it('pausa e reativa usando o estado devolvido pelo servidor', async () => {
    const { api } = installPagode({
      ...session,
      monitors: {
        list: list(monitor()),
        pause: async () => okR(monitor({ isPaused: true, status: 'PAUSED' })),
        resume: async () => okR(monitor()),
      },
    });
    renderApp('/monitors');
    await openMenu('API de pedidos');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pausar' }));
    expect(await screen.findByText('Monitor pausado.')).toBeTruthy();
    expect(screen.getByText('Pausado')).toBeTruthy();
    await openMenu('API de pedidos');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reativar' }));
    expect(await screen.findByText('Monitor reativado.')).toBeTruthy();
    expect(api.monitors.resume).toHaveBeenCalledWith(monitor().id);
  });

  it('falha ao pausar mostra o erro e não muda a linha', async () => {
    installPagode({
      ...session,
      monitors: {
        list: list(monitor()),
        pause: async () => errR('INTERNAL_ERROR', 'Algo deu errado.'),
      },
    });
    renderApp('/monitors');
    await openMenu('API de pedidos');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pausar' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Algo deu errado.');
    expect(screen.getByText('Ativo')).toBeTruthy();
  });

  it('excluir pede confirmação; cancelar não chama a API; confirmar remove', async () => {
    const { api } = installPagode({ ...session, monitors: { list: list(monitor()) } });
    renderApp('/monitors');
    await openMenu('API de pedidos');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir' }));
    const dialog = screen.getByRole('alertdialog');
    expect(document.activeElement?.textContent).toBe('Cancelar');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.monitors.delete).not.toHaveBeenCalled();

    await openMenu('API de pedidos');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excluir' }));
    fireEvent.click(screen.getByRole('button', { name: 'Excluir monitor' }));
    expect(await screen.findByText('Nenhum monitor ainda')).toBeTruthy();
    expect(screen.getByText('Monitor excluído.')).toBeTruthy();
  });
});

describe('formulários e detalhes', () => {
  it('cria enviando números e a confirmação, e abre os detalhes', async () => {
    const { api } = installPagode({
      ...session,
      monitors: { create: async () => okR(monitor()), get: async () => okR(monitor()) },
    });
    renderApp('/monitors/new');
    await screen.findByTestId('monitor-form');
    type('Nome do monitor', 'API de pedidos');
    type('URL', 'https://api.example.com/health');
    type('Intervalo', '900');
    type('Tempo limite (segundos)', '5');
    fireEvent.click(screen.getByLabelText(/Confirmo que tenho autorização/));
    fireEvent.click(screen.getByRole('button', { name: 'Criar monitor' }));
    expect(await screen.findByText('Monitor criado.')).toBeTruthy();
    expect(api.monitors.create).toHaveBeenCalledWith(
      expect.objectContaining({
        intervalSeconds: 900,
        timeoutMs: 5000,
        expectedStatusMin: 200,
        authorizationConfirmed: true,
      }),
    );
    expect(screen.getByText('Aguardando a primeira verificação')).toBeTruthy();
  });

  it('mostra os erros por campo e foca o primeiro', async () => {
    installPagode({
      ...session,
      monitors: {
        create: async () =>
          errR('VALIDATION_ERROR', 'Confira os campos destacados.', {
            fieldErrors: { url: 'Use a porta 80 ou 443.' },
          }),
      },
    });
    renderApp('/monitors/new');
    fireEvent.click(await screen.findByRole('button', { name: 'Criar monitor' }));
    expect(await screen.findByText('Use a porta 80 ou 443.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('URL')));
  });

  it('edita com os valores atuais e só pede confirmação se a URL mudar', async () => {
    const { api } = installPagode({
      ...session,
      monitors: {
        get: async () => okR(monitor()),
        update: async () => okR(monitor({ name: 'Novo' })),
      },
    });
    renderApp(`/monitors/${monitor().id}/edit`);
    await screen.findByTestId('monitor-form');
    expect((screen.getByLabelText('Nome do monitor') as HTMLInputElement).value).toBe(
      'API de pedidos',
    );
    expect(screen.queryByLabelText(/Confirmo que tenho/)).toBeNull();
    type('URL', 'https://outra.example.com/');
    expect(screen.getByLabelText(/Confirmo que tenho/)).toBeTruthy();
    type('URL', monitor().url);
    type('Nome do monitor', 'Novo');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
    expect(await screen.findByText('Alterações salvas.')).toBeTruthy();
    expect(api.monitors.update).toHaveBeenCalledWith(
      monitor().id,
      expect.not.objectContaining({ authorizationConfirmed: true }),
    );
  });

  it('monitor inexistente mostra erro sem "Tentar de novo"', async () => {
    installPagode(session);
    renderApp(`/monitors/${monitor().id}`);
    expect(await screen.findByText('Não foi possível abrir este monitor')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tentar de novo' })).toBeNull();
  });
});
