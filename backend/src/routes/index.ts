import { Router, Request, Response, NextFunction } from 'express';
import { authMiddleware } from '../middleware/auth';
import { bancoMiddleware } from '../middleware/banco';
import { bancoStorage } from '../config/bancoContext';
import { resolveBancoReal } from '../config/bancoAliases';
import authRoutes from './auth';
import * as cidade from '../controllers/cidadeController';
import * as raca from '../controllers/racaController';
import * as classificacao from '../controllers/classificacaoController';
import * as condicao from '../controllers/condicaoPagtoController';
import * as perfil from '../controllers/perfilController';
import * as usuario from '../controllers/usuarioController';
import * as leilao from '../controllers/leilaoController';
import * as lote from '../controllers/loteController';
import * as cliente from '../controllers/clienteController';
import * as clientePropriedade from '../controllers/clientePropriedadeController';
import * as ocorrenciaCliente from '../controllers/ocorrenciaClienteController';
import { getConfiguracoes, getLogoBase64, getLogoImagem, uploadLogo, putPreferenciasRelatorios } from '../controllers/configController';
import * as upload from '../controllers/uploadController';
import * as lance from '../controllers/lanceController';
import * as consultaVendas from '../controllers/consultaVendasController';
import * as venda from '../controllers/vendaController';
import * as cotacao from '../controllers/cotacaoController';
import * as notificacao from '../controllers/notificacaoController';
import * as despesa from '../controllers/despesaController';
import * as recibo from '../controllers/reciboController';
import * as acertoVendedor from '../controllers/acertoVendedorController';
import * as acertoComprador from '../controllers/acertoCompradorController';
import * as dash     from '../controllers/dashboardController';
import * as permissaoDash from '../controllers/permissaoDashboardController';
import * as contrato  from '../controllers/contratoController';
import * as relatorioLayout from '../controllers/relatorioLayoutController';
import * as preferencia from '../controllers/preferenciaController';
import * as chamado from '../controllers/chamadoController';
import { chatAI } from '../controllers/aiController';
import conciliacaoRoutes from './conciliacao';
import cobrancaRoutes from './cobranca';
import portalRoutes from './portal';
import whatsappRoutes from './whatsapp';
import { webhookVerificar, webhookReceber } from '../controllers/whatsappController';
import { VERSAO } from '../config/versao';
import multer from 'multer';

const memStorage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// O multer processa o corpo multipart de forma assíncrona (busboy) e isso
// perde o contexto do AsyncLocalStorage que guarda qual banco está em uso
// nesta requisição — sem isso, getBanco() cai no fallback (banco padrão do
// .env) e a query roda no tenant errado. Reafirma o contexto logo depois do
// multer, antes do controller, em qualquer rota que combine upload + banco.
function reafirmarBanco(req: Request, res: Response, next: NextFunction) {
  const banco = resolveBancoReal(req.params.banco);
  bancoStorage.run(banco, next);
}

const router = Router();

// health check global (sem banco)
router.get('/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// versão do backend atualmente no ar — commit + data do último deploy (git pull + restart)
router.get('/version', (req, res) => res.json(VERSAO));

// Todas as rotas reais ficam sob /:banco
const bancoRouter = Router({ mergeParams: true });
router.use('/:banco', bancoMiddleware, bancoRouter);

// Rotas públicas (sem JWT)
bancoRouter.use('/auth', authRoutes);
bancoRouter.get('/configuracoes', getConfiguracoes);
bancoRouter.get('/configuracoes/logo', getLogoBase64);
bancoRouter.get('/configuracoes/logo-imagem', getLogoImagem);
bancoRouter.put('/configuracoes/relatorios', putPreferenciasRelatorios);

// Webhook da Meta (WhatsApp): chamado pelos servidores da Meta, sem JWT — a
// autenticidade é conferida pela assinatura X-Hub-Signature-256 (App Secret).
bancoRouter.get('/whatsapp/webhook', webhookVerificar);
bancoRouter.post('/whatsapp/webhook', webhookReceber);

// Painel do cliente: login e token próprios (o token do sistema não serve lá, e vice-versa)
bancoRouter.use('/portal', portalRoutes);

// Rotas protegidas
bancoRouter.use(authMiddleware);

// Financeiro — Conciliação Bancária (bloqueio por plano e controle dentro do próprio router)
bancoRouter.use('/conciliacao', conciliacaoRoutes);

// Intermediação de Cobrança (bloqueio por plano e controle dentro do próprio router)
bancoRouter.use('/cobranca', cobrancaRoutes);

// WhatsApp — campanhas, conversas e descadastrados (bloqueio por plano dentro do router)
bancoRouter.use('/whatsapp', whatsappRoutes);

// Troca do logotipo do tenant (S3) — protegida; a leitura (GET acima) é pública pro Login
bancoRouter.post('/configuracoes/logo', memStorage.single('file'), reafirmarBanco, uploadLogo);

bancoRouter.get('/dashboard', dash.dashboard);
bancoRouter.get('/dashboard/tops-categoria', dash.topsPorCategoria);
bancoRouter.get('/dashboard/cadastros-incompletos', dash.cadastrosIncompletos);

// Contratos
bancoRouter.get('/contratos/variaveis',                              contrato.variaveis);
bancoRouter.get('/contratos/testemunhas',                            contrato.testemunhas);
bancoRouter.put('/contratos/testemunhas',                            contrato.salvarTestemunhasCtrl);
bancoRouter.get('/contratos/templates',                              contrato.listar);
bancoRouter.post('/contratos/templates',                             contrato.criar);
bancoRouter.get('/contratos/templates/:id',                          contrato.buscar);
bancoRouter.put('/contratos/templates/:id',                          contrato.atualizar);
bancoRouter.delete('/contratos/templates/:id',                       contrato.deletar);
bancoRouter.get('/contratos/gerar/:idMov/:idCli/:idTemplate',        contrato.gerar);

// Editor de relatórios (layouts drag-and-drop)
bancoRouter.get('/relatorio-layouts/templates',              relatorioLayout.listar);
bancoRouter.post('/relatorio-layouts/templates',             relatorioLayout.criar);
bancoRouter.get('/relatorio-layouts/templates/:id',          relatorioLayout.buscar);
bancoRouter.put('/relatorio-layouts/templates/:id',          relatorioLayout.atualizar);
bancoRouter.delete('/relatorio-layouts/templates/:id',       relatorioLayout.deletar);
bancoRouter.post('/relatorio-layouts/templates/:id/ativar',  relatorioLayout.ativar);
bancoRouter.get('/relatorio-layouts/ativo/:tipo',            relatorioLayout.ativo);

bancoRouter.get('/cidades', cidade.listar);
bancoRouter.get('/cidades/:id', cidade.buscar);
bancoRouter.post('/cidades', cidade.criar);
bancoRouter.put('/cidades/:id', cidade.atualizar);
bancoRouter.delete('/cidades/:id', cidade.deletar);

bancoRouter.get('/racas', raca.listar);
bancoRouter.get('/racas/:id', raca.buscar);
bancoRouter.post('/racas', raca.criar);
bancoRouter.put('/racas/:id', raca.atualizar);
bancoRouter.delete('/racas/:id', raca.deletar);

bancoRouter.get('/classificacoes', classificacao.listar);
bancoRouter.get('/classificacoes/:id', classificacao.buscar);
bancoRouter.post('/classificacoes', classificacao.criar);
bancoRouter.put('/classificacoes/:id', classificacao.atualizar);
bancoRouter.delete('/classificacoes/:id', classificacao.deletar);

bancoRouter.get('/condicoes-pagamento', condicao.listar);
bancoRouter.get('/condicoes-pagamento/:id', condicao.buscar);
bancoRouter.post('/condicoes-pagamento', condicao.criar);
bancoRouter.put('/condicoes-pagamento/:id', condicao.atualizar);
bancoRouter.delete('/condicoes-pagamento/:id', condicao.deletar);

bancoRouter.get('/chamados', chamado.listar);
bancoRouter.get('/chamados/:id', chamado.buscar);
bancoRouter.post('/chamados', memStorage.single('imagem'), reafirmarBanco, chamado.criar);
bancoRouter.patch('/chamados/:id/status', chamado.atualizarStatus);
bancoRouter.delete('/chamados/:id', chamado.deletar);

bancoRouter.get('/perfis', perfil.listar);
bancoRouter.get('/perfis/:id', perfil.buscar);
bancoRouter.post('/perfis', perfil.criar);
bancoRouter.put('/perfis/:id', perfil.atualizar);
bancoRouter.delete('/perfis/:id', perfil.deletar);

bancoRouter.get('/usuarios', usuario.listar);
bancoRouter.get('/usuarios/:id/controles', usuario.getControles);
bancoRouter.put('/usuarios/:id/controles', usuario.putControles);
bancoRouter.get('/usuarios/:id/perfis', usuario.getPerfis);
bancoRouter.put('/usuarios/:id/perfis', usuario.putPerfis);
bancoRouter.get('/usuarios/:id', usuario.buscar);
bancoRouter.post('/usuarios', usuario.criar);
bancoRouter.put('/usuarios/:id', usuario.atualizar);
bancoRouter.delete('/usuarios/:id', usuario.deletar);

bancoRouter.get('/leiloes', leilao.listar);
bancoRouter.get('/leiloes/:id', leilao.buscar);
bancoRouter.post('/leiloes', leilao.criar);
bancoRouter.put('/leiloes/:id', leilao.atualizar);
bancoRouter.delete('/leiloes/:id', leilao.deletar);
bancoRouter.get('/leiloes/:id/imagens', upload.getImagensLeilao);
bancoRouter.post('/leiloes/:id/imagens/desktop', memStorage.single('file'), reafirmarBanco, upload.uploadLeilaoDesktop);
bancoRouter.post('/leiloes/:id/imagens/mobile', memStorage.single('file'), reafirmarBanco, upload.uploadLeilaoMobile);
bancoRouter.post('/leiloes/:id/imagens/media', memStorage.single('file'), reafirmarBanco, upload.uploadLeilaoMedia);
bancoRouter.delete('/leiloes/:id/imagens/:tipo', upload.deletarLeilaoImagem);

bancoRouter.get('/lotes', lote.listar);
bancoRouter.post('/lotes/salvar-ordens', lote.salvarOrdens);
bancoRouter.get('/lotes/:id', lote.buscar);
bancoRouter.post('/lotes', lote.criar);
bancoRouter.post('/lotes/rascunho', lote.criarRascunho);
bancoRouter.delete('/lotes/:id/rascunho', lote.descartarRascunho);
bancoRouter.put('/lotes/:id', lote.atualizar);
bancoRouter.patch('/lotes/:id/status', lote.atualizarStatus);
bancoRouter.delete('/lotes/:id', lote.deletar);
bancoRouter.post('/lotes/:id/duplicar', lote.duplicar);
bancoRouter.get('/lotes/:id/imagens', upload.getImagensLote);
bancoRouter.post('/lotes/:id/imagens/:num', memStorage.single('file'), reafirmarBanco, upload.uploadLoteImagem);
bancoRouter.delete('/lotes/:id/imagens/:num', upload.deletarLoteImagem);
bancoRouter.get('/lotes/:id/quinta-geracao', upload.getQuintaGeracao);
bancoRouter.post('/lotes/:id/quinta-geracao', memStorage.single('file'), reafirmarBanco, upload.uploadQuintaGeracao);
bancoRouter.delete('/lotes/:id/quinta-geracao', upload.deletarQuintaGeracao);

bancoRouter.get('/consulta-vendas', consultaVendas.consultar);
bancoRouter.get('/consulta-vendas/medias-categoria', consultaVendas.mediasPorCategoria);
bancoRouter.get('/consulta-vendas/racas', consultaVendas.racasDasVendas);
bancoRouter.get('/consulta-vendas/racas/:idLeilao', consultaVendas.racas);
bancoRouter.get('/consulta-vendas/lotes/:idLeilao', consultaVendas.lotes);

// Vendas (registro)
bancoRouter.get('/vendas', venda.listar);
bancoRouter.post('/vendas', venda.criar);
bancoRouter.get('/vendas/lotes-disponiveis/:idLeilao', venda.lotesDisponiveis);
bancoRouter.get('/vendas/:id/fatura', venda.fatura);
bancoRouter.post('/vendas/fatura-unificada', venda.faturaUnificada);
bancoRouter.post('/vendas/relacao-compradores', venda.relacaoCompradores);
bancoRouter.get('/vendas/:id', venda.buscar);
bancoRouter.put('/vendas/:id', venda.atualizar);
bancoRouter.delete('/vendas/:id', venda.excluir);
bancoRouter.get('/vendas/:id/lote', venda.buscarLote);
bancoRouter.post('/vendas/:id/lote', venda.salvarLote);
bancoRouter.get('/vendas/:id/compradores', venda.listarCompradores);
bancoRouter.post('/vendas/:id/compradores', venda.adicionarComprador);
bancoRouter.put('/vendas/:id/compradores/:idComp', venda.atualizarComprador);
bancoRouter.put('/vendas/:id/compradores/:idComp/comissao', venda.atualizarComissaoComprador);
bancoRouter.delete('/vendas/:id/compradores/:idComp', venda.excluirComprador);
bancoRouter.get('/vendas/:id/parcelas', venda.listarParcelas);
bancoRouter.put('/vendas/:id/parcelas/:idParc', venda.atualizarParcela);
bancoRouter.post('/vendas/:id/compradores/:idComp/parcelas', venda.gerarParcelas);
bancoRouter.put('/vendas/:id/encaminhamento', venda.atualizarEncaminhamento);
bancoRouter.put('/vendas/:id/forma-pagamento', venda.atualizarFormaPagamento);
bancoRouter.put('/vendas/:id/pagamento-parcelas', venda.atualizarPagamentoParcelas);
bancoRouter.get('/vendas/:id/pagamentos-encaminhamento', venda.pagamentosEncaminhamento);
bancoRouter.post('/vendas/:id/atualizar-info', venda.atualizarInfo);
bancoRouter.get('/clientes/:idCli/propriedades', clientePropriedade.listar);
bancoRouter.post('/clientes/:idCli/propriedades', clientePropriedade.criar);
bancoRouter.put('/clientes/:idCli/propriedades/:id', clientePropriedade.atualizar);
bancoRouter.delete('/clientes/:idCli/propriedades/:id', clientePropriedade.deletar);

bancoRouter.get('/clientes/:idCli/ocorrencias', ocorrenciaCliente.listar);
bancoRouter.post('/clientes/:idCli/ocorrencias', ocorrenciaCliente.criar);
bancoRouter.put('/clientes/:idCli/ocorrencias/:id', ocorrenciaCliente.atualizar);
bancoRouter.delete('/clientes/:idCli/ocorrencias/:id', ocorrenciaCliente.deletar);
bancoRouter.post('/vendas/:id/compradores/:idComp/propriedade', venda.salvarPropriedade);

bancoRouter.get('/lances', lance.listar);
bancoRouter.get('/lances/resumo/:idLeilao', lance.resumo);

bancoRouter.get('/cotacoes', cotacao.listar);
bancoRouter.post('/cotacoes', cotacao.criar);
bancoRouter.put('/cotacoes/:id', cotacao.atualizar);
bancoRouter.delete('/cotacoes/:id', cotacao.deletar);

bancoRouter.get('/notificacoes', notificacao.listar);
bancoRouter.post('/notificacoes', notificacao.criar);
bancoRouter.delete('/notificacoes/:id', notificacao.deletar);
bancoRouter.post('/notificacoes/enviar', notificacao.enviar);

bancoRouter.get('/despesas', despesa.listar);
bancoRouter.post('/despesas', despesa.criar);
bancoRouter.put('/despesas/:id', despesa.atualizar);
bancoRouter.delete('/despesas/:id', despesa.deletar);

bancoRouter.get('/recibos', recibo.listar);
bancoRouter.post('/recibos', recibo.criar);
bancoRouter.put('/recibos/:id', recibo.atualizar);
bancoRouter.delete('/recibos/:id', recibo.deletar);

bancoRouter.get('/acerto-vendedor', acertoVendedor.buscar);
bancoRouter.get('/acerto-comprador', acertoComprador.buscar);

bancoRouter.get('/clientes', cliente.listar);
bancoRouter.get('/clientes/faturamento', cliente.listarFaturamento);
bancoRouter.get('/clientes/pendentes', cliente.listarPendentes);
bancoRouter.get('/clientes/pendentes/count', cliente.contarPendentes);
bancoRouter.get('/clientes/duplicados', cliente.listarDuplicados);
bancoRouter.post('/clientes/duplicados/unificar', cliente.unificarDuplicados);
bancoRouter.get('/clientes/:id/historico', cliente.historico);
bancoRouter.get('/clientes/:id/historico-legado', cliente.historicoLegado);
bancoRouter.get('/clientes/:id', cliente.buscar);
bancoRouter.post('/clientes', cliente.criar);
bancoRouter.put('/clientes/:id', cliente.atualizar);
bancoRouter.delete('/clientes/:id', cliente.deletar);
bancoRouter.patch('/clientes/:id/senha', cliente.alterarSenha);
bancoRouter.patch('/clientes/:id/aprovar', cliente.aprovar);
bancoRouter.patch('/clientes/:id/recusar', cliente.recusar);
bancoRouter.patch('/clientes/:id/analisar', cliente.analisar);
bancoRouter.post('/clientes/:id/documentos/:tipo', memStorage.single('file'), reafirmarBanco, upload.uploadClienteDocumento);
bancoRouter.get('/clientes/:id/documentos/status', upload.getStatusDocumentosCliente);

// Preferências do usuário
bancoRouter.get('/preferencias/:chave', preferencia.get);
bancoRouter.put('/preferencias/:chave', preferencia.set);

// Assistente IA
bancoRouter.post('/ai/chat', chatAI);

// Permissões de Dashboard
bancoRouter.get('/usuarios/:id/permissoes-dashboard', permissaoDash.obter);
bancoRouter.put('/usuarios/:id/permissoes-dashboard', permissaoDash.atualizar);

export default router;
