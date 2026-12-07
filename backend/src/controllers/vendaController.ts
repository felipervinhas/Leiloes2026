import { Request, Response } from 'express';
import * as svc from '../services/vendaService';
import { registrarLog } from '../services/logService';
import { dadosRelacaoCompradores } from '../services/relacaoCompradoresService';

export const listar = async (req: Request, res: Response) => {
  const { busca, tipoBusca, idLeilao } = req.query;
  res.json(await svc.listarVendas({
    busca:     busca     as string | undefined,
    tipoBusca: tipoBusca as string | undefined,
    idLeilao:  idLeilao  ? Number(idLeilao) : undefined,
  }));
};

export const criar = async (req: Request, res: Response) => {
  const { idLeilao, codnot, defesa } = req.body;
  if (!idLeilao) return res.status(400).json({ error: 'idLeilao obrigatório' });
  const id = await svc.criarMovimento({ idLeilao: Number(idLeilao), codnot: codnot || '', defesa });
  await registrarLog((req as any).usuario, 'Inserir', 'Vendas', id);
  res.status(201).json({ id });
};

export const atualizar = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { idLeilao, codnot, defesa } = req.body;
  await svc.atualizarMovimento(id, { idLeilao: Number(idLeilao), codnot, defesa });
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', id);
  res.json({ ok: true });
};

export const buscar = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const venda = await svc.buscarMovimento(id);
  if (!venda) return res.status(404).json({ error: 'Não encontrado' });
  res.json(venda);
};

export const excluir = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  await svc.excluirVenda(id);
  await registrarLog((req as any).usuario, 'Deletar', 'Vendas', id);
  res.json({ ok: true });
};

// ─── lotes ──────────────────────────────────────────────────────────────────

export const lotesDisponiveis = async (req: Request, res: Response) => {
  const idLeilao = Number(req.params.idLeilao);
  if (!idLeilao) return res.status(400).json({ error: 'idLeilao obrigatório' });
  res.json(await svc.lotesDisponiveis(idLeilao));
};

export const buscarLote = async (req: Request, res: Response) => {
  const idMov = Number(req.params.id);
  const lote = await svc.buscarLoteMovimento(idMov);
  res.json(lote ?? null);
};

export const salvarLote = async (req: Request, res: Response) => {
  const idMov = Number(req.params.id);
  const { idLote, qtdxxx, vlrpar, vlrtot, vlrdes, qtdpar,
          comiss, comissVendedor, datlan } = req.body;
  if (!idLote) return res.status(400).json({ error: 'idLote obrigatório' });
  const id = await svc.salvarLote(idMov, {
    idLote: Number(idLote), qtdxxx: Number(qtdxxx) || 1,
    vlrpar: Number(vlrpar) || 0, vlrtot: Number(vlrtot) || 0,
    vlrdes: Number(vlrdes) || 0, qtdpar: Number(qtdpar) || 1,
    comiss: Number(comiss) || 0, comissVendedor: Number(comissVendedor) || 0,
  }, datlan || new Date().toISOString().split('T')[0]);
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', idMov);
  res.json({ id });
};

// ─── compradores ─────────────────────────────────────────────────────────────

export const listarCompradores = async (req: Request, res: Response) => {
  res.json(await svc.listarCompradores(Number(req.params.id)));
};

const normalizarTipoDescontoFidelidade = (v: unknown): 'P' | 'V' | null =>
  v === 'P' || v === 'V' ? v : null;

export const adicionarComprador = async (req: Request, res: Response) => {
  const idMov = Number(req.params.id);
  const { idCli, idCondPagto, percen, formaPagamento, idPropriedade, idPisteiro,
          tipoDescontoFidelidade, descontoFidelidade, valorCredito } = req.body;
  if (!idCli || !idCondPagto) {
    return res.status(400).json({ error: 'idCli e idCondPagto são obrigatórios' });
  }

  // Buscar dados do lote e do movimento
  const mov  = await svc.buscarMovimento(idMov);
  const lote = await svc.buscarLoteMovimento(idMov);
  if (!mov || !lote) return res.status(404).json({ error: 'Movimento ou lote não encontrado' });

  const id = await svc.salvarComprador(idMov, lote.id, {
    vlrtot: lote.vlrtot, vlrdes: lote.vlrdes ?? 0,
    comiss: lote.comiss ?? 0, comissVendedor: lote.comissVendedor ?? 0,
    lotexx: lote.lotexx, datlan: String(lote.datlan ?? ''), qtdxxx: lote.qtdxxx,
  }, {
    idCli: Number(idCli), idCondPagto: Number(idCondPagto),
    // Condição à vista não tem forma de pagamento (o campo fica desabilitado
    // no front) — forçar "PROMISSORIA" aqui fazia a venda salvar uma
    // promissória inexistente pra vendas à vista (chamado #1047).
    percen: Number(percen) || 100, formaPagamento: formaPagamento || null,
    idPropriedade: idPropriedade ? Number(idPropriedade) : null,
    idPisteiro: idPisteiro ? Number(idPisteiro) : null,
    tipoDescontoFidelidade: normalizarTipoDescontoFidelidade(tipoDescontoFidelidade),
    descontoFidelidade: Number(descontoFidelidade) || 0,
    valorCredito: Math.max(Number(valorCredito) || 0, 0),
  }, {
    id: mov.idLeilao, comcom: mov.comcom ?? 0, comven: mov.comven ?? 0,
    condic: mov.condic ?? 0, codnot: mov.codnot,
  });
  await registrarLog((req as any).usuario, 'Inserir', 'Vendas', idMov);
  res.status(201).json({ id });
};

export const excluirComprador = async (req: Request, res: Response) => {
  const idMov  = Number(req.params.id);
  const idComp = Number(req.params.idComp);
  await svc.excluirComprador(idMov, idComp);
  await registrarLog((req as any).usuario, 'Deletar', 'Vendas', idMov);
  res.json({ ok: true });
};

export const atualizarComprador = async (req: Request, res: Response) => {
  const idMov  = Number(req.params.id);
  const idComp = Number(req.params.idComp);
  const { idCondPagto, percen, formaPagamento, idPropriedade, idPisteiro,
          tipoDescontoFidelidade, descontoFidelidade, valorCredito } = req.body;
  if (!idCondPagto) return res.status(400).json({ error: 'idCondPagto é obrigatório' });

  const lote = await svc.buscarLoteMovimento(idMov);
  if (!lote) return res.status(404).json({ error: 'Lote não encontrado' });

  await svc.atualizarComprador(idComp, {
    vlrtot: lote.vlrtot, vlrdes: lote.vlrdes ?? 0,
    comiss: lote.comiss ?? 0, comissVendedor: lote.comissVendedor ?? 0,
    lotexx: lote.lotexx, datlan: String(lote.datlan ?? ''), qtdxxx: lote.qtdxxx,
  }, {
    idCli: Number(req.body.idCli), idCondPagto: Number(idCondPagto),
    percen: Number(percen) || 100, formaPagamento: formaPagamento || null,
    idPropriedade: idPropriedade ? Number(idPropriedade) : null,
    idPisteiro: idPisteiro ? Number(idPisteiro) : null,
    tipoDescontoFidelidade: normalizarTipoDescontoFidelidade(tipoDescontoFidelidade),
    descontoFidelidade: Number(descontoFidelidade) || 0,
    valorCredito: Math.max(Number(valorCredito) || 0, 0),
  });
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', idMov);
  res.json({ ok: true });
};

export const atualizarComissaoComprador = async (req: Request, res: Response) => {
  const idMov  = Number(req.params.id);
  const idComp = Number(req.params.idComp);
  const { valorComissao, valorComissaoVendedor } = req.body;
  await svc.atualizarComissaoManual(idComp, Number(valorComissao) || 0, Number(valorComissaoVendedor) || 0);
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', idMov);
  res.json({ ok: true });
};

// ─── parcelas ────────────────────────────────────────────────────────────────

export const listarParcelas = async (req: Request, res: Response) => {
  const idMov = Number(req.params.id);
  const idCli = req.query.idCli ? Number(req.query.idCli) : undefined;
  res.json(await svc.listarParcelas(idMov, idCli));
};

export const gerarParcelas = async (req: Request, res: Response) => {
  const idMov  = Number(req.params.id);
  const idComp = Number(req.params.idComp);
  const { dataBase, invertQtd, invertValor } = req.body;

  const mov  = await svc.buscarMovimento(idMov);
  const lote = await svc.buscarLoteMovimento(idMov);
  const comps = await svc.listarCompradores(idMov);
  const comp  = comps.find(c => c.id === idComp);

  if (!mov || !lote || !comp) {
    return res.status(404).json({ error: 'Dados não encontrados' });
  }

  const datalei = mov.datlei
    ? new Date(mov.datlei).toISOString().split('T')[0]
    : new Date().toISOString().split('T')[0];

  await svc.gerarParcelas({
    pMovimento:       idMov,
    pCliente:         comp.idCli,
    pCondicaoPagto:   comp.idCondPagto,
    pLeilao:          mov.idLeilao,
    pClienteVendedor: lote.codven,
    pLote:            lote.idLote,
    pIdMovLote:       lote.id,
    pLoteNumero:      lote.lotexx || '',
    pDataBase:        dataBase || datalei,
    pDataLeilao:      datalei,
    pValorOriginal:   comp.valorOriginal,
    pPercentual:      comp.percen,
    // Nunca ler de comp.valorDesconto aqui: essa coluna (VALORDESCONTO) é
    // sobrescrita pelo próprio gerarParcelas com "desconto do lote + desconto
    // da condição" somados — reemitir o parcelamento leria esse total de
    // volta como se fosse só o desconto do lote e aplicaria o da condição
    // de novo em cima, compondo a cada chamada. A fonte estável é sempre
    // MOVIMENTO_LOTE.VLRDES × percentual do comprador.
    pValorDesconto:   (lote.vlrdes || 0) * ((comp.percen || 100) / 100),
    pValorPagar:      comp.valorPagar,
    pInvertQtd:       Number(invertQtd)   || 0,
    pInvertValor:     Number(invertValor) || 0,
    pTipoDescontoFidelidade: comp.tipoDescontoFidelidade ?? null,
    pDescontoFidelidade:     comp.descontoFidelidade || 0,
    pValorCredito:           comp.valorCredito || 0,
  });

  await registrarLog((req as any).usuario, 'Inserir', 'Vendas', idMov);
  res.json({ ok: true });
};

export const atualizarParcela = async (req: Request, res: Response) => {
  const idMov = Number(req.params.id);
  const id = Number(req.params.idParc);
  const { datven, vlrpar } = req.body;
  await svc.atualizarParcela(
    id,
    datven   !== undefined ? String(datven)   : undefined,
    vlrpar   !== undefined ? Number(vlrpar)   : undefined,
  );
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', idMov);
  res.json({ ok: true });
};

// ─── propriedades ────────────────────────────────────────────────────────────

export const fatura = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const dados = await svc.dadosFatura(id);
  if (!dados) return res.status(404).json({ error: 'Não encontrado' });
  res.json(dados);
};

const MODOS_FATURA_UNIFICADA = ['par', 'vendedor', 'comprador'] as const;

export const faturaUnificada = async (req: Request, res: Response) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => !isNaN(n)) : [];
  if (!ids.length) return res.status(400).json({ error: 'Informe ao menos um lote (ids)' });
  const modo = MODOS_FATURA_UNIFICADA.includes(req.body?.modo) ? req.body.modo : 'par';
  res.json(await svc.dadosFaturaUnificada(ids, modo));
};

export const relacaoCompradores = async (req: Request, res: Response) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => !isNaN(n)) : [];
  if (!ids.length) return res.status(400).json({ error: 'Informe ao menos um lote (ids)' });
  const dados = await dadosRelacaoCompradores(ids);
  if (!dados) return res.status(404).json({ error: 'Nenhum comprador encontrado para os lotes informados' });
  res.json(dados);
};

export const listarPropriedades = async (req: Request, res: Response) => {
  res.json(await svc.listarPropriedades(Number(req.params.idCli)));
};

export const salvarPropriedade = async (req: Request, res: Response) => {
  const idMov  = Number(req.params.id);
  const idComp = Number(req.params.idComp);
  const { idCli, idPropriedade } = req.body;
  await svc.salvarPropriedadeComprador(idMov, Number(idCli), Number(idPropriedade));
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', idMov);
  res.json({ ok: true });
};

// ─── encaminhamento ──────────────────────────────────────────────────────────

const CAMPOS_STATUS = ['ST_COMISSAO', 'ST_PARCELA', 'ST_CONTRATO', 'ST_EMBARQUE'] as const;

export const atualizarEncaminhamento = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { campo, valor } = req.body;
  if (!CAMPOS_STATUS.includes(campo)) {
    return res.status(400).json({ error: 'Campo inválido' });
  }
  await svc.atualizarStatus(id, campo, String(valor));
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', id);
  res.json({ ok: true });
};

export const atualizarFormaPagamento = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { forma } = req.body;
  await svc.atualizarFormaPagamentoMovimento(id, String(forma));
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', id);
  res.json({ ok: true });
};

const PAGO_PARA = ['LEILOEIRA', 'VENDEDOR'];

const DATA_ISO = /^\d{4}-\d{2}-\d{2}$/;

// Só os campos enviados no corpo são gravados (null limpa)
export const atualizarPagamentoParcelas = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if ((b.pagoPara && !PAGO_PARA.includes(b.pagoPara)) || (b.pagoParaComissao && !PAGO_PARA.includes(b.pagoParaComissao))) {
    return res.status(400).json({ error: 'Conta de pagamento inválida' });
  }
  for (const k of ['dataPagamento', 'dataPagamentoComissao']) {
    if (b[k] && !DATA_ISO.test(b[k])) return res.status(400).json({ error: 'Data de pagamento inválida' });
  }
  const opcional = (k: string) => (k in b ? b[k] || null : undefined);
  await svc.atualizarPagamentoParcelas(id, {
    pagoPara: opcional('pagoPara'),
    dataPagamento: opcional('dataPagamento'),
    pagoParaComissao: opcional('pagoParaComissao'),
    dataPagamentoComissao: opcional('dataPagamentoComissao'),
  });
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', id);
  res.json({ ok: true });
};

export const pagamentosEncaminhamento = async (req: Request, res: Response) => {
  res.json(await svc.pagamentosEncaminhamento(Number(req.params.id), Number(req.query.idCli)));
};

// ─── atualizar informações ───────────────────────────────────────────────────

export const atualizarInfo = async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  await svc.atualizarInfoLote(id);
  await registrarLog((req as any).usuario, 'Alterar', 'Vendas', id);
  res.json({ ok: true });
};
