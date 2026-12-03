import { test, expect, APIRequestContext } from '@playwright/test';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse');
import { API_URL, BANCO, exigirCredenciais, login, loginUI, selecionarPorDigitacao, selecionarPrimeiraOpcao } from '../helpers';

const COMPRADOR_1 = process.env.E2E_COMPRADOR_1 || 'ALEX JUNIOR SILVA LUNA';

/**
 * Botão "Documentos" no rodapé do Parcelamento (último passo do wizard de
 * Vendas): mesmos relatórios do menu da listagem, sem precisar sair da venda.
 * Cria uma venda real e sempre limpa via DELETE /vendas/:id no final.
 */

test.beforeAll(() => { exigirCredenciais(); });

async function encontrarLeilaoComLoteDisponivel(request: APIRequestContext, token: string) {
  const leiloesRes = await request.get(`${API_URL}/api/${BANCO}/leiloes`, { headers: { Authorization: `Bearer ${token}` } });
  const leiloes = await leiloesRes.json();
  for (const l of leiloes) {
    const lotesRes = await request.get(`${API_URL}/api/${BANCO}/vendas/lotes-disponiveis/${l.id}`, { headers: { Authorization: `Bearer ${token}` } });
    const lotes = await lotesRes.json();
    if (Array.isArray(lotes) && lotes.length > 0) return { idLeilao: l.id, leilao: l.leilao as string };
  }
  throw new Error('Nenhum leilão com lote disponível encontrado em ' + BANCO);
}

test('Parcelamento: menu Documentos abre Fatura, Promissória, Nota e Contrato', async ({ page, request }) => {
  test.setTimeout(240_000);
  const errosPagina: string[] = [];
  page.on('pageerror', err => { console.log('PAGEERROR:', err.message); errosPagina.push(err.message); });
  page.on('response', async r => {
    if (r.url().includes('/api/') && !r.ok()) console.log('RESP ERRO', r.request().method(), r.status(), r.url());
  });

  const token = await login(request);
  const { leilao } = await encontrarLeilaoComLoteDisponivel(request, token);

  await loginUI(page);
  await page.goto(`/${BANCO}/vendas`);
  await page.click('button:has-text("Nova Venda")', { force: true });
  await page.waitForTimeout(1500);

  await selecionarPorDigitacao(page, '#idLeilao', leilao);
  await page.fill('input[placeholder="Ex: 123456"]', '0');
  await page.click('button:has-text("Próximo")', { force: true });
  await page.waitForTimeout(1500);

  const tituloTexto = await page.locator('text=/Editando Venda #\\d+/').innerText();
  const movId = Number(tituloTexto.match(/#(\d+)/)?.[1]);
  console.log('Venda de teste criada:', movId);
  expect(movId).toBeGreaterThan(0);

  try {
    await page.locator('#idLote').click({ force: true });
    await page.waitForTimeout(600);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(800);
    const valorInput = page.locator('.ant-form-item input').nth(2);
    await valorInput.click({ force: true });
    await valorInput.fill('6000');
    await page.keyboard.press('Tab');
    await page.waitForTimeout(300);
    await page.click('button:has-text("Próximo")', { force: true });
    await page.waitForTimeout(1500);

    await selecionarPorDigitacao(page, '#idCli', COMPRADOR_1);
    await selecionarPrimeiraOpcao(page, '#idCondPagto');
    const [respPost] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/compradores')),
      page.click('button:has-text("Adicionar")', { force: true }),
    ]);
    expect(respPost.ok()).toBe(true);
    await page.waitForTimeout(800);

    await page.click('button:has-text("Próximo")', { force: true }); // -> Parcelamento
    await page.waitForTimeout(1200);

    await page.locator('.ant-select').filter({ hasText: 'Escolha o comprador...' }).click({ force: true });
    await page.waitForTimeout(300);
    await page.locator('.ant-select-item-option:visible').first().click({ force: true });
    await page.waitForTimeout(300);
    const [respGerar] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && r.url().includes('/parcelas')),
      page.click('button:has-text("Gerar Parcelamento")', { force: true }),
    ]);
    expect(respGerar.ok()).toBe(true);
    await page.waitForTimeout(1000);

    const botaoDocs = page.locator('button:has-text("Documentos")');
    await expect(botaoDocs).toBeVisible();
    await page.screenshot({ path: 'test-results/vendas-documentos-wizard-rodape.png', fullPage: true });

    const abrirItem = async (rotulo: string) => {
      // o modal anterior precisa ter sumido, senão o clique no botão não abre o menu
      await expect(page.locator('.ant-modal-wrap:visible')).toHaveCount(0, { timeout: 10_000 });
      const item = page.locator('.ant-dropdown-menu-item:visible', { hasText: rotulo }).first();
      await expect(async () => {
        if (!(await item.isVisible())) await botaoDocs.click({ force: true });
        await item.waitFor({ state: 'visible', timeout: 2000 });
      }).toPass({ timeout: 20_000 });
      // dispatchEvent no item exato: clique por coordenada durante a animação
      // de abertura do menu às vezes caía no item vizinho
      await item.dispatchEvent('click');
    };

    // Gera o PDF pelo botão do modal e devolve o texto (popup abre o blob:)
    const textoDoPdf = async (rotuloBotao: string) => {
      const btn = page.locator(`button:has-text("${rotuloBotao}")`);
      await expect(btn).toBeEnabled({ timeout: 30_000 });
      // intercepta o window.open do botão para pegar a URL blob: do PDF
      await page.evaluate(() => {
        (window as any).__pdfUrl = null;
        window.open = ((u?: string | URL) => { (window as any).__pdfUrl = String(u); return null; }) as any;
      });
      await btn.click({ force: true });
      await expect.poll(() => page.evaluate(() => (window as any).__pdfUrl), { timeout: 15_000 }).toMatch(/^blob:/);
      const bytes: number[] = await page.evaluate(async () =>
        Array.from(new Uint8Array(await (await fetch((window as any).__pdfUrl)).arrayBuffer())));
      console.log('PDF', rotuloBotao, bytes.length, 'bytes');
      return (await pdfParse(Buffer.from(bytes))).text as string;
    };
    const fecharModal = async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('.ant-modal-wrap:visible')).toHaveCount(0, { timeout: 10_000 });
    };

    // Fatura de Compras → PDF gerado, sem data/hora de emissão
    await abrirItem('Fatura de Compras');
    await expect(page.locator('button:has-text("Visualizar / Imprimir Fatura")')).toBeEnabled({ timeout: 30_000 });
    await page.screenshot({ path: 'test-results/vendas-documentos-wizard-fatura.png' });
    const txtFatura = await textoDoPdf('Visualizar / Imprimir Fatura');
    expect(txtFatura).toContain(`#${movId}`);
    expect(txtFatura).not.toMatch(/Emiss[ãa]o:|Emitido em|Gerado em/);
    await fecharModal();

    // Promissórias
    await abrirItem('Promissórias');
    const txtProm = await textoDoPdf('Visualizar / Imprimir Promissória');
    expect(txtProm.length).toBeGreaterThan(50);
    expect(txtProm).not.toMatch(/Emiss[ãa]o:|Emitido em|Gerado em/);
    await fecharModal();

    // Nota de Leilão
    await abrirItem('Nota de Leilão');
    const txtNota = await textoDoPdf('Visualizar / Imprimir Nota de Leilão');
    expect(txtNota).not.toMatch(/Emitido em/);
    await fecharModal();

    // Contrato → modal de escolha do modelo, com o comprador da venda
    await abrirItem('Contrato');
    await expect(page.locator('.ant-modal-title:visible', { hasText: 'Gerar Contrato' })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(`.ant-modal:visible >> text=Venda #${movId}`)).toBeVisible();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);

    // Listagem: o menu ⋯ → Documentos da linha continua abrindo a fatura
    await page.click('button:has-text("Concluir")', { force: true });
    await page.waitForTimeout(1000);
    await page.locator('.ant-select').filter({ hasText: /Todos|Código|Boleto|Lote|Leilão|Comprador|Vendedor/ }).first().click({ force: true });
    await page.locator('.ant-select-item-option:visible', { hasText: 'Código' }).click({ force: true });
    await page.fill('input[placeholder="Digite..."]', String(movId));
    await page.click('button:has-text("Buscar")', { force: true });
    const linha = page.locator('table tbody tr:visible', { hasText: `#${movId}` });
    await expect(linha).toBeVisible({ timeout: 15_000 });
    const botaoMais = linha.locator('button').last();
    await botaoMais.scrollIntoViewIfNeeded();
    await botaoMais.click({ force: true });
    await page.locator('.ant-dropdown-menu-submenu-title:visible', { hasText: 'Documentos' }).hover();
    const itemFatura = page.locator('.ant-dropdown-menu-item:visible', { hasText: 'Fatura de Compras' }).first();
    await itemFatura.waitFor({ state: 'visible' });
    await itemFatura.dispatchEvent('click');
    await expect(page.locator('button:has-text("Visualizar / Imprimir Fatura")')).toBeEnabled({ timeout: 30_000 });

    expect(errosPagina).toEqual([]);
  } finally {
    const del = await request.delete(`${API_URL}/api/${BANCO}/vendas/${movId}`, { headers: { Authorization: `Bearer ${token}` } });
    console.log('Cleanup DELETE venda de teste ->', del.status());
  }
});
